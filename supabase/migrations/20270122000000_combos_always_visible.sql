/*
  # Combos: que aparezcan y se puedan eliminar todos los combos de la carta
  Un combo creado como producto normal en la categoría "Combos" (sin pasar por el botón Combos) no salía en el listado de combos
  y no se podía editar ni eliminar. Ahora un combo es: un producto que lleva componentes O que está en la categoría "Combos".
  - nexora_is_combo_product(producto): ayuda para saberlo.
  - list_nexora_combos muestra también esos (con sus productos vacíos para completarlos).
  - list_nexora_combo_products no ofrece combos como componentes.
  - save_nexora_combo puede completar un combo que estaba sin productos.
  - save_nexora_combo_extras y delete_nexora_combo funcionan con ellos.
  - delete_nexora_combo: si ya se vendió no se borra (se pierde el historial): se desactiva.
  Se puede correr varias veces. No toca ventas, pagos ni gastos.
*/
CREATE OR REPLACE FUNCTION public.nexora_is_combo_product(product_id_input uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.nexora_combo_components cc WHERE cc.combo_id = product_id_input)
      OR EXISTS (SELECT 1 FROM public.nexora_products p JOIN public.nexora_categories c ON c.id = p.category_id
                 WHERE p.id = product_id_input AND lower(btrim(c.name)) = 'combos');
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_is_combo_product(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_is_combo_product(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_nexora_combo_products()
RETURNS TABLE(product_id uuid, name text, category text, price_cop integer, has_recipe boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede ver los combos'; END IF;
  RETURN QUERY
  SELECT p.id, p.name, c.name, p.price_cop,
         EXISTS (SELECT 1 FROM public.nexora_product_recipes r WHERE r.product_id = p.id AND r.is_active)
  FROM public.nexora_products p
  JOIN public.nexora_categories c ON c.id = p.category_id
  WHERE p.is_active AND NOT public.nexora_is_combo_product(p.id)
  ORDER BY c.sort_order, c.name, p.name;
END;
$$;

DROP FUNCTION IF EXISTS public.list_nexora_combos();
CREATE OR REPLACE FUNCTION public.list_nexora_combos()
RETURNS TABLE(combo_id uuid, name text, description text, price_cop integer, is_active boolean, loose_total_cop integer, components jsonb, extra_items jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede ver los combos'; END IF;
  RETURN QUERY
  SELECT p.id, p.name, p.description, p.price_cop, p.is_active,
         (SELECT COALESCE(SUM(cp.price_cop * cc.quantity), 0)::integer FROM public.nexora_combo_components cc JOIN public.nexora_products cp ON cp.id = cc.component_id WHERE cc.combo_id = p.id),
         (SELECT COALESCE(jsonb_agg(jsonb_build_object('product_id', cp.id, 'name', cp.name, 'price_cop', cp.price_cop, 'quantity', cc.quantity) ORDER BY cp.name), '[]'::jsonb)
            FROM public.nexora_combo_components cc JOIN public.nexora_products cp ON cp.id = cc.component_id WHERE cc.combo_id = p.id),
         (SELECT COALESCE(jsonb_agg(jsonb_build_object('item_id', i.id, 'name', i.name, 'unit', i.unit, 'quantity', r.quantity) ORDER BY i.name), '[]'::jsonb)
            FROM public.nexora_product_recipes r JOIN public.nexora_inventory_items i ON i.id = r.item_id WHERE r.product_id = p.id AND r.is_active)
  FROM public.nexora_products p
  WHERE public.nexora_is_combo_product(p.id)
  ORDER BY p.is_active DESC, p.name;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_nexora_combos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_combos() TO authenticated;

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
  WHERE NOT public.nexora_is_combo_product(p.id)
    AND p.id IS DISTINCT FROM combo_id_input;
  IF v_valid <> v_lines THEN RAISE EXCEPTION 'Uno de los productos ya no está en la carta o es otro combo'; END IF;

  SELECT COALESCE(sum(p.price_cop * l.quantity), 0)::integer INTO v_loose
  FROM _combo_lines l JOIN public.nexora_products p ON p.id = l.product_id;
  IF price_input > v_loose THEN
    RAISE EXCEPTION 'El combo no puede costar más que los productos sueltos (% COP). Baja el precio.', v_loose;
  END IF;

  IF v_id IS NOT NULL AND NOT public.nexora_is_combo_product(v_id) THEN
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

CREATE OR REPLACE FUNCTION public.save_nexora_combo_extras(combo_id_input uuid, items_input jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_lines integer; v_distinct integer; v_valid integer;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede cambiar combos'; END IF;
  IF NOT public.nexora_is_combo_product(combo_id_input) THEN RAISE EXCEPTION 'El combo no existe'; END IF;
  IF items_input IS NULL OR jsonb_typeof(items_input) <> 'array' THEN items_input := '[]'::jsonb; END IF;
  SELECT count(*), count(DISTINCT (e->>'item_id')),
         count(*) FILTER (WHERE (e->>'quantity') ~ '^[0-9]+(\.[0-9]+)?$' AND (e->>'quantity')::numeric > 0 AND (e->>'quantity')::numeric <= 1000000
                          AND EXISTS (SELECT 1 FROM public.nexora_inventory_items i WHERE i.id::text = e->>'item_id' AND i.is_active))
    INTO v_lines, v_distinct, v_valid FROM jsonb_array_elements(items_input) e;
  IF v_lines <> v_distinct THEN RAISE EXCEPTION 'Hay un insumo repetido en el combo'; END IF;
  IF v_valid <> v_lines THEN RAISE EXCEPTION 'Revisa los insumos: cada uno necesita una cantidad mayor a cero y debe estar activo'; END IF;
  DELETE FROM public.nexora_product_recipes WHERE product_id = combo_id_input;
  INSERT INTO public.nexora_product_recipes (product_id, item_id, quantity, is_active)
  SELECT combo_id_input, (e->>'item_id')::uuid, (e->>'quantity')::numeric, true FROM jsonb_array_elements(items_input) e;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.save_nexora_combo_extras(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_nexora_combo_extras(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_nexora_combo(combo_id_input uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede eliminar combos'; END IF;
  IF NOT public.nexora_is_combo_product(combo_id_input) THEN RAISE EXCEPTION 'El combo no existe'; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_order_items oi WHERE oi.product_id = combo_id_input) THEN
    RAISE EXCEPTION 'Este combo ya se vendió, por eso no se puede borrar (se perdería el historial). Desactívalo para que no aparezca en la carta.';
  END IF;
  DELETE FROM public.nexora_combo_components WHERE combo_id = combo_id_input;
  DELETE FROM public.nexora_products WHERE id = combo_id_input;
EXCEPTION WHEN foreign_key_violation THEN
  RAISE EXCEPTION 'Este combo está usado en otro registro y no se puede borrar. Desactívalo para que no aparezca en la carta.';
END;
$$;
REVOKE EXECUTE ON FUNCTION public.delete_nexora_combo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_nexora_combo(uuid) TO authenticated;
