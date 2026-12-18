/*
  # Fecha de la compra al registrar un movimiento de inventario

  Al registrar una compra (o merma / ajuste) se puede indicar en qué FECHA ocurrió. Antes siempre quedaba con la fecha de hoy.

  1. Changes
  - register_nexora_inventory_movement recibe movement_date_input (fecha, opcional). Sin fecha = ahora (igual que antes).
    Con fecha: el movimiento queda a las 12:00 (hora Colombia) de ese día. No acepta fechas futuras ni de hace más de 400 días.
  - El costo del insumo solo se actualiza con la compra MÁS RECIENTE por fecha: registrar una compra vieja no pisa el costo de una compra posterior.
  - El stock sigue siendo la suma de los movimientos (una compra con fecha pasada suma igual al stock actual).
  - Se puede correr varias veces.
*/

DROP FUNCTION IF EXISTS public.register_nexora_inventory_movement(uuid, text, numeric, numeric, text);

CREATE OR REPLACE FUNCTION public.register_nexora_inventory_movement(
  item_id_input uuid,
  kind_input text,
  quantity_input numeric,
  unit_cost_input numeric DEFAULT NULL,
  note_input text DEFAULT NULL,
  movement_date_input date DEFAULT NULL
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_active boolean;
  v_delta numeric(12,3);
  v_new_stock numeric(12,3);
  v_note text;
  v_cost numeric(14,4);
  v_at timestamptz := now();
  v_today date := (now() AT TIME ZONE 'America/Bogota')::date;
  v_latest boolean := true;
BEGIN
  IF kind_input NOT IN ('purchase', 'waste', 'adjustment') THEN
    RAISE EXCEPTION 'Tipo de movimiento no válido';
  END IF;

  IF quantity_input IS NULL OR quantity_input = 0 OR abs(quantity_input) > 1000000 THEN
    RAISE EXCEPTION 'La cantidad no es válida';
  END IF;

  IF kind_input IN ('purchase', 'waste') AND quantity_input < 0 THEN
    RAISE EXCEPTION 'La cantidad debe ser mayor que cero';
  END IF;

  IF kind_input = 'purchase' AND (unit_cost_input IS NULL OR unit_cost_input < 0 OR unit_cost_input > 100000000) THEN
    RAISE EXCEPTION 'Indica el costo unitario de la compra';
  END IF;

  IF movement_date_input IS NOT NULL THEN
    IF movement_date_input > v_today THEN RAISE EXCEPTION 'La fecha no puede ser futura'; END IF;
    IF movement_date_input < v_today - 400 THEN RAISE EXCEPTION 'La fecha es demasiado antigua'; END IF;
    IF movement_date_input < v_today THEN
      v_at := (movement_date_input + TIME '12:00') AT TIME ZONE 'America/Bogota';
    END IF;
  END IF;

  v_cost := round(unit_cost_input, 4);
  v_note := NULLIF(btrim(note_input), '');

  SELECT i.is_active INTO v_active
  FROM public.nexora_inventory_items i
  WHERE i.id = item_id_input
  FOR UPDATE;

  IF NOT FOUND OR v_active IS NOT TRUE THEN
    RAISE EXCEPTION 'El insumo no existe o está desactivado';
  END IF;

  v_delta := CASE kind_input
    WHEN 'waste' THEN -quantity_input
    ELSE quantity_input
  END;

  IF kind_input = 'purchase' THEN
    SELECT NOT EXISTS (
      SELECT 1 FROM public.nexora_inventory_movements m
      WHERE m.item_id = item_id_input AND m.kind = 'purchase' AND m.created_at > v_at
    ) INTO v_latest;
  END IF;

  UPDATE public.nexora_inventory_items i
  SET current_stock = i.current_stock + v_delta,
      unit_cost_cop = CASE WHEN kind_input = 'purchase' AND v_latest THEN v_cost ELSE i.unit_cost_cop END
  WHERE i.id = item_id_input
  RETURNING i.current_stock INTO v_new_stock;

  INSERT INTO public.nexora_inventory_movements (item_id, kind, quantity, unit_cost_cop, note, created_at)
  VALUES (
    item_id_input,
    kind_input,
    v_delta,
    CASE WHEN kind_input = 'purchase' THEN v_cost ELSE NULL END,
    v_note,
    v_at
  );

  RETURN v_new_stock;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.register_nexora_inventory_movement(uuid, text, numeric, numeric, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_nexora_inventory_movement(uuid, text, numeric, numeric, text, date) TO authenticated;
