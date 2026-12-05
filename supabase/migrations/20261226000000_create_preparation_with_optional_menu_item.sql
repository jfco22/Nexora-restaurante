/*
  Nueva preparación desde un formulario con un solo campo de texto (el nombre).

  create_nexora_preparation: crea el insumo que se obtiene (o reutiliza uno existente con la misma unidad), guarda la
  preparación con los insumos de la tanda y, si se pide, la pone en el menú como producto con el mismo nombre
  (categoría y precio) que descuenta cierta cantidad de esa preparación por venta. Todo o nada.
  La parte del menú solo la puede hacer propietario o gerente.
*/
CREATE OR REPLACE FUNCTION public.create_nexora_preparation(
  name_input text,
  unit_input text,
  location_input text,
  yield_input numeric,
  lines_input jsonb,
  menu_category_input text DEFAULT NULL,
  menu_price_input integer DEFAULT NULL,
  menu_quantity_input numeric DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := trim(coalesce(name_input, ''));
  v_item uuid;
  v_unit text;
  v_prep uuid;
  v_cat uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role IN ('owner', 'manager', 'inventory')) THEN
    RAISE EXCEPTION 'Solo propietario, gerente o inventario puede crear preparaciones';
  END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'Escribe el nombre de la preparación'; END IF;
  IF unit_input NOT IN ('g', 'kg', 'ml', 'l', 'unidad') THEN RAISE EXCEPTION 'Escoge la unidad'; END IF;
  IF location_input NOT IN ('nevera', 'estanteria', 'bodega') THEN RAISE EXCEPTION 'Escoge dónde se guarda'; END IF;

  IF menu_category_input IS NOT NULL THEN
    IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo propietario o gerente puede ponerla en el menú'; END IF;
    SELECT c.id INTO v_cat FROM public.nexora_categories c WHERE c.name = menu_category_input AND c.is_active LIMIT 1;
    IF v_cat IS NULL THEN RAISE EXCEPTION 'Escoge la categoría del menú de la lista'; END IF;
    IF menu_price_input IS NULL OR menu_price_input < 0 THEN RAISE EXCEPTION 'Escribe el precio de venta'; END IF;
    IF menu_quantity_input IS NULL OR menu_quantity_input <= 0 THEN RAISE EXCEPTION 'Escribe cuánto de la preparación lleva cada venta'; END IF;
    IF EXISTS (SELECT 1 FROM public.nexora_products p WHERE lower(trim(p.name)) = lower(v_name) AND p.is_active) THEN
      RAISE EXCEPTION 'Ya existe un producto del menú llamado %', v_name;
    END IF;
  END IF;

  SELECT i.id, i.unit INTO v_item, v_unit FROM public.nexora_inventory_items i WHERE lower(trim(i.name)) = lower(v_name) AND i.is_active LIMIT 1;
  IF v_item IS NULL THEN
    INSERT INTO public.nexora_inventory_items (name, unit, storage_location) VALUES (v_name, unit_input, location_input) RETURNING id INTO v_item;
  ELSIF v_unit <> unit_input THEN
    RAISE EXCEPTION 'Ya existe el insumo % en % (no en %)', v_name, v_unit, unit_input;
  ELSIF EXISTS (SELECT 1 FROM public.nexora_preparations p WHERE p.output_item_id = v_item AND p.is_active) THEN
    RAISE EXCEPTION 'Ya existe una preparación llamada %', v_name;
  END IF;

  v_prep := public.save_nexora_preparation(v_item, yield_input, lines_input);

  IF menu_category_input IS NOT NULL THEN
    WITH new_product AS (
      INSERT INTO public.nexora_products (category_id, name, description, price_cop)
      VALUES (v_cat, v_name, '', menu_price_input) RETURNING id
    )
    INSERT INTO public.nexora_product_recipes (product_id, item_id, quantity, is_active)
    SELECT id, v_item, menu_quantity_input, true FROM new_product;
  END IF;
  RETURN v_prep;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_nexora_preparation(text, text, text, numeric, jsonb, text, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_nexora_preparation(text, text, text, numeric, jsonb, text, integer, numeric) TO authenticated;
