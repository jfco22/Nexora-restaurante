/*
  # Comida del equipo de trabajo

  Flujo: un administrador (propietario o gerente) arma la comida del equipo -> queda PENDIENTE ->
  un administrador la APRUEBA -> pasa a cocina, descuenta inventario y se registra como GASTO al costo
  (categoría "Comida al personal"). No es una venta: no toca nexora_payments, ni turnos de caja,
  ni cuentas por cobrar. El precio de venta no se guarda (los renglones quedan en $0).
  Nadie más que propietario/gerente puede crearla, verla, aprobarla o rechazarla.
*/

-- 1. Nuevos valores permitidos
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conrelid::regclass AS tbl, con.conname
    FROM pg_constraint con
    WHERE con.contype = 'c' AND con.conrelid IN ('public.nexora_orders'::regclass, 'public.nexora_expenses'::regclass)
      AND ((pg_get_constraintdef(con.oid) ILIKE '%order_type%' AND pg_get_constraintdef(con.oid) ILIKE '%takeaway%' AND pg_get_constraintdef(con.oid) ILIKE '%delivery%')
        OR (pg_get_constraintdef(con.oid) ILIKE '%payment_status%' AND pg_get_constraintdef(con.oid) ILIKE '%refunded%')
        OR (pg_get_constraintdef(con.oid) ILIKE '%category%' AND pg_get_constraintdef(con.oid) ILIKE '%insumos_varios%'))
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.tbl, c.conname);
  END LOOP;
END $$;

ALTER TABLE public.nexora_orders DROP CONSTRAINT IF EXISTS nexora_orders_order_type_check;
ALTER TABLE public.nexora_orders ADD CONSTRAINT nexora_orders_order_type_check
  CHECK (order_type IN ('salon', 'takeaway', 'delivery', 'staff'));
ALTER TABLE public.nexora_orders DROP CONSTRAINT IF EXISTS nexora_orders_payment_status_check;
ALTER TABLE public.nexora_orders ADD CONSTRAINT nexora_orders_payment_status_check
  CHECK (payment_status IN ('unpaid', 'pending', 'paid', 'failed', 'refunded', 'staff_meal'));
ALTER TABLE public.nexora_expenses DROP CONSTRAINT IF EXISTS nexora_expenses_category_check;
ALTER TABLE public.nexora_expenses ADD CONSTRAINT nexora_expenses_category_check
  CHECK (category IN ('servicios', 'arriendo', 'transporte', 'mantenimiento', 'impuestos', 'publicidad', 'insumos_varios', 'otros', 'comida_personal'));

-- 2. Solicitudes de comida del equipo
CREATE TABLE IF NOT EXISTS public.nexora_staff_meals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  items jsonb NOT NULL,
  note text,
  requested_by uuid DEFAULT auth.uid(),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  reject_reason text,
  order_id uuid REFERENCES public.nexora_orders(id),
  expense_id uuid REFERENCES public.nexora_expenses(id),
  cost_cop integer
);
CREATE INDEX IF NOT EXISTS nexora_staff_meals_status_idx ON public.nexora_staff_meals(status, requested_at DESC);
ALTER TABLE public.nexora_staff_meals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nexora_staff_meals FROM anon, authenticated;

-- 3. Costo (a precio de inventario) de una lista de productos
CREATE OR REPLACE FUNCTION public.nexora_staff_meal_cost(items_input jsonb)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(round(sum(r.quantity * req.quantity * COALESCE(i.unit_cost_cop, 0))), 0)::integer
  FROM jsonb_to_recordset(items_input) AS req(product_id uuid, quantity integer)
  JOIN public.nexora_product_recipes r ON r.product_id = req.product_id AND r.is_active
  JOIN public.nexora_inventory_items i ON i.id = r.item_id;
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_staff_meal_cost(jsonb) FROM PUBLIC, anon, authenticated;

