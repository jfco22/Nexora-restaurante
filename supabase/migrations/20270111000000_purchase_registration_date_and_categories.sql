/*
  # Fecha de registro en compras + categoria contable en compras y gastos

  1. Compras de insumos (movimientos de inventario)
  - nexora_inventory_movements.registered_at: el momento en que se REGISTRO el movimiento. created_at sigue siendo la
    fecha de la compra (cuando se registra una compra con fecha pasada, created_at queda en esa fecha). Las filas viejas
    quedan con registered_at = created_at (no hay forma de saber cuando se digitaron).
  - list_nexora_purchases devuelve ahora registered_at y la categoria contable del insumo.
  2. Gastos
  - nexora_expenses.accounting_category_code (1 a 7, tabla del 183). create_nexora_expense recibe la categoria (opcional)
    y list_nexora_expenses la devuelve. Requiere haber corrido el 183 y el 184.
  Se puede correr varias veces. No cambia stock, costos ni valores.
*/
ALTER TABLE public.nexora_inventory_movements ADD COLUMN IF NOT EXISTS registered_at timestamptz;
UPDATE public.nexora_inventory_movements SET registered_at = created_at WHERE registered_at IS NULL;
ALTER TABLE public.nexora_inventory_movements ALTER COLUMN registered_at SET DEFAULT now();
ALTER TABLE public.nexora_inventory_movements ALTER COLUMN registered_at SET NOT NULL;

ALTER TABLE public.nexora_expenses ADD COLUMN IF NOT EXISTS accounting_category_code smallint NULL REFERENCES public.nexora_accounting_categories(code);

DROP FUNCTION IF EXISTS public.list_nexora_purchases(date, date);
CREATE OR REPLACE FUNCTION public.list_nexora_purchases(range_from date, range_to date)
RETURNS TABLE(id uuid, created_at timestamptz, item_name text, unit text, quantity numeric, unit_cost_cop numeric,
              total_cop numeric, note text, created_by_name text, registered_at timestamptz, accounting_category_code smallint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede ver las compras'; END IF;
  RETURN QUERY
  SELECT m.id, m.created_at, i.name, i.unit, m.quantity, m.unit_cost_cop,
         round(m.quantity * COALESCE(m.unit_cost_cop, 0)), m.note, COALESCE(p.display_name, '—'), m.registered_at, i.accounting_category_code
  FROM public.nexora_inventory_movements m
  JOIN public.nexora_inventory_items i ON i.id = m.item_id
  LEFT JOIN public.nexora_profiles p ON p.id = m.created_by
  WHERE m.kind = 'purchase' AND (m.created_at AT TIME ZONE 'America/Bogota')::date BETWEEN range_from AND range_to
  ORDER BY m.created_at DESC;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_nexora_purchases(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_purchases(date, date) TO authenticated;

DROP FUNCTION IF EXISTS public.create_nexora_expense(date, text, text, integer, text, text);
CREATE OR REPLACE FUNCTION public.create_nexora_expense(
  spent_on_input date, category_input text, description_input text, amount_input integer,
  method_input text DEFAULT 'efectivo', supplier_input text DEFAULT NULL, accounting_category_input smallint DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede registrar gastos'; END IF;
  IF spent_on_input IS NULL THEN RAISE EXCEPTION 'Elige la fecha del gasto'; END IF;
  IF spent_on_input > (now() AT TIME ZONE 'America/Bogota')::date THEN RAISE EXCEPTION 'La fecha del gasto no puede ser futura'; END IF;
  IF amount_input IS NULL OR amount_input <= 0 THEN RAISE EXCEPTION 'El valor del gasto debe ser mayor a cero'; END IF;
  INSERT INTO public.nexora_expenses (spent_on, category, description, supplier, amount_cop, method, accounting_category_code)
  VALUES (spent_on_input, category_input, btrim(description_input), NULLIF(btrim(supplier_input), ''), amount_input, COALESCE(method_input, 'efectivo'), accounting_category_input)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_nexora_expense(date, text, text, integer, text, text, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_nexora_expense(date, text, text, integer, text, text, smallint) TO authenticated;

DROP FUNCTION IF EXISTS public.list_nexora_expenses(date, date);
CREATE OR REPLACE FUNCTION public.list_nexora_expenses(range_from date, range_to date)
RETURNS TABLE(id uuid, spent_on date, category text, description text, supplier text, amount_cop integer, method text,
              created_at timestamptz, created_by_name text, voided_at timestamptz, void_reason text, accounting_category_code smallint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede ver los gastos'; END IF;
  RETURN QUERY
  SELECT e.id, e.spent_on, e.category, e.description, e.supplier, e.amount_cop, e.method, e.created_at,
         COALESCE(p.display_name, '—'), e.voided_at, e.void_reason, e.accounting_category_code
  FROM public.nexora_expenses e
  LEFT JOIN public.nexora_profiles p ON p.id = e.created_by
  WHERE e.spent_on BETWEEN range_from AND range_to
  ORDER BY e.spent_on DESC, e.created_at DESC;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_nexora_expenses(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_expenses(date, date) TO authenticated;
