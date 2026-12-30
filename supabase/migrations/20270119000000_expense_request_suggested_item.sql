/*
  # Solicitud de gasto con insumo sugerido
  Quien envía la solicitud (encargado de turno) puede, si quiere, marcar a qué insumo corresponde y cuánto compró.
  Es solo una SUGERENCIA: no toca el inventario. Al aprobar, el propietario o gerente ve el insumo y la cantidad ya puestos
  y puede confirmarlos o cambiarlos (o aprobarla como gasto normal).
  - Columnas nuevas en nexora_expense_requests: requested_item_id, requested_item_quantity.
  - request_nexora_expense recibe item_id_input y quantity_input (opcionales).
  - list_nexora_expense_requests devuelve también el insumo y la cantidad sugeridos.
  Se puede correr varias veces. No toca ventas, pagos ni gastos ya registrados.
*/
ALTER TABLE public.nexora_expense_requests
  ADD COLUMN IF NOT EXISTS requested_item_id uuid REFERENCES public.nexora_inventory_items(id),
  ADD COLUMN IF NOT EXISTS requested_item_quantity numeric(12,3);

DROP FUNCTION IF EXISTS public.request_nexora_expense(date, text, text, integer, text, text);
CREATE OR REPLACE FUNCTION public.request_nexora_expense(
  spent_on_input date, category_input text, description_input text, amount_input integer,
  method_input text DEFAULT 'efectivo', supplier_input text DEFAULT NULL,
  item_id_input uuid DEFAULT NULL, quantity_input numeric DEFAULT NULL
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT public.nexora_is_operator() THEN RAISE EXCEPTION 'Solo el encargado de turno envía solicitudes de gasto (propietario y gerente registran el gasto directo)'; END IF;
  IF spent_on_input IS NULL THEN RAISE EXCEPTION 'Elige la fecha del gasto'; END IF;
  IF spent_on_input > (now() AT TIME ZONE 'America/Bogota')::date THEN RAISE EXCEPTION 'La fecha del gasto no puede ser futura'; END IF;
  IF amount_input IS NULL OR amount_input <= 0 THEN RAISE EXCEPTION 'El valor del gasto debe ser mayor a cero'; END IF;
  IF NULLIF(btrim(description_input), '') IS NULL THEN RAISE EXCEPTION 'Escribe en qué se gastó'; END IF;
  IF item_id_input IS NOT NULL THEN
    IF quantity_input IS NULL OR quantity_input <= 0 OR quantity_input > 1000000 THEN RAISE EXCEPTION 'Escribe cuánto compraron (cantidad mayor a cero)'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.nexora_inventory_items i WHERE i.id = item_id_input AND i.is_active) THEN RAISE EXCEPTION 'El insumo no existe o está desactivado'; END IF;
  END IF;
  INSERT INTO public.nexora_expense_requests (spent_on, category, description, supplier, amount_cop, method, requested_item_id, requested_item_quantity)
  VALUES (spent_on_input, category_input, btrim(description_input), NULLIF(btrim(supplier_input), ''), amount_input, COALESCE(method_input, 'efectivo'),
          item_id_input, CASE WHEN item_id_input IS NULL THEN NULL ELSE quantity_input END)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

DROP FUNCTION IF EXISTS public.list_nexora_expense_requests();
CREATE OR REPLACE FUNCTION public.list_nexora_expense_requests()
RETURNS TABLE(id uuid, spent_on date, category text, description text, supplier text, amount_cop integer, method text,
              status text, requested_at timestamptz, requested_by_name text, decided_at timestamptz, decided_by_name text, reject_reason text,
              item_name text, item_quantity numeric, item_unit text,
              suggested_item_id uuid, suggested_item_name text, suggested_quantity numeric, suggested_unit text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT (public.nexora_is_manager() OR public.nexora_is_operator()) THEN RAISE EXCEPTION 'No tienes permiso para ver las solicitudes de gasto'; END IF;
  RETURN QUERY
  SELECT r.id, r.spent_on, r.category, r.description, r.supplier, r.amount_cop, r.method, r.status, r.requested_at,
         COALESCE(rp.display_name, 'Equipo'), r.decided_at, dp.display_name, r.reject_reason,
         CASE WHEN public.nexora_is_manager() THEN ii.name END,
         CASE WHEN public.nexora_is_manager() THEN r.item_quantity END,
         CASE WHEN public.nexora_is_manager() THEN ii.unit END,
         r.requested_item_id, si.name, r.requested_item_quantity, si.unit
  FROM public.nexora_expense_requests r
  LEFT JOIN public.nexora_profiles rp ON rp.id = r.requested_by
  LEFT JOIN public.nexora_profiles dp ON dp.id = r.decided_by
  LEFT JOIN public.nexora_inventory_items ii ON ii.id = r.item_id
  LEFT JOIN public.nexora_inventory_items si ON si.id = r.requested_item_id
  WHERE r.requested_at >= now() - interval '60 days'
    AND (public.nexora_is_manager() OR r.requested_by = auth.uid())
  ORDER BY (r.status = 'pending') DESC, r.requested_at DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.request_nexora_expense(date, text, text, integer, text, text, uuid, numeric) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.list_nexora_expense_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_nexora_expense(date, text, text, integer, text, text, uuid, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_nexora_expense_requests() TO authenticated;
