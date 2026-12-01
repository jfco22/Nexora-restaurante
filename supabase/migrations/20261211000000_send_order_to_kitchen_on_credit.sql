/*
  # Enviar a cocina una cuenta a nombre de un cliente

  Al tomar el pedido en la mesa se puede escoger el cliente con cuenta. Al enviar a cocina se hace todo
  junto (en una sola operación): la cuenta pasa a cocina y queda el cargo al cliente.
  - Si lo envía un mesero o cajero, el cargo queda pendiente y lo autoriza un propietario o gerente
    en Cuentas por cobrar → Por autorizar.
  - Si lo envía un propietario o gerente, queda autorizado al instante.
  Si algo falla, no se envía nada (todo o nada).
*/
CREATE OR REPLACE FUNCTION public.send_nexora_order_to_kitchen_on_credit(order_id_input uuid, customer_id_input uuid, note_input text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_status text; v_result text;
BEGIN
  IF NOT public.nexora_credit_staff() THEN RAISE EXCEPTION 'No tienes permiso para cargar cuentas a clientes'; END IF;
  SELECT o.status INTO v_status FROM public.nexora_orders o WHERE o.id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La cuenta no existe'; END IF;
  IF v_status <> 'draft' THEN RAISE EXCEPTION 'Esta cuenta ya fue enviada a cocina'; END IF;
  PERFORM public.advance_nexora_order_status(order_id_input);
  v_result := public.request_nexora_credit_charge(order_id_input, customer_id_input, note_input);
  RETURN v_result;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.send_nexora_order_to_kitchen_on_credit(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_nexora_order_to_kitchen_on_credit(uuid, uuid, text) TO authenticated;
