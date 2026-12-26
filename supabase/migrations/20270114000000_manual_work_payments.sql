/*
  # Pagos de personal registrados a mano: por horas con valor propio, o por jornada completa

  - Sirve para reconstruir el historial (días ya trabajados y pagados) y para el futuro: "el día de X a $Y" o "N horas de X a $Z la hora".
  - Cada registro es un pago (queda en "Pagos realizados", se puede anular y suma a los reportes como nómina).
  - kind: 'horas' (las que salen de los turnos del reloj), 'manual_horas' (horas × valor por hora, distinto para cada pago) y 'jornada' (jornadas × valor por jornada).
  - La fecha del pago queda en el último día trabajado (así los reportes cuentan la nómina en el mes en que se trabajó, no el día en que se digitó).
  - Descuento opcional (por ejemplo un adelanto). Si ya hay un pago de esa persona que cruza las fechas, avisa antes de registrar otro.
  Solo propietario y gerente.
*/
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.nexora_work_payments'::regclass AND contype = 'c'
             AND (pg_get_constraintdef(oid) ILIKE '%minutes > 0%' OR pg_get_constraintdef(oid) ILIKE '%hourly_rate_cop > 0%')
  LOOP
    EXECUTE format('ALTER TABLE public.nexora_work_payments DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.nexora_work_payments
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'horas',
  ADD COLUMN IF NOT EXISTS qty numeric(8, 2),
  ADD COLUMN IF NOT EXISTS unit_value_cop integer,
  ADD COLUMN IF NOT EXISTS discount_cop integer NOT NULL DEFAULT 0;

ALTER TABLE public.nexora_work_payments DROP CONSTRAINT IF EXISTS work_payment_kind_check;
ALTER TABLE public.nexora_work_payments ADD CONSTRAINT work_payment_kind_check CHECK (kind IN ('horas', 'manual_horas', 'jornada'));
ALTER TABLE public.nexora_work_payments DROP CONSTRAINT IF EXISTS work_payment_amounts_check;
ALTER TABLE public.nexora_work_payments ADD CONSTRAINT work_payment_amounts_check
  CHECK (minutes >= 0 AND hourly_rate_cop >= 0 AND discount_cop >= 0 AND (kind <> 'horas' OR (minutes > 0 AND hourly_rate_cop > 0)));

CREATE OR REPLACE FUNCTION public.register_nexora_work_manual(
  user_id_input uuid, from_date_input date, to_date_input date, kind_input text,
  qty_input numeric, unit_value_input integer, discount_input integer DEFAULT 0,
  method_input text DEFAULT 'efectivo', note_input text DEFAULT NULL, allow_overlap_input boolean DEFAULT false
)
RETURNS TABLE(payment_id uuid, amount_cop integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'America/Bogota')::date;
  v_gross integer; v_amount integer; v_id uuid; v_over record; v_discount integer := COALESCE(discount_input, 0);
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede registrar pagos'; END IF;
  IF user_id_input IS NULL OR NOT EXISTS (SELECT 1 FROM public.nexora_profiles WHERE id = user_id_input) THEN RAISE EXCEPTION 'Elige a la persona que vas a pagar'; END IF;
  IF from_date_input IS NULL OR to_date_input IS NULL OR to_date_input < from_date_input THEN RAISE EXCEPTION 'Las fechas no son válidas: la final no puede ser anterior a la inicial'; END IF;
  IF to_date_input > v_today THEN RAISE EXCEPTION 'No puedes registrar días que todavía no han pasado'; END IF;
  IF to_date_input - from_date_input > 366 THEN RAISE EXCEPTION 'Elige un rango de máximo un año'; END IF;
  IF kind_input NOT IN ('manual_horas', 'jornada') THEN RAISE EXCEPTION 'El tipo debe ser horas o jornada'; END IF;
  IF qty_input IS NULL OR qty_input <= 0 OR qty_input > 1000 THEN RAISE EXCEPTION 'Escribe cuántas % son (un número mayor que 0)', CASE WHEN kind_input = 'jornada' THEN 'jornadas' ELSE 'horas' END; END IF;
  IF unit_value_input IS NULL OR unit_value_input <= 0 OR unit_value_input > 10000000 THEN RAISE EXCEPTION 'Escribe el valor (un número mayor que 0 y hasta 10.000.000)'; END IF;
  IF method_input NOT IN ('efectivo', 'transferencia', 'otro') THEN RAISE EXCEPTION 'La forma de pago debe ser efectivo, transferencia u otro'; END IF;
  IF v_discount < 0 THEN RAISE EXCEPTION 'El descuento no puede ser negativo'; END IF;

  v_gross := round(qty_input * unit_value_input)::integer;
  v_amount := v_gross - v_discount;
  IF v_amount < 0 THEN RAISE EXCEPTION 'El descuento no puede ser mayor que el valor (%).', v_gross; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(user_id_input::text, 2));
  IF NOT COALESCE(allow_overlap_input, false) THEN
    SELECT w.from_date, w.to_date, w.amount_cop INTO v_over FROM public.nexora_work_payments w
    WHERE w.user_id = user_id_input AND w.voided_at IS NULL AND w.from_date <= to_date_input AND w.to_date >= from_date_input
    ORDER BY w.paid_at DESC LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Ya hay un pago de esta persona que cruza esas fechas (% al %, $%). Confirma si quieres registrar este también.', v_over.from_date, v_over.to_date, v_over.amount_cop;
    END IF;
  END IF;

  INSERT INTO public.nexora_work_payments (user_id, from_date, to_date, minutes, hourly_rate_cop, amount_cop, method, note, kind, qty, unit_value_cop, discount_cop, paid_at)
  VALUES (user_id_input, from_date_input, to_date_input,
          CASE WHEN kind_input = 'manual_horas' THEN round(qty_input * 60)::integer ELSE 0 END,
          CASE WHEN kind_input = 'manual_horas' THEN unit_value_input ELSE 0 END,
          v_amount, method_input, NULLIF(btrim(COALESCE(note_input, '')), ''), kind_input, qty_input, unit_value_input, v_discount,
          (to_date_input + time '12:00') AT TIME ZONE 'America/Bogota')
  RETURNING id INTO v_id;
  RETURN QUERY SELECT v_id, v_amount;
