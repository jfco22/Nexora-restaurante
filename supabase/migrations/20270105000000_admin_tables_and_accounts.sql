/*
  Administración de mesas y cuentas (solo propietario y gerente) para corregir errores del equipo.

  MESAS: crear, renombrar, cambiar puestos/zona/estado, desactivar o borrar (si nunca tuvo cuentas; si no, se desactiva).
  CUENTAS (pedidos): cambiar de mesa, cambiar estado (incluye cancelar o reabrir), editar productos (cantidad, precio, agregar, quitar),
    editar pagos (agregar, cambiar medio/valor/referencia, quitar) y borrar la cuenta del todo.
  - Cada cambio de productos o de estado rehace el descuento de inventario del pedido con las recetas actuales, en la fecha del pedido.
  - Todo queda en nexora_admin_log (quién, cuándo, qué cambió y cómo estaba antes). Borrados incluyen una copia completa del pedido.
  - Las mesas ya no se pueden crear/editar/borrar directo por la API: solo propietario o gerente (la app usa estas funciones).
  Se puede correr varias veces.
*/
CREATE TABLE IF NOT EXISTS public.nexora_admin_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid DEFAULT auth.uid(),
  action text NOT NULL,
  order_id uuid,
  order_number bigint,
  detail jsonb
);
ALTER TABLE public.nexora_admin_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nexora_admin_log FROM anon, authenticated;
GRANT SELECT ON public.nexora_admin_log TO authenticated;
DROP POLICY IF EXISTS "Managers read admin log" ON public.nexora_admin_log;
CREATE POLICY "Managers read admin log" ON public.nexora_admin_log FOR SELECT TO authenticated USING (public.nexora_is_manager());

-- Las mesas solo las cambia un propietario o gerente
DROP POLICY IF EXISTS "Staff can insert salon tables" ON public.nexora_tables;
DROP POLICY IF EXISTS "Staff can update salon tables" ON public.nexora_tables;
DROP POLICY IF EXISTS "Staff can delete salon tables" ON public.nexora_tables;
DROP POLICY IF EXISTS "Managers insert salon tables" ON public.nexora_tables;
DROP POLICY IF EXISTS "Managers update salon tables" ON public.nexora_tables;
DROP POLICY IF EXISTS "Managers delete salon tables" ON public.nexora_tables;
CREATE POLICY "Managers insert salon tables" ON public.nexora_tables FOR INSERT TO authenticated WITH CHECK (public.nexora_is_manager());
CREATE POLICY "Managers update salon tables" ON public.nexora_tables FOR UPDATE TO authenticated USING (public.nexora_is_manager()) WITH CHECK (public.nexora_is_manager());
CREATE POLICY "Managers delete salon tables" ON public.nexora_tables FOR DELETE TO authenticated USING (public.nexora_is_manager());

-- ---------- Ayudas internas (sin acceso desde la app) ----------
CREATE OR REPLACE FUNCTION public.nexora_admin_guard() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede hacer esto'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.nexora_admin_log_event(action_input text, order_id_input uuid, detail_input jsonb) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.nexora_admin_log (action, order_id, order_number, detail)
  VALUES (action_input, order_id_input, (SELECT order_number FROM public.nexora_orders WHERE id = order_id_input), detail_input);
$$;