-- 4. Crear la solicitud (solo propietario / gerente)
CREATE OR REPLACE FUNCTION public.create_nexora_staff_meal(items_input jsonb, note_input text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede pedir comida para el equipo'; END IF;
  IF items_input IS NULL OR jsonb_typeof(items_input) <> 'array' OR jsonb_array_length(items_input) = 0 THEN
    RAISE EXCEPTION 'Agrega al menos un producto';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(items_input) AS r(product_id uuid, quantity integer)
             WHERE r.product_id IS NULL OR r.quantity IS NULL OR r.quantity <= 0 OR r.quantity > 50) THEN
    RAISE EXCEPTION 'Las cantidades no son válidas';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(items_input) AS r(product_id uuid, quantity integer)
             LEFT JOIN public.nexora_products p ON p.id = r.product_id WHERE p.id IS NULL OR p.is_active IS NOT TRUE) THEN
    RAISE EXCEPTION 'Uno de los productos ya no existe o está inactivo';
  END IF;
  INSERT INTO public.nexora_staff_meals (items, note)
  SELECT jsonb_agg(jsonb_build_object('product_id', x.product_id, 'quantity', x.quantity)), NULLIF(btrim(note_input), '')
  FROM (SELECT r.product_id, sum(r.quantity)::integer AS quantity
        FROM jsonb_to_recordset(items_input) AS r(product_id uuid, quantity integer) GROUP BY r.product_id) x
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- 5. Listar (solo propietario / gerente)
CREATE OR REPLACE FUNCTION public.list_nexora_staff_meals(range_from date, range_to date)
RETURNS TABLE(meal_id uuid, status text, requested_at timestamptz, requested_by_name text, decided_at timestamptz, decided_by_name text,
              note text, reject_reason text, order_number bigint, cost_cop integer, items jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede ver la comida del equipo'; END IF;
  RETURN QUERY
  SELECT m.id, m.status, m.requested_at, COALESCE(rp.display_name, 'Sin nombre'), m.decided_at, dp.display_name,
         m.note, m.reject_reason, o.order_number,
         CASE WHEN m.status = 'approved' THEN m.cost_cop ELSE public.nexora_staff_meal_cost(m.items) END,
         (SELECT jsonb_agg(jsonb_build_object('name', COALESCE(p.name, 'Producto'), 'quantity', (e->>'quantity')::integer))
          FROM jsonb_array_elements(m.items) e LEFT JOIN public.nexora_products p ON p.id = (e->>'product_id')::uuid)
  FROM public.nexora_staff_meals m
  LEFT JOIN public.nexora_profiles rp ON rp.id = m.requested_by
  LEFT JOIN public.nexora_profiles dp ON dp.id = m.decided_by
  LEFT JOIN public.nexora_orders o ON o.id = m.order_id
  WHERE m.status = 'pending' OR (m.requested_at AT TIME ZONE 'America/Bogota')::date BETWEEN range_from AND range_to
  ORDER BY (m.status = 'pending') DESC, m.requested_at DESC;
END;
$$;

-- 6. Aprobar: pasa a cocina, descuenta inventario y registra el gasto al costo
CREATE OR REPLACE FUNCTION public.approve_nexora_staff_meal(meal_id_input uuid)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_meal public.nexora_staff_meals%ROWTYPE; v_order uuid; v_number bigint; v_cost integer; v_expense uuid; v_desc text;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede aprobar la comida del equipo'; END IF;
  SELECT * INTO v_meal FROM public.nexora_staff_meals WHERE id = meal_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La solicitud no existe'; END IF;
  IF v_meal.status <> 'pending' THEN RAISE EXCEPTION 'Esta solicitud ya fue resuelta'; END IF;

  v_cost := public.nexora_staff_meal_cost(v_meal.items);
  IF v_cost <= 0 THEN
    RAISE EXCEPTION 'No se puede calcular el costo: estos productos no tienen receta o sus insumos no tienen costo. Completa los costos del inventario y vuelve a aprobar.';
  END IF;

  INSERT INTO public.nexora_orders (order_type, status, payment_status, source, total_cop, guest_name)
  VALUES ('staff', 'submitted', 'staff_meal', 'manual', 0, 'Comida del equipo')
  RETURNING id, order_number INTO v_order, v_number;

  INSERT INTO public.nexora_order_items (order_id, product_id, product_name, unit_price_cop, quantity, line_total_cop)
  SELECT v_order, p.id, p.name, 0, (e->>'quantity')::integer, 0
  FROM jsonb_array_elements(v_meal.items) e JOIN public.nexora_products p ON p.id = (e->>'product_id')::uuid;

  PERFORM public.check_nexora_inventory_for_order(v_order);
  PERFORM public.consume_nexora_order_inventory(v_order);

  SELECT string_agg((e->>'quantity') || 'x ' || p.name, ', ' ORDER BY p.name) INTO v_desc
  FROM jsonb_array_elements(v_meal.items) e JOIN public.nexora_products p ON p.id = (e->>'product_id')::uuid;

  INSERT INTO public.nexora_expenses (spent_on, category, description, supplier, amount_cop, method)
  VALUES ((v_meal.requested_at AT TIME ZONE 'America/Bogota')::date, 'comida_personal',
          left('Comida del equipo, pedido #' || v_number || ': ' || COALESCE(v_desc, ''), 200), NULL, v_cost, 'otro')
  RETURNING id INTO v_expense;

  UPDATE public.nexora_staff_meals
  SET status = 'approved', decided_by = auth.uid(), decided_at = now(), order_id = v_order, expense_id = v_expense, cost_cop = v_cost
  WHERE id = meal_id_input;
  RETURN v_number;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_nexora_staff_meal(meal_id_input uuid, reason_input text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede rechazar la comida del equipo'; END IF;
  UPDATE public.nexora_staff_meals
  SET status = 'rejected', decided_by = auth.uid(), decided_at = now(), reject_reason = NULLIF(btrim(reason_input), '')
  WHERE id = meal_id_input AND status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'La solicitud no existe o ya fue resuelta'; END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_nexora_staff_meal(jsonb, text), public.list_nexora_staff_meals(date, date),
  public.approve_nexora_staff_meal(uuid), public.reject_nexora_staff_meal(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_nexora_staff_meal(jsonb, text), public.list_nexora_staff_meals(date, date),
  public.approve_nexora_staff_meal(uuid), public.reject_nexora_staff_meal(uuid, text) TO authenticated;
