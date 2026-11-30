/*
  # Rechazar pedidos desde la caja

  Caja podía aprobar el pago de un pedido pero no rechazarlo. Ahora el cajero, gerente o propietario
  puede rechazar un pedido que sigue "pendiente de pago", dejando el motivo escrito.
  Solo si no tiene ningún pago (pagado o pendiente). En ese estado todavía no se descontó inventario.
*/
ALTER TABLE public.nexora_orders ADD COLUMN IF NOT EXISTS rejection_reason text;

CREATE OR REPLACE FUNCTION public.reject_nexora_order(order_id_input uuid, reason_input text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_status text; v_reason text := btrim(COALESCE(reason_input, ''));
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role IN ('owner', 'manager', 'cashier')) THEN
    RAISE EXCEPTION 'Solo caja, gerente o propietario puede rechazar pedidos';
  END IF;
  IF char_length(v_reason) < 3 THEN RAISE EXCEPTION 'Escribe el motivo del rechazo'; END IF;
  SELECT o.status INTO v_status FROM public.nexora_orders o WHERE o.id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El pedido no existe'; END IF;
  IF v_status <> 'pending_payment' THEN RAISE EXCEPTION 'Este pedido ya no está pendiente de pago'; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_payments p WHERE p.order_id = order_id_input AND p.status IN ('paid', 'pending')) THEN
    RAISE EXCEPTION 'El pedido ya tiene pagos registrados';
  END IF;
  UPDATE public.nexora_orders SET status = 'cancelled', rejection_reason = left(v_reason, 200), updated_at = now() WHERE id = order_id_input;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.reject_nexora_order(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_nexora_order(uuid, text) TO authenticated;