-- Suma de las lineas -> total del pedido; y si estaba pagado y ya no alcanza, vuelve a "sin pagar"
CREATE OR REPLACE FUNCTION public.nexora_admin_recalc_order(order_id_input uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_total integer; v_paid integer; v_table uuid; v_pay text; v_credit text;
BEGIN
  SELECT COALESCE(sum(line_total_cop), 0) INTO v_total FROM public.nexora_order_items WHERE order_id = order_id_input;
  SELECT COALESCE(sum(amount_cop) FILTER (WHERE status = 'paid'), 0) INTO v_paid FROM public.nexora_payments WHERE order_id = order_id_input;
  UPDATE public.nexora_orders SET total_cop = v_total, updated_at = now() WHERE id = order_id_input
  RETURNING table_id, payment_status, credit_status INTO v_table, v_pay, v_credit;
  IF v_pay = 'paid' AND v_credit IS DISTINCT FROM 'approved' AND v_paid < v_total THEN
    UPDATE public.nexora_orders SET payment_status = 'unpaid' WHERE id = order_id_input;
    IF v_table IS NOT NULL THEN UPDATE public.nexora_tables SET status = 'occupied', updated_at = now() WHERE id = v_table AND status = 'free'; END IF;
  END IF;
END $$;

-- Devuelve lo descontado antes y descuenta de nuevo segun los productos actuales, en la fecha del pedido
CREATE OR REPLACE FUNCTION public.nexora_admin_resync_inventory(order_id_input uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_status text; v_created timestamptz; c record;
BEGIN
  SELECT status, created_at INTO v_status, v_created FROM public.nexora_orders WHERE id = order_id_input;
  UPDATE public.nexora_inventory_items i SET current_stock = i.current_stock - m.total
  FROM (SELECT item_id, sum(quantity) AS total FROM public.nexora_inventory_movements WHERE order_id = order_id_input AND kind = 'consumption' GROUP BY item_id) m
  WHERE i.id = m.item_id;
  DELETE FROM public.nexora_inventory_movements WHERE order_id = order_id_input AND kind = 'consumption';
  IF v_status IN ('submitted', 'accepted', 'ready', 'completed') THEN
    FOR c IN SELECT q.item_id, q.required_quantity::numeric(12,3) AS cantidad FROM public.nexora_order_requirements(order_id_input) q WHERE q.required_quantity > 0 LOOP
      UPDATE public.nexora_inventory_items i SET current_stock = i.current_stock - c.cantidad WHERE i.id = c.item_id;
      INSERT INTO public.nexora_inventory_movements (item_id, kind, quantity, order_id, created_at) VALUES (c.item_id, 'consumption', -c.cantidad, order_id_input, v_created);
    END LOOP;
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.nexora_admin_guard(), public.nexora_admin_recalc_order(uuid), public.nexora_admin_resync_inventory(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.nexora_admin_log_event(text, uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- ---------- Mesas ----------
CREATE OR REPLACE FUNCTION public.admin_save_nexora_table(table_id_input uuid, name_input text, seats_input integer, zone_input text DEFAULT 'Salón', status_input text DEFAULT 'free', active_input boolean DEFAULT true)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid; v_name text := btrim(COALESCE(name_input, ''));
BEGIN
  PERFORM public.nexora_admin_guard();
  IF char_length(v_name) NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'Escribe el nombre de la mesa (hasta 60 letras)'; END IF;
  IF seats_input IS NULL OR seats_input NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Los puestos deben estar entre 1 y 50'; END IF;
  IF status_input NOT IN ('free', 'occupied', 'reserved', 'out_of_service') THEN RAISE EXCEPTION 'Estado de mesa no válido'; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_tables t WHERE lower(btrim(t.name)) = lower(v_name) AND t.is_active AND t.id IS DISTINCT FROM table_id_input) AND active_input THEN
    RAISE EXCEPTION 'Ya existe una mesa activa con el nombre "%"', v_name;
  END IF;
  IF table_id_input IS NULL THEN
    INSERT INTO public.nexora_tables (name, seats, zone, status, is_active) VALUES (v_name, seats_input, COALESCE(NULLIF(btrim(zone_input), ''), 'Salón'), status_input, active_input) RETURNING id INTO v_id;
  ELSE
    IF NOT active_input AND EXISTS (SELECT 1 FROM public.nexora_orders o WHERE o.table_id = table_id_input AND o.status IN ('draft', 'submitted', 'accepted', 'ready', 'completed') AND o.payment_status <> 'paid') THEN
      RAISE EXCEPTION 'Esta mesa tiene una cuenta abierta. Ciérrala, muévela a otra mesa o cancélala antes de desactivar la mesa';
    END IF;
    UPDATE public.nexora_tables SET name = v_name, seats = seats_input, zone = COALESCE(NULLIF(btrim(zone_input), ''), 'Salón'), status = status_input, is_active = active_input, updated_at = now()
    WHERE id = table_id_input RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'La mesa no existe'; END IF;
  END IF;
  PERFORM public.nexora_admin_log_event('mesa_guardada', NULL, jsonb_build_object('table_id', v_id, 'name', v_name, 'seats', seats_input, 'status', status_input, 'active', active_input));
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_nexora_table(table_id_input uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_name text;
BEGIN
  PERFORM public.nexora_admin_guard();
  SELECT name INTO v_name FROM public.nexora_tables WHERE id = table_id_input;
  IF NOT FOUND THEN RAISE EXCEPTION 'La mesa no existe'; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_orders WHERE table_id = table_id_input) THEN
    RAISE EXCEPTION 'La mesa "%" ya tiene cuentas en el historial, no se puede borrar. Desactívala para que no aparezca en el salón', v_name;
  END IF;
  DELETE FROM public.nexora_tables WHERE id = table_id_input;
  PERFORM public.nexora_admin_log_event('mesa_borrada', NULL, jsonb_build_object('name', v_name));
END $$;

-- ---------- Cuentas: productos ----------
CREATE OR REPLACE FUNCTION public.admin_update_nexora_order_item(item_id_input uuid, quantity_input integer, unit_price_input integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i public.nexora_order_items%ROWTYPE;
BEGIN
  PERFORM public.nexora_admin_guard();
  SELECT * INTO i FROM public.nexora_order_items WHERE id = item_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El producto de la cuenta no existe'; END IF;
  IF quantity_input IS NULL OR quantity_input NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'La cantidad debe estar entre 1 y 500'; END IF;
  IF unit_price_input IS NULL OR unit_price_input < 0 OR unit_price_input > 100000000 THEN RAISE EXCEPTION 'El precio no es válido'; END IF;
  UPDATE public.nexora_order_items SET quantity = quantity_input, unit_price_cop = unit_price_input, line_total_cop = quantity_input * unit_price_input WHERE id = item_id_input;
  PERFORM public.nexora_admin_recalc_order(i.order_id);
  PERFORM public.nexora_admin_resync_inventory(i.order_id);
  PERFORM public.nexora_admin_log_event('producto_editado', i.order_id, jsonb_build_object('producto', i.product_name, 'antes', jsonb_build_object('cantidad', i.quantity, 'precio', i.unit_price_cop), 'despues', jsonb_build_object('cantidad', quantity_input, 'precio', unit_price_input)));
END $$;

CREATE OR REPLACE FUNCTION public.admin_remove_nexora_order_item(item_id_input uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i public.nexora_order_items%ROWTYPE;
BEGIN
  PERFORM public.nexora_admin_guard();
  SELECT * INTO i FROM public.nexora_order_items WHERE id = item_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El producto de la cuenta no existe'; END IF;
  IF (SELECT count(*) FROM public.nexora_order_items WHERE order_id = i.order_id) <= 1 THEN
    RAISE EXCEPTION 'Es el único producto de la cuenta. Si la cuenta está mal, cancélala o bórrala en vez de dejarla vacía';
  END IF;
  DELETE FROM public.nexora_order_items WHERE id = item_id_input;
  PERFORM public.nexora_admin_recalc_order(i.order_id);
  PERFORM public.nexora_admin_resync_inventory(i.order_id);
  PERFORM public.nexora_admin_log_event('producto_quitado', i.order_id, to_jsonb(i));
END $$;

CREATE OR REPLACE FUNCTION public.admin_add_nexora_order_item(order_id_input uuid, product_id_input uuid, quantity_input integer, unit_price_input integer DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p record; v_price integer; v_id uuid;
BEGIN
  PERFORM public.nexora_admin_guard();
  IF NOT EXISTS (SELECT 1 FROM public.nexora_orders WHERE id = order_id_input) THEN RAISE EXCEPTION 'La cuenta no existe'; END IF;
  SELECT id, name, price_cop INTO p FROM public.nexora_products WHERE id = product_id_input;
  IF NOT FOUND THEN RAISE EXCEPTION 'El producto no existe'; END IF;
  IF quantity_input IS NULL OR quantity_input NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'La cantidad debe estar entre 1 y 500'; END IF;
  v_price := COALESCE(unit_price_input, p.price_cop);
  IF v_price < 0 OR v_price > 100000000 THEN RAISE EXCEPTION 'El precio no es válido'; END IF;
  INSERT INTO public.nexora_order_items (order_id, product_id, product_name, unit_price_cop, quantity, line_total_cop, created_at)
  VALUES (order_id_input, p.id, p.name, v_price, quantity_input, v_price * quantity_input, (SELECT created_at FROM public.nexora_orders WHERE id = order_id_input))
  RETURNING id INTO v_id;
  PERFORM public.nexora_admin_recalc_order(order_id_input);
  PERFORM public.nexora_admin_resync_inventory(order_id_input);
  PERFORM public.nexora_admin_log_event('producto_agregado', order_id_input, jsonb_build_object('producto', p.name, 'cantidad', quantity_input, 'precio', v_price));
  RETURN v_id;
END $$;

-- ---------- Cuentas: pagos ----------
CREATE OR REPLACE FUNCTION public.admin_save_nexora_payment(payment_id_input uuid, order_id_input uuid, method_input text, amount_input integer, reference_input text DEFAULT NULL, status_input text DEFAULT 'paid')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid; v_ref text := NULLIF(btrim(COALESCE(reference_input, '')), ''); old public.nexora_payments%ROWTYPE; v_shift uuid; v_order uuid;
BEGIN
  PERFORM public.nexora_admin_guard();
  IF method_input NOT IN ('cash', 'card', 'bre_b') THEN RAISE EXCEPTION 'Método de pago no válido'; END IF;
  IF status_input NOT IN ('paid', 'pending') THEN RAISE EXCEPTION 'Estado de pago no válido'; END IF;
  IF amount_input IS NULL OR amount_input <= 0 OR amount_input > 1000000000 THEN RAISE EXCEPTION 'El valor del pago debe ser mayor a cero'; END IF;
  IF method_input = 'bre_b' AND v_ref IS NULL THEN v_ref := 'Sin referencia'; END IF;
  IF payment_id_input IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.nexora_orders WHERE id = order_id_input) THEN RAISE EXCEPTION 'La cuenta no existe'; END IF;
    SELECT shift_id INTO v_shift FROM public.nexora_payments WHERE order_id = order_id_input ORDER BY created_at DESC LIMIT 1;
    IF v_shift IS NULL THEN SELECT id INTO v_shift FROM public.nexora_cash_shifts WHERE status = 'open' LIMIT 1; END IF;
    INSERT INTO public.nexora_payments (order_id, method, status, amount_cop, reference, shift_id)
    VALUES (order_id_input, method_input, status_input, amount_input, v_ref, v_shift) RETURNING id INTO v_id;
    v_order := order_id_input;
    PERFORM public.nexora_admin_log_event('pago_agregado', v_order, jsonb_build_object('medio', method_input, 'valor', amount_input, 'referencia', v_ref));
  ELSE
    SELECT * INTO old FROM public.nexora_payments WHERE id = payment_id_input FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'El pago no existe'; END IF;
    UPDATE public.nexora_payments SET method = method_input, amount_cop = amount_input, reference = v_ref, status = status_input,
      confirmed_at = CASE WHEN status_input = 'paid' THEN COALESCE(confirmed_at, now()) ELSE NULL END
    WHERE id = payment_id_input;
    v_id := payment_id_input; v_order := old.order_id;
    PERFORM public.nexora_admin_log_event('pago_editado', v_order, jsonb_build_object('antes', jsonb_build_object('medio', old.method, 'valor', old.amount_cop, 'referencia', old.reference, 'estado', old.status), 'despues', jsonb_build_object('medio', method_input, 'valor', amount_input, 'referencia', v_ref, 'estado', status_input)));
  END IF;
  PERFORM public.nexora_admin_recalc_order(v_order);
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_nexora_payment(payment_id_input uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE old public.nexora_payments%ROWTYPE;
BEGIN
  PERFORM public.nexora_admin_guard();
  SELECT * INTO old FROM public.nexora_payments WHERE id = payment_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El pago no existe'; END IF;
  DELETE FROM public.nexora_sale_date_changes WHERE payment_id = payment_id_input;
  DELETE FROM public.nexora_payments WHERE id = payment_id_input;
  PERFORM public.nexora_admin_recalc_order(old.order_id);
  PERFORM public.nexora_admin_log_event('pago_quitado', old.order_id, to_jsonb(old));
END $$;

-- ---------- Cuentas: mesa, estado, borrado ----------
CREATE OR REPLACE FUNCTION public.admin_move_nexora_order_table(order_id_input uuid, table_id_input uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_old uuid; v_status text; v_pay text; v_target_status text; v_open boolean;
BEGIN
  PERFORM public.nexora_admin_guard();
  SELECT table_id, status, payment_status INTO v_old, v_status, v_pay FROM public.nexora_orders WHERE id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La cuenta no existe'; END IF;
  IF table_id_input IS NOT NULL THEN
    SELECT status INTO v_target_status FROM public.nexora_tables WHERE id = table_id_input AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'La mesa destino no existe o está desactivada'; END IF;
    IF table_id_input IS DISTINCT FROM v_old AND EXISTS (SELECT 1 FROM public.nexora_orders o WHERE o.table_id = table_id_input AND o.id <> order_id_input AND o.status IN ('draft', 'submitted', 'accepted', 'ready', 'completed') AND o.payment_status <> 'paid') THEN
      RAISE EXCEPTION 'La mesa destino ya tiene una cuenta abierta';
    END IF;
  END IF;
  UPDATE public.nexora_orders SET table_id = table_id_input, order_type = CASE WHEN table_id_input IS NOT NULL THEN 'salon' ELSE order_type END, updated_at = now() WHERE id = order_id_input;
  v_open := v_status IN ('draft', 'submitted', 'accepted', 'ready', 'completed') AND v_pay <> 'paid';
  IF table_id_input IS NOT NULL AND v_open THEN UPDATE public.nexora_tables SET status = 'occupied', updated_at = now() WHERE id = table_id_input; END IF;
  IF v_old IS NOT NULL AND v_old IS DISTINCT FROM table_id_input AND NOT EXISTS (SELECT 1 FROM public.nexora_orders o WHERE o.table_id = v_old AND o.status IN ('draft', 'submitted', 'accepted', 'ready', 'completed') AND o.payment_status <> 'paid') THEN
    UPDATE public.nexora_tables SET status = 'free', updated_at = now() WHERE id = v_old AND status = 'occupied';
  END IF;
  PERFORM public.nexora_admin_log_event('cuenta_movida', order_id_input, jsonb_build_object('de', v_old, 'a', table_id_input));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_nexora_order_status(order_id_input uuid, status_input text, reopen_input boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o public.nexora_orders%ROWTYPE; v_open boolean;
BEGIN
  PERFORM public.nexora_admin_guard();
  IF status_input NOT IN ('draft', 'submitted', 'accepted', 'ready', 'completed', 'cancelled') THEN RAISE EXCEPTION 'Estado no válido'; END IF;
  SELECT * INTO o FROM public.nexora_orders WHERE id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La cuenta no existe'; END IF;
  IF status_input = 'cancelled' AND EXISTS (SELECT 1 FROM public.nexora_payments WHERE order_id = order_id_input AND status = 'paid') THEN
    RAISE EXCEPTION 'La cuenta tiene pagos registrados. Quita los pagos primero (o bórrala del todo) para no perder el rastro del dinero';
  END IF;
  UPDATE public.nexora_orders SET status = status_input,
    payment_status = CASE WHEN reopen_input AND payment_status = 'paid' THEN 'unpaid' ELSE payment_status END,
    ready_at = CASE WHEN status_input IN ('ready', 'completed') THEN COALESCE(ready_at, now()) ELSE NULL END,
    delivered_at = CASE WHEN status_input = 'completed' THEN COALESCE(delivered_at, now()) ELSE NULL END,
    updated_at = now() WHERE id = order_id_input;
  PERFORM public.nexora_admin_resync_inventory(order_id_input);
  IF o.table_id IS NOT NULL THEN
    SELECT status IN ('draft', 'submitted', 'accepted', 'ready', 'completed') AND payment_status <> 'paid' INTO v_open FROM public.nexora_orders WHERE id = order_id_input;
    IF v_open THEN UPDATE public.nexora_tables SET status = 'occupied', updated_at = now() WHERE id = o.table_id;
    ELSIF NOT EXISTS (SELECT 1 FROM public.nexora_orders x WHERE x.table_id = o.table_id AND x.id <> order_id_input AND x.status IN ('draft', 'submitted', 'accepted', 'ready', 'completed') AND x.payment_status <> 'paid') THEN
      UPDATE public.nexora_tables SET status = 'free', updated_at = now() WHERE id = o.table_id AND status = 'occupied';
    END IF;
  END IF;
  PERFORM public.nexora_admin_log_event('estado_cambiado', order_id_input, jsonb_build_object('antes', o.status, 'despues', status_input, 'reabrir', reopen_input));
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_nexora_order(order_id_input uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o public.nexora_orders%ROWTYPE; v_snapshot jsonb;
BEGIN
  PERFORM public.nexora_admin_guard();
  SELECT * INTO o FROM public.nexora_orders WHERE id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La cuenta no existe'; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_loyalty_events WHERE order_id = order_id_input) THEN RAISE EXCEPTION 'Esta cuenta tiene un sello de lealtad ligado. No se borra para no descuadrar la tarjeta'; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_staff_meals WHERE order_id = order_id_input) THEN RAISE EXCEPTION 'Esta cuenta es comida del equipo. No se borra desde aquí'; END IF;
  v_snapshot := jsonb_build_object('pedido', to_jsonb(o),
    'productos', COALESCE((SELECT jsonb_agg(to_jsonb(i)) FROM public.nexora_order_items i WHERE i.order_id = order_id_input), '[]'::jsonb),
    'pagos', COALESCE((SELECT jsonb_agg(to_jsonb(p)) FROM public.nexora_payments p WHERE p.order_id = order_id_input), '[]'::jsonb),
    'inventario', COALESCE((SELECT jsonb_agg(to_jsonb(m)) FROM public.nexora_inventory_movements m WHERE m.order_id = order_id_input), '[]'::jsonb));
  PERFORM public.nexora_admin_log_event('cuenta_borrada', order_id_input, v_snapshot);
  UPDATE public.nexora_inventory_items i SET current_stock = i.current_stock - m.total
  FROM (SELECT item_id, sum(quantity) AS total FROM public.nexora_inventory_movements WHERE order_id = order_id_input AND kind = 'consumption' GROUP BY item_id) m
  WHERE i.id = m.item_id;
  DELETE FROM public.nexora_inventory_movements WHERE order_id = order_id_input;
  DELETE FROM public.nexora_offline_sales WHERE order_id = order_id_input;
  DELETE FROM public.nexora_credit_entries WHERE order_id = order_id_input;
  DELETE FROM public.nexora_sale_date_changes WHERE payment_id IN (SELECT id FROM public.nexora_payments WHERE order_id = order_id_input);
  DELETE FROM public.nexora_payments WHERE order_id = order_id_input;
  DELETE FROM public.nexora_order_items WHERE order_id = order_id_input;
  DELETE FROM public.nexora_orders WHERE id = order_id_input;
  IF o.table_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.nexora_orders x WHERE x.table_id = o.table_id AND x.status IN ('draft', 'submitted', 'accepted', 'ready', 'completed') AND x.payment_status <> 'paid') THEN
    UPDATE public.nexora_tables SET status = 'free', updated_at = now() WHERE id = o.table_id AND status = 'occupied';
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'admin_save_nexora_table(uuid, text, integer, text, text, boolean)', 'admin_delete_nexora_table(uuid)',
    'admin_update_nexora_order_item(uuid, integer, integer)', 'admin_remove_nexora_order_item(uuid)', 'admin_add_nexora_order_item(uuid, uuid, integer, integer)',
    'admin_save_nexora_payment(uuid, uuid, text, integer, text, text)', 'admin_delete_nexora_payment(uuid)',
    'admin_move_nexora_order_table(uuid, uuid)', 'admin_set_nexora_order_status(uuid, text, boolean)', 'admin_delete_nexora_order(uuid)'] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;
