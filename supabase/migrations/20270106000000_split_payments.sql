/*
  Pagos divididos y cuentas separadas (salón y carta).

  - nexora_payment_items: qué productos (y cuántas unidades) cubre cada pago. Sirve para cuentas separadas de la misma mesa:
    ej. 2 productos de 40.000 los paga una persona en efectivo y 1 producto de 10.000 lo paga otra, cada uno con su pago.
    Un pago "por valor" (ej. 20.000 por Bre-B y el resto en efectivo) no necesita productos.
  - register_nexora_payment ahora acepta una lista opcional de productos; verifica que no se cobre dos veces la misma unidad.
  - register_nexora_payments_batch: registra varios pagos de una cuenta ya enviada, todo o nada.
  - send_nexora_order_to_kitchen_with_payments: escoge cómo se paga ANTES de enviar a cocina; envía y registra los pagos en un solo paso.
  - approve_nexora_order_split_payment: Caja aprueba un pedido de la carta con varios pagos (distinto medio y/o cuentas separadas); deben sumar el total.
  Se puede correr varias veces.
*/
CREATE TABLE IF NOT EXISTS public.nexora_payment_items (
  payment_id uuid NOT NULL REFERENCES public.nexora_payments(id) ON DELETE CASCADE,
  order_item_id uuid NOT NULL REFERENCES public.nexora_order_items(id) ON DELETE CASCADE,
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (payment_id, order_item_id)
);
CREATE INDEX IF NOT EXISTS nexora_payment_items_item_idx ON public.nexora_payment_items (order_item_id);
ALTER TABLE public.nexora_payment_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nexora_payment_items FROM anon, authenticated;
GRANT SELECT ON public.nexora_payment_items TO authenticated;
DROP POLICY IF EXISTS "Staff can read payment items" ON public.nexora_payment_items;
CREATE POLICY "Staff can read payment items" ON public.nexora_payment_items FOR SELECT TO authenticated USING (true);

DROP FUNCTION IF EXISTS public.register_nexora_payment(uuid, text, integer, text);

