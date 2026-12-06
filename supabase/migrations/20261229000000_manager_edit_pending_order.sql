/*
  Editar un pedido que está esperando el cobro en Caja (solo propietario y gerente).
  Permite cambiar cantidades, quitar productos y agregar productos, antes de aprobar el pago.
  Recalcula el total. No toca pedidos que ya se pagaron o pasaron a cocina.
  changes = { "update": [{"item_id": "...", "quantity": 2}], "add": [{"product_id": "...", "quantity": 1, "choices": []}] }
  quantity 0 en "update" quita la línea. Se puede correr varias veces.
*/
CREATE OR REPLACE FUNCTION public.edit_nexora_pending_order(order_id_input uuid, changes jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_status text;
  v_total integer;
  u record;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede editar un pedido'; END IF;
  SELECT o.status INTO v_status FROM public.nexora_orders o WHERE o.id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El pedido no existe'; END IF;
  IF v_status <> 'pending_payment' THEN RAISE EXCEPTION 'Solo se pueden editar pedidos pendientes de cobro en Caja'; END IF;
  IF changes IS NULL OR jsonb_typeof(changes) <> 'object' THEN RAISE EXCEPTION 'No hay cambios para guardar'; END IF;

  FOR u IN SELECT * FROM jsonb_to_recordset(COALESCE(changes -> 'update', '[]'::jsonb)) AS x(item_id uuid, quantity integer)
  LOOP
    IF u.item_id IS NULL OR u.quantity IS NULL OR u.quantity < 0 OR u.quantity > 100 THEN RAISE EXCEPTION 'Las cantidades no son válidas'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.nexora_order_items oi WHERE oi.id = u.item_id AND oi.order_id = order_id_input) THEN
      RAISE EXCEPTION 'Un producto ya no está en este pedido';
    END IF;
    IF u.quantity = 0 THEN
      DELETE FROM public.nexora_order_items WHERE id = u.item_id AND order_id = order_id_input;
    ELSE
      UPDATE public.nexora_order_items SET quantity = u.quantity, line_total_cop = unit_price_cop * u.quantity
      WHERE id = u.item_id AND order_id = order_id_input;
    END IF;
  END LOOP;

  IF jsonb_array_length(COALESCE(changes -> 'add', '[]'::jsonb)) > 0 THEN
    IF EXISTS (
      SELECT 1 FROM jsonb_to_recordset(changes -> 'add') AS r(product_id uuid, quantity integer, choices jsonb)
      WHERE r.product_id IS NULL OR r.quantity IS NULL OR r.quantity <= 0 OR r.quantity > 100
    ) THEN RAISE EXCEPTION 'Las cantidades de los productos nuevos no son válidas'; END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_to_recordset(changes -> 'add') AS r(product_id uuid, quantity integer, choices jsonb)
      LEFT JOIN public.nexora_products p ON p.id = r.product_id
      WHERE p.id IS NULL OR p.is_active IS NOT TRUE
    ) THEN RAISE EXCEPTION 'Uno de los productos no existe o está desactivado'; END IF;
    INSERT INTO public.nexora_order_items (order_id, product_id, product_name, unit_price_cop, quantity, line_total_cop, choices)
    SELECT order_id_input, p.id, p.name || public.nexora_choice_label(ch.ids), p.price_cop, r.quantity, p.price_cop * r.quantity, ch.ids
    FROM jsonb_to_recordset(changes -> 'add') AS r(product_id uuid, quantity integer, choices jsonb)
    JOIN public.nexora_products p ON p.id = r.product_id
    CROSS JOIN LATERAL (SELECT public.nexora_resolve_choices(p.id, r.choices) AS ids) ch;
  END IF;

  SELECT COALESCE(SUM(oi.line_total_cop), 0) INTO v_total FROM public.nexora_order_items oi WHERE oi.order_id = order_id_input;
  IF NOT EXISTS (SELECT 1 FROM public.nexora_order_items oi WHERE oi.order_id = order_id_input) THEN
    RAISE EXCEPTION 'El pedido no puede quedar vacío. Si no va, recházalo.';
  END IF;
  UPDATE public.nexora_orders SET total_cop = v_total, updated_at = now() WHERE id = order_id_input;
  RETURN v_total;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.edit_nexora_pending_order(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_nexora_pending_order(uuid, jsonb) TO authenticated;
