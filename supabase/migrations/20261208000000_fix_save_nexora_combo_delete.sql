/*
  # Arreglo: guardar combos (error 21000)

  Supabase no deja ejecutar un DELETE sin WHERE desde la app. save_nexora_combo usaba uno
  para limpiar su tabla temporal. Ahora la recrea. Es seguro ejecutarlo aunque ya hayas corrido el 26.
*/

CREATE OR REPLACE FUNCTION public.save_nexora_combo(
  combo_id_input uuid,
  name_input text,
  description_input text,
  price_input integer,
  active_input boolean,
  components_input jsonb
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_name text := btrim(COALESCE(name_input, ''));
  v_id uuid := combo_id_input;
  v_category uuid;
  v_loose integer;
  v_units integer;
  v_lines integer;
  v_distinct integer;
  v_valid integer;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede crear combos'; END IF;
  IF char_length(v_name) < 1 OR char_length(v_name) > 120 THEN RAISE EXCEPTION 'Escribe el nombre del combo (hasta 120 letras)'; END IF;
  IF price_input IS NULL OR price_input <= 0 THEN RAISE EXCEPTION 'Escribe el precio de venta del combo'; END IF;
  IF components_input IS NULL OR jsonb_typeof(components_input) <> 'array' OR jsonb_array_length(components_input) = 0 THEN
    RAISE EXCEPTION 'Agrega al menos un producto al combo';
  END IF;
  IF jsonb_array_length(components_input) > 12 THEN RAISE EXCEPTION 'Un combo puede llevar hasta 12 productos distintos'; END IF;

  -- Sin DELETE sin WHERE: Supabase lo bloquea (error 21000) para las llamadas de la app.
  DROP TABLE IF EXISTS _combo_lines;
  CREATE TEMP TABLE _combo_lines (product_id uuid, quantity integer) ON COMMIT DROP;
  BEGIN
    INSERT INTO _combo_lines (product_id, quantity)
    SELECT (e->>'product_id')::uuid, (e->>'quantity')::integer FROM jsonb_array_elements(components_input) e;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'Los productos del combo no tienen el formato correcto';
  END;

  SELECT count(*), count(DISTINCT product_id), COALESCE(sum(quantity), 0) INTO v_lines, v_distinct, v_units FROM _combo_lines;
  IF v_lines <> v_distinct THEN RAISE EXCEPTION 'Un producto aparece repetido en el combo: súmale la cantidad en una sola línea'; END IF;
  IF EXISTS (SELECT 1 FROM _combo_lines WHERE quantity IS NULL OR quantity < 1 OR quantity > 10) THEN
    RAISE EXCEPTION 'Cada producto del combo lleva entre 1 y 10 unidades';
  END IF;
  IF v_units < 2 THEN RAISE EXCEPTION 'Un combo lleva al menos dos productos (o dos unidades del mismo)'; END IF;

  SELECT count(*) INTO v_valid
  FROM _combo_lines l
  JOIN public.nexora_products p ON p.id = l.product_id AND p.is_active
  WHERE NOT EXISTS (SELECT 1 FROM public.nexora_combo_components cc WHERE cc.combo_id = p.id)
    AND p.id IS DISTINCT FROM combo_id_input;
  IF v_valid <> v_lines THEN RAISE EXCEPTION 'Uno de los productos ya no está en la carta o es otro combo'; END IF;

  SELECT COALESCE(sum(p.price_cop * l.quantity), 0)::integer INTO v_loose
  FROM _combo_lines l JOIN public.nexora_products p ON p.id = l.product_id;
  IF price_input > v_loose THEN
    RAISE EXCEPTION 'El combo no puede costar más que los productos sueltos (% COP). Baja el precio.', v_loose;
  END IF;

  IF v_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.nexora_combo_components cc WHERE cc.combo_id = v_id) THEN
    RAISE EXCEPTION 'Ese combo no existe';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.nexora_products p
    WHERE lower(btrim(p.name)) = lower(v_name) AND p.id IS DISTINCT FROM v_id
  ) THEN
    RAISE EXCEPTION 'Ya existe un producto con el nombre "%" en la carta. Usa otro nombre.', v_name;
  END IF;

  SELECT c.id INTO v_category FROM public.nexora_categories c WHERE lower(btrim(c.name)) = 'combos' ORDER BY c.is_active DESC LIMIT 1;
  IF v_category IS NULL THEN
    INSERT INTO public.nexora_categories (name, sort_order)
    VALUES ('Combos', COALESCE((SELECT max(sort_order) + 1 FROM public.nexora_categories), 0))
    RETURNING id INTO v_category;
  ELSE
    UPDATE public.nexora_categories SET is_active = true WHERE id = v_category AND NOT is_active;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.nexora_products (category_id, name, description, price_cop, is_active, is_available)
    VALUES (v_category, v_name, COALESCE(btrim(description_input), ''), price_input, COALESCE(active_input, true), COALESCE(active_input, true))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.nexora_products
    SET name = v_name, description = COALESCE(btrim(description_input), ''), price_cop = price_input,
        is_active = COALESCE(active_input, true), is_available = COALESCE(active_input, true),
        category_id = v_category, updated_at = now()
    WHERE id = v_id;
    DELETE FROM public.nexora_combo_components WHERE combo_id = v_id;
  END IF;

  INSERT INTO public.nexora_combo_components (combo_id, component_id, quantity)
  SELECT v_id, product_id, quantity FROM _combo_lines;

  RETURN v_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_nexora_combo(uuid, text, text, integer, boolean, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_nexora_combo(uuid, text, text, integer, boolean, jsonb) TO authenticated;
