/*
  # Combos de la carta

  Un combo es un producto normal de la carta (categoría "Combos") con precio propio,
  más la lista de productos que lleva (nexora_combo_components).

  - Inventario: al vender un combo se descuentan los insumos de la receta de cada
    producto que lleva, multiplicados por su cantidad. Se calcula al momento, así que si
    cambias una receta el combo la sigue. (Las opciones a escoger de un producto
    componente, como el sabor de una limonada, no cuentan: se usa su receta base.)
  - Caja y reportes: el combo es un producto, así que se cobra y se reporta a su precio.
  - Solo propietario y gerente pueden crear o cambiar combos. Los nombres y precios de
    los componentes salen de la carta, nunca se escriben a mano.
  - El precio del combo no puede ser mayor que la suma de los productos sueltos.
*/

CREATE TABLE IF NOT EXISTS public.nexora_combo_components (
  combo_id uuid NOT NULL REFERENCES public.nexora_products(id) ON DELETE CASCADE,
  component_id uuid NOT NULL REFERENCES public.nexora_products(id) ON DELETE RESTRICT,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  PRIMARY KEY (combo_id, component_id),
  CHECK (combo_id <> component_id)
);

CREATE INDEX IF NOT EXISTS nexora_combo_components_component_idx ON public.nexora_combo_components (component_id);

ALTER TABLE public.nexora_combo_components ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nexora_combo_components FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.nexora_is_manager()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role IN ('owner', 'manager'));
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_is_manager() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_is_manager() TO authenticated;

-- Insumos que gasta una unidad de un producto: su receta, o la de sus componentes si es combo.
CREATE OR REPLACE FUNCTION public.nexora_product_recipe_lines(product_id_input uuid)
RETURNS TABLE(item_id uuid, quantity numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT r.item_id, r.quantity
  FROM public.nexora_product_recipes r
  WHERE r.product_id = product_id_input AND r.is_active
  UNION ALL
  SELECT r.item_id, r.quantity * cc.quantity
  FROM public.nexora_combo_components cc
  JOIN public.nexora_product_recipes r ON r.product_id = cc.component_id AND r.is_active
  WHERE cc.combo_id = product_id_input;
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_product_recipe_lines(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.nexora_order_requirements(order_id_input uuid)
RETURNS TABLE(item_id uuid, required_quantity numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT x.item_id, SUM(x.qty)::numeric(12,3)
  FROM (
    SELECT l.item_id, l.quantity * oi.quantity AS qty
    FROM public.nexora_order_items oi
    CROSS JOIN LATERAL public.nexora_product_recipe_lines(oi.product_id) l
    WHERE oi.order_id = order_id_input
    UNION ALL
    SELECT cl.item_id, cl.quantity * oi.quantity AS qty
    FROM public.nexora_order_items oi
    CROSS JOIN LATERAL unnest(oi.choices) AS c(choice_id)
    JOIN public.nexora_option_choice_lines cl ON cl.choice_id = c.choice_id
    WHERE oi.order_id = order_id_input
  ) x
  GROUP BY x.item_id;
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_order_requirements(uuid) FROM PUBLIC, anon, authenticated;

-- Porciones disponibles por producto (vacío = sin límite). Respeta el interruptor de inventario.
CREATE OR REPLACE FUNCTION public.get_nexora_menu_availability()
RETURNS TABLE(product_id uuid, servings_available integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id,
         CASE WHEN public.nexora_stock_limit_enabled()
              THEN MIN(GREATEST(FLOOR(i.current_stock / l.quantity), 0))::integer
              ELSE NULL::integer
         END
  FROM public.nexora_products p
  LEFT JOIN LATERAL public.nexora_product_recipe_lines(p.id) l ON true
  LEFT JOIN public.nexora_inventory_items i ON i.id = l.item_id
  WHERE p.is_active AND p.is_available
  GROUP BY p.id;
$$;
REVOKE EXECUTE ON FUNCTION public.get_nexora_menu_availability() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_nexora_menu_availability() TO anon, authenticated;

-- Productos que se pueden meter en un combo (todo viene de la carta).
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
  WHERE p.is_active
    AND NOT EXISTS (SELECT 1 FROM public.nexora_combo_components cc WHERE cc.combo_id = p.id)
  ORDER BY c.sort_order, c.name, p.name;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_nexora_combos()
RETURNS TABLE(combo_id uuid, name text, description text, price_cop integer, is_active boolean, loose_total_cop integer, components jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede ver los combos'; END IF;
  RETURN QUERY
  SELECT p.id, p.name, p.description, p.price_cop, p.is_active,
         COALESCE(SUM(cp.price_cop * cc.quantity), 0)::integer,
         COALESCE(jsonb_agg(jsonb_build_object('product_id', cp.id, 'name', cp.name, 'price_cop', cp.price_cop, 'quantity', cc.quantity) ORDER BY cp.name), '[]'::jsonb)
  FROM public.nexora_products p
  JOIN public.nexora_combo_components cc ON cc.combo_id = p.id
  JOIN public.nexora_products cp ON cp.id = cc.component_id
  GROUP BY p.id
  ORDER BY p.is_active DESC, p.name;
END;
$$;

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

REVOKE EXECUTE ON FUNCTION public.list_nexora_combo_products() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.list_nexora_combos() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.save_nexora_combo(uuid, text, text, integer, boolean, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_combo_products() TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_nexora_combos() TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_nexora_combo(uuid, text, text, integer, boolean, jsonb) TO authenticated;
