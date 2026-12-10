/*
  Solicitudes de gasto: al aprobar, el propietario o gerente decide si el gasto es
    a) un gasto normal (como hasta ahora: se crea el gasto), o
    b) una COMPRA DE INSUMO (por ejemplo cilantro que compró un mesero): entra al inventario como compra
       (suma al stock y actualiza el costo del insumo = valor / cantidad). En ese caso NO se crea un gasto aparte,
       porque la compra ya cuenta en el reporte de compras (así no se cuenta dos veces).
  Solo propietario y gerente ven y usan esta opción (la solicitud la sigue enviando el encargado de turno igual que antes).
  Se puede correr varias veces.
*/
ALTER TABLE public.nexora_expense_requests
  ADD COLUMN IF NOT EXISTS item_id uuid REFERENCES public.nexora_inventory_items(id),
  ADD COLUMN IF NOT EXISTS item_quantity numeric(12,3),
  ADD COLUMN IF NOT EXISTS movement_id uuid;

DROP FUNCTION IF EXISTS public.approve_nexora_expense_request(uuid);
DROP FUNCTION IF EXISTS public.list_nexora_expense_requests();

CREATE OR REPLACE FUNCTION public.approve_nexora_expense_request(
  request_id_input uuid, item_id_input uuid DEFAULT NULL, quantity_input numeric DEFAULT NULL
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE r public.nexora_expense_requests%ROWTYPE; v_expense uuid; v_movement uuid; v_active boolean; v_cost numeric(14,4);
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede aprobar gastos'; END IF;
  SELECT * INTO r FROM public.nexora_expense_requests WHERE nexora_expense_requests.id = request_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La solicitud no existe'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'Esta solicitud ya fue resuelta'; END IF;

  IF item_id_input IS NULL THEN
    INSERT INTO public.nexora_expenses (spent_on, category, description, supplier, amount_cop, method, created_by)
    VALUES (r.spent_on, r.category, r.description, r.supplier, r.amount_cop, r.method, r.requested_by)
    RETURNING id INTO v_expense;
    UPDATE public.nexora_expense_requests SET status = 'approved', decided_by = auth.uid(), decided_at = now(), expense_id = v_expense
    WHERE nexora_expense_requests.id = request_id_input;
    RETURN v_expense;
  END IF;

  IF quantity_input IS NULL OR quantity_input <= 0 OR quantity_input > 1000000 THEN RAISE EXCEPTION 'Escribe cuánto compraron (cantidad mayor a cero)'; END IF;
  SELECT i.is_active INTO v_active FROM public.nexora_inventory_items i WHERE i.id = item_id_input FOR UPDATE;
  IF NOT FOUND OR v_active IS NOT TRUE THEN RAISE EXCEPTION 'El insumo no existe o está desactivado'; END IF;
  v_cost := round(r.amount_cop::numeric / quantity_input, 4);

  UPDATE public.nexora_inventory_items i
  SET current_stock = i.current_stock + quantity_input, unit_cost_cop = v_cost
  WHERE i.id = item_id_input;
  INSERT INTO public.nexora_inventory_movements (item_id, kind, quantity, unit_cost_cop, note, created_at)
  VALUES (item_id_input, 'purchase', quantity_input, v_cost,
          'Compra desde solicitud de gasto: ' || r.description,
          (r.spent_on::timestamp + interval '12 hours') AT TIME ZONE 'America/Bogota')
  RETURNING id INTO v_movement;
  UPDATE public.nexora_expense_requests
  SET status = 'approved', decided_by = auth.uid(), decided_at = now(), item_id = item_id_input, item_quantity = quantity_input, movement_id = v_movement
  WHERE nexora_expense_requests.id = request_id_input;
  RETURN v_movement;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_nexora_expense_requests()
RETURNS TABLE(id uuid, spent_on date, category text, description text, supplier text, amount_cop integer, method text,
              status text, requested_at timestamptz, requested_by_name text, decided_at timestamptz, decided_by_name text, reject_reason text,
              item_name text, item_quantity numeric, item_unit text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT (public.nexora_is_manager() OR public.nexora_is_operator()) THEN RAISE EXCEPTION 'No tienes permiso para ver las solicitudes de gasto'; END IF;
  RETURN QUERY
  SELECT r.id, r.spent_on, r.category, r.description, r.supplier, r.amount_cop, r.method, r.status, r.requested_at,
         COALESCE(rp.display_name, 'Equipo'), r.decided_at, dp.display_name, r.reject_reason,
         CASE WHEN public.nexora_is_manager() THEN ii.name END,
         CASE WHEN public.nexora_is_manager() THEN r.item_quantity END,
         CASE WHEN public.nexora_is_manager() THEN ii.unit END
  FROM public.nexora_expense_requests r
  LEFT JOIN public.nexora_profiles rp ON rp.id = r.requested_by
  LEFT JOIN public.nexora_profiles dp ON dp.id = r.decided_by
  LEFT JOIN public.nexora_inventory_items ii ON ii.id = r.item_id
  WHERE r.requested_at >= now() - interval '60 days'
    AND (public.nexora_is_manager() OR r.requested_by = auth.uid())
  ORDER BY (r.status = 'pending') DESC, r.requested_at DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.approve_nexora_expense_request(uuid, uuid, numeric) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.list_nexora_expense_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_nexora_expense_request(uuid, uuid, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_nexora_expense_requests() TO authenticated;
