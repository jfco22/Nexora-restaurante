/*
  Nuevo insumo que se vende directo en la carta (ej. una gaseosa, una cerveza).
  Crea el insumo y, en el mismo paso, el producto de la carta con el mismo nombre (categoría y precio) con una receta
  que descuenta cierta cantidad del insumo por venta (normalmente 1 unidad). Todo o nada.
  Solo propietario y gerente.
*/
CREATE OR REPLACE FUNCTION public.create_nexora_inventory_item_on_menu(
  name_input text, unit_input text, location_input text, min_stock_input numeric,
  menu_category_input text, menu_price_input integer, menu_quantity_input numeric DEFAULT 1
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_name text := trim(coalesce(name_input, ''));
  v_item uuid;
  v_cat uuid;
  v_product uuid;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo propietario o gerente puede poner un insumo en la carta'; END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'Escribe el nombre del insumo'; END IF;
  IF unit_input NOT IN ('g', 'kg', 'ml', 'l', 'unidad') THEN RAISE EXCEPTION 'Escoge la unidad'; END IF;
  IF location_input NOT IN ('nevera', 'estanteria', 'bodega') THEN RAISE EXCEPTION 'Escoge dónde se guarda'; END IF;
  IF min_stock_input IS NULL OR min_stock_input < 0 THEN RAISE EXCEPTION 'El stock mínimo no es válido'; END IF;
  SELECT c.id INTO v_cat FROM public.nexora_categories c WHERE c.name = menu_category_input AND c.is_active LIMIT 1;
  IF v_cat IS NULL THEN RAISE EXCEPTION 'Escoge la categoría de la carta de la lista'; END IF;
  IF menu_price_input IS NULL OR menu_price_input < 0 THEN RAISE EXCEPTION 'Escribe el precio de venta'; END IF;
  IF menu_quantity_input IS NULL OR menu_quantity_input <= 0 THEN RAISE EXCEPTION 'Escribe cuánto lleva cada venta'; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_products p WHERE lower(trim(p.name)) = lower(v_name) AND p.is_active) THEN
    RAISE EXCEPTION 'Ya existe un producto de la carta llamado %', v_name;
  END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_inventory_items i WHERE lower(trim(i.name)) = lower(v_name) AND i.is_active) THEN
    RAISE EXCEPTION 'Ya existe un insumo llamado %', v_name;
  END IF;

  INSERT INTO public.nexora_inventory_items (name, unit, storage_location, min_stock)
  VALUES (v_name, unit_input, location_input, min_stock_input) RETURNING id INTO v_item;
  INSERT INTO public.nexora_products (category_id, name, description, price_cop)
  VALUES (v_cat, v_name, '', menu_price_input) RETURNING id INTO v_product;
  INSERT INTO public.nexora_product_recipes (product_id, item_id, quantity, is_active)
  VALUES (v_product, v_item, menu_quantity_input, true);
  RETURN v_item;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_nexora_inventory_item_on_menu(text, text, text, numeric, text, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_nexora_inventory_item_on_menu(text, text, text, numeric, text, integer, numeric) TO authenticated;