CREATE OR REPLACE FUNCTION public.register_nexora_payment(
  order_id_input uuid,
  method_input text,
  amount_input integer,
  reference_input text DEFAULT NULL,
  items_input jsonb DEFAULT NULL
)
RETURNS TABLE(payment_id uuid, payment_state text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text; v_total integer; v_registered integer; v_remaining integer; v_reference text; v_state text;
  v_payment_id uuid; v_shift_id uuid; v_covered integer := 0; r record;
BEGIN
  SELECT s.id INTO v_shift_id FROM public.nexora_cash_shifts s WHERE s.status = 'open';
  IF v_shift_id IS NULL THEN RAISE EXCEPTION 'Abre la caja antes de registrar cobros'; END IF;

  SELECT o.status, o.total_cop INTO v_status, v_total FROM public.nexora_orders o WHERE o.id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La cuenta no existe'; END IF;
  IF v_status NOT IN ('submitted', 'accepted', 'ready', 'completed') OR v_total <= 0 THEN RAISE EXCEPTION 'La cuenta todavía no se puede cobrar'; END IF;
  IF method_input NOT IN ('cash', 'card', 'bre_b') THEN RAISE EXCEPTION 'Método de pago no válido'; END IF;

  v_reference := NULLIF(trim(reference_input), '');
  IF method_input = 'bre_b' AND v_reference IS NULL THEN RAISE EXCEPTION 'Escribe la referencia de la transferencia Bre-B'; END IF;
  IF amount_input IS NULL OR amount_input <= 0 THEN RAISE EXCEPTION 'El valor del pago no es válido'; END IF;

  SELECT COALESCE(SUM(p.amount_cop), 0) INTO v_registered FROM public.nexora_payments p WHERE p.order_id = order_id_input;
  v_remaining := v_total - v_registered;
  IF amount_input > v_remaining THEN RAISE EXCEPTION 'El pago supera el saldo pendiente de la cuenta'; END IF;

  -- Cuenta separada por productos: se valida antes de registrar
  IF items_input IS NOT NULL AND jsonb_typeof(items_input) = 'array' AND jsonb_array_length(items_input) > 0 THEN
    FOR r IN SELECT x.item_id, sum(x.quantity)::integer AS quantity FROM jsonb_to_recordset(items_input) AS x(item_id uuid, quantity integer) GROUP BY x.item_id LOOP
      IF r.quantity IS NULL OR r.quantity <= 0 THEN RAISE EXCEPTION 'Las unidades de la cuenta separada no son válidas'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.nexora_order_items oi WHERE oi.id = r.item_id AND oi.order_id = order_id_input) THEN RAISE EXCEPTION 'Un producto no pertenece a esta cuenta'; END IF;
      IF r.quantity > (SELECT oi.quantity - COALESCE((SELECT sum(pi.quantity) FROM public.nexora_payment_items pi WHERE pi.order_item_id = oi.id), 0) FROM public.nexora_order_items oi WHERE oi.id = r.item_id) THEN
        RAISE EXCEPTION 'Alguno de los productos ya fue cobrado en otra cuenta separada';
      END IF;
      v_covered := v_covered + r.quantity * (SELECT oi.unit_price_cop FROM public.nexora_order_items oi WHERE oi.id = r.item_id);
    END LOOP;
    IF v_covered <> amount_input THEN RAISE EXCEPTION 'El valor % no coincide con los productos escogidos (%)', amount_input, v_covered; END IF;
  END IF;

  v_state := CASE WHEN method_input = 'bre_b' THEN 'pending' ELSE 'paid' END;
  INSERT INTO public.nexora_payments (order_id, method, status, amount_cop, reference, shift_id)
  VALUES (order_id_input, method_input, v_state, amount_input, v_reference, v_shift_id) RETURNING id INTO v_payment_id;

  IF v_covered > 0 THEN
    INSERT INTO public.nexora_payment_items (payment_id, order_item_id, quantity)
    SELECT v_payment_id, x.item_id, sum(x.quantity)::integer FROM jsonb_to_recordset(items_input) AS x(item_id uuid, quantity integer) GROUP BY x.item_id;
  END IF;

  RETURN QUERY SELECT v_payment_id, v_state;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.register_nexora_payment(uuid, text, integer, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_nexora_payment(uuid, text, integer, text, jsonb) TO authenticated;

-- Interna: registra una lista [{method, amount, reference, items:[{item_id, quantity}]}]. Si lleva items, el valor lo calcula de los productos.
CREATE OR REPLACE FUNCTION public.nexora_register_payment_rows(order_id_input uuid, rows_input jsonb, mark_paid_input boolean DEFAULT false)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE r jsonb; v_amount integer; v_ref text; v_pid uuid; v_first uuid; v_items jsonb;
BEGIN
  IF rows_input IS NULL OR jsonb_typeof(rows_input) <> 'array' THEN RETURN NULL; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(rows_input) LOOP
    v_items := CASE WHEN jsonb_typeof(r->'items') = 'array' AND jsonb_array_length(r->'items') > 0 THEN r->'items' ELSE NULL END;
    v_amount := NULLIF(r->>'amount', '')::integer;
    IF v_items IS NOT NULL THEN
      v_amount := (SELECT COALESCE(sum(x.quantity * oi.unit_price_cop), 0)::integer FROM jsonb_to_recordset(v_items) AS x(item_id uuid, quantity integer) JOIN public.nexora_order_items oi ON oi.id = x.item_id);
    END IF;
    v_ref := NULLIF(btrim(COALESCE(r->>'reference', '')), '');
    IF mark_paid_input AND r->>'method' = 'bre_b' AND v_ref IS NULL THEN v_ref := 'Sin referencia'; END IF;
    SELECT p.payment_id INTO v_pid FROM public.register_nexora_payment(order_id_input, r->>'method', v_amount, v_ref, v_items) p;
    IF mark_paid_input THEN UPDATE public.nexora_payments SET status = 'paid' WHERE id = v_pid; END IF;
    v_first := COALESCE(v_first, v_pid);
  END LOOP;
  RETURN v_first;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_register_payment_rows(uuid, jsonb, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.register_nexora_payments_batch(order_id_input uuid, payments_input jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF payments_input IS NULL OR jsonb_typeof(payments_input) <> 'array' OR jsonb_array_length(payments_input) = 0 THEN RAISE EXCEPTION 'Agrega al menos un pago'; END IF;
  PERFORM public.nexora_register_payment_rows(order_id_input, payments_input, false);
  RETURN jsonb_array_length(payments_input);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.register_nexora_payments_batch(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_nexora_payments_batch(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.send_nexora_order_to_kitchen_with_payments(order_id_input uuid, payments_input jsonb DEFAULT '[]'::jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_status text;
BEGIN
  SELECT o.status INTO v_status FROM public.nexora_orders o WHERE o.id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La cuenta no existe'; END IF;
  IF v_status <> 'draft' THEN RAISE EXCEPTION 'La cuenta ya fue enviada a cocina'; END IF;
  PERFORM public.advance_nexora_order_status(order_id_input);
  IF payments_input IS NOT NULL AND jsonb_typeof(payments_input) = 'array' AND jsonb_array_length(payments_input) > 0 THEN
    PERFORM public.nexora_register_payment_rows(order_id_input, payments_input, false);
    RETURN jsonb_array_length(payments_input);
  END IF;
  RETURN 0;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.send_nexora_order_to_kitchen_with_payments(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_nexora_order_to_kitchen_with_payments(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.approve_nexora_order_split_payment(order_id_input uuid, payments_input jsonb)
RETURNS TABLE(payment_id uuid, payment_state text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_status text; v_total integer; v_sum integer; v_first uuid;
BEGIN
  IF payments_input IS NULL OR jsonb_typeof(payments_input) <> 'array' OR jsonb_array_length(payments_input) = 0 THEN RAISE EXCEPTION 'Agrega al menos un pago'; END IF;
  SELECT o.status, o.total_cop INTO v_status, v_total FROM public.nexora_orders o WHERE o.id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El pedido no existe'; END IF;
  IF v_status <> 'pending_payment' THEN RAISE EXCEPTION 'Este pedido ya fue aprobado o no está pendiente de pago'; END IF;

  SELECT COALESCE(sum(CASE WHEN jsonb_typeof(r->'items') = 'array' AND jsonb_array_length(r->'items') > 0
      THEN (SELECT COALESCE(sum(x.quantity * oi.unit_price_cop), 0) FROM jsonb_to_recordset(r->'items') AS x(item_id uuid, quantity integer) JOIN public.nexora_order_items oi ON oi.id = x.item_id)
      ELSE COALESCE(NULLIF(r->>'amount', '')::integer, 0) END), 0)::integer
  INTO v_sum FROM jsonb_array_elements(payments_input) r;
  IF v_sum <> v_total THEN RAISE EXCEPTION 'Los pagos suman % y el pedido vale %. Deben sumar exactamente el total', v_sum, v_total; END IF;

  PERFORM public.check_nexora_inventory_for_order(order_id_input);
  UPDATE public.nexora_orders o SET status = 'submitted', updated_at = now() WHERE o.id = order_id_input;
  PERFORM public.consume_nexora_order_inventory(order_id_input);
  v_first := public.nexora_register_payment_rows(order_id_input, payments_input, true);
  UPDATE public.nexora_orders o SET payment_status = 'paid', updated_at = now() WHERE o.id = order_id_input;
  RETURN QUERY SELECT v_first, 'paid'::text;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.approve_nexora_order_split_payment(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_nexora_order_split_payment(uuid, jsonb) TO authenticated;