END;
$$;

DROP FUNCTION IF EXISTS public.list_nexora_work_payments(date, date, uuid);
CREATE FUNCTION public.list_nexora_work_payments(range_from date, range_to date, user_filter uuid DEFAULT NULL)
RETURNS TABLE(
  payment_id uuid, user_id uuid, display_name text, from_date date, to_date date, minutes integer,
  hourly_rate_cop integer, amount_cop integer, method text, note text, paid_at timestamptz,
  paid_by_name text, voided_at timestamptz, void_reason text,
  kind text, qty numeric, unit_value_cop integer, discount_cop integer
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede ver los pagos'; END IF;
  IF range_from IS NULL OR range_to IS NULL OR range_to < range_from THEN
    RAISE EXCEPTION 'El rango de fechas no es válido: la fecha final no puede ser anterior a la inicial';
  END IF;
  RETURN QUERY
  SELECT w.id, w.user_id, COALESCE(p.display_name, 'Usuario'), w.from_date, w.to_date, w.minutes,
         w.hourly_rate_cop, w.amount_cop, w.method, w.note, w.paid_at,
         COALESCE(b.display_name, 'Administrador'), w.voided_at, w.void_reason,
         w.kind, w.qty, w.unit_value_cop, w.discount_cop
  FROM public.nexora_work_payments w
  LEFT JOIN public.nexora_profiles p ON p.id = w.user_id
  LEFT JOIN public.nexora_profiles b ON b.id = w.paid_by
  WHERE w.from_date <= range_to AND w.to_date >= range_from
    AND (user_filter IS NULL OR w.user_id = user_filter)
  ORDER BY w.paid_at DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.register_nexora_work_manual(uuid, date, date, text, numeric, integer, integer, text, text, boolean) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.list_nexora_work_payments(date, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_nexora_work_manual(uuid, date, date, text, numeric, integer, integer, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_nexora_work_payments(date, date, uuid) TO authenticated;
