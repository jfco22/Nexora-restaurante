/*
  # Cocina en un solo paso

  finish_nexora_order(order_id) lleva un pedido de cocina directo a "entregado" (completed) en un solo toque,
  sin pasar por Aceptar / Preparando / Listo. Registra ready_at y delivered_at con la misma hora.
  Solo propietario, gerente, cajero, cocina y encargado de turno. Solo pedidos ya enviados a cocina.
  El flujo por pasos (advance_nexora_order_status) sigue existiendo para el mesero al enviar la cuenta.
*/
CREATE OR REPLACE FUNCTION public.finish_nexora_order(order_id_input uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_status text; v_now timestamptz := now();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role IN ('owner', 'manager', 'cashier', 'kitchen', 'operator')) THEN
    RAISE EXCEPTION 'Solo cocina, caja o administración puede entregar pedidos';
  END IF;
  SELECT o.status INTO v_status FROM public.nexora_orders o WHERE o.id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El pedido no existe'; END IF;
  IF v_status = 'completed' THEN RETURN 'completed'; END IF;
  IF v_status NOT IN ('submitted', 'accepted', 'ready') THEN
    RAISE EXCEPTION 'Este pedido no está en cocina (estado: %)', v_status;
  END IF;
  UPDATE public.nexora_orders o
  SET status = 'completed', ready_at = COALESCE(o.ready_at, v_now), delivered_at = v_now, updated_at = v_now
  WHERE o.id = order_id_input;
  RETURN 'completed';
END;
$$;
REVOKE EXECUTE ON FUNCTION public.finish_nexora_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_nexora_order(uuid) TO authenticated;
