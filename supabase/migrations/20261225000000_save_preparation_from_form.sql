/*
  Crear o editar una preparación desde la app (formulario con menús atados al inventario).

  save_nexora_preparation(output_item, yield, lines): crea la preparación del insumo resultado (o la actualiza si ya existe)
  y reemplaza los insumos crudos de la tanda, todo en una sola operación. Los resultados adicionales no se tocan.
  Solo propietario, gerente e inventario.
*/
CREATE OR REPLACE FUNCTION public.save_nexora_preparation(output_item_input uuid, yield_input numeric, lines_input jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_line jsonb;
  v_item uuid;
  v_qty numeric;
  v_seen uuid[] := ARRAY[]::uuid[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role IN ('owner', 'manager', 'inventory')) THEN
    RAISE EXCEPTION 'Solo propietario, gerente o inventario puede editar preparaciones';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.nexora_inventory_items i WHERE i.id = output_item_input AND i.is_active) THEN
    RAISE EXCEPTION 'Escoge el insumo que se obtiene de la preparación';
  END IF;
  IF yield_input IS NULL OR yield_input <= 0 THEN RAISE EXCEPTION 'Escribe cuánto rinde una tanda'; END IF;
  IF lines_input IS NULL OR jsonb_typeof(lines_input) <> 'array' OR jsonb_array_length(lines_input) = 0 THEN
    RAISE EXCEPTION 'Agrega al menos un insumo a la tanda';
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(lines_input) LOOP
    v_item := (v_line->>'item_id')::uuid;
    v_qty := (v_line->>'quantity')::numeric;
    IF v_item = output_item_input THEN RAISE EXCEPTION 'La preparación no puede gastar el mismo insumo que produce'; END IF;
    IF v_item = ANY (v_seen) THEN RAISE EXCEPTION 'Hay un insumo repetido en la tanda'; END IF;
    IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'Cada insumo necesita una cantidad mayor que cero'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.nexora_inventory_items i WHERE i.id = v_item AND i.is_active) THEN
      RAISE EXCEPTION 'Uno de los insumos ya no existe en el inventario';
    END IF;
    v_seen := v_seen || v_item;
  END LOOP;

  SELECT p.id INTO v_id FROM public.nexora_preparations p WHERE p.output_item_id = output_item_input;
  IF v_id IS NULL THEN
    INSERT INTO public.nexora_preparations (output_item_id, yield_quantity) VALUES (output_item_input, yield_input) RETURNING id INTO v_id;
  ELSE
    UPDATE public.nexora_preparations SET yield_quantity = yield_input, is_active = true WHERE id = v_id;
    DELETE FROM public.nexora_preparation_lines WHERE preparation_id = v_id;
  END IF;

  INSERT INTO public.nexora_preparation_lines (preparation_id, item_id, quantity)
  SELECT v_id, (l->>'item_id')::uuid, (l->>'quantity')::numeric FROM jsonb_array_elements(lines_input) l;
  RETURN v_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_nexora_preparation(uuid, numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_nexora_preparation(uuid, numeric, jsonb) TO authenticated;
