/*
  # Aprobar un pedido de la Caja a la cuenta de un cliente

  Para pedidos de la Carta/para llevar que están "pendientes de pago" y que no son de mesa:
  en lugar de cobrar, se aprueban a nombre de un cliente con cuenta (ej: Fabio).
  Todo en una sola operación: pasa a cocina, descuenta inventario y queda el cargo al cliente.
  - Si lo hace propietario/gerente, el cargo queda autorizado al instante.
  - Si lo hace cajero o mesero, queda por autorizar en Cuentas por cobrar.
*/
CREATE OR REPLACE FUNCTION public.approve_nexora_order_on_credit(order_id_input uuid, customer_id_input uuid, note_input text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_status text;
BEGIN
  IF NOT public.nexora_credit_staff() THEN RAISE EXCEPTION 'No tienes permiso para cargar pedidos a clientes'; END IF;
  SELECT o.status INTO v_status FROM public.nexora_orders o WHERE o.id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El pedido no existe'; END IF;
  IF v_status <> 'pending_payment' THEN RAISE EXCEPTION 'Este pedido ya fue aprobado o no está pendiente de pago'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.nexora_credit_customers c WHERE c.id = customer_id_input AND c.is_active) THEN
    RAISE EXCEPTION 'Escoge un cliente con cuenta activa';
  END IF;

  PERFORM public.check_nexora_inventory_for_order(order_id_input);
  UPDATE public.nexora_orders o SET status = 'submitted', updated_at = now() WHERE o.id = order_id_input;
  PERFORM public.consume_nexora_order_inventory(order_id_input);

  RETURN public.request_nexora_credit_charge(order_id_input, customer_id_input, note_input);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.approve_nexora_order_on_credit(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_nexora_order_on_credit(uuid, uuid, text) TO authenticated;
