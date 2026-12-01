/*
  # Cambiar la fecha de una venta (solo propietario y gerente)

  change_nexora_sale_date mueve el pago a otra fecha y hora, exige un motivo y deja el registro
  de quién lo cambió, cuándo y la fecha anterior (nexora_sale_date_changes).
  El turno de caja de la venta NO cambia: el cuadre de ese turno sigue igual.
  No permite fechas futuras.
*/
CREATE TABLE IF NOT EXISTS public.nexora_sale_date_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.nexora_payments(id),
  old_paid_at timestamptz NOT NULL,
  new_paid_at timestamptz NOT NULL,
  reason text NOT NULL,
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.nexora_sale_date_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nexora_sale_date_changes FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.change_nexora_sale_date(payment_id_input uuid, new_paid_at_input timestamptz, reason_input text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_old timestamptz;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede cambiar la fecha de una venta'; END IF;
  IF char_length(btrim(COALESCE(reason_input, ''))) < 3 THEN RAISE EXCEPTION 'Escribe el motivo del cambio de fecha'; END IF;
  IF new_paid_at_input IS NULL OR new_paid_at_input > now() + interval '5 minutes' THEN RAISE EXCEPTION 'La fecha no puede ser futura'; END IF;
  SELECT p.created_at INTO v_old FROM public.nexora_payments p WHERE p.id = payment_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La venta no existe'; END IF;
  INSERT INTO public.nexora_sale_date_changes (payment_id, old_paid_at, new_paid_at, reason, changed_by)
  VALUES (payment_id_input, v_old, new_paid_at_input, btrim(reason_input), auth.uid());
  UPDATE public.nexora_payments SET created_at = new_paid_at_input WHERE id = payment_id_input;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.change_nexora_sale_date(uuid, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_nexora_sale_date(uuid, timestamptz, text) TO authenticated;
