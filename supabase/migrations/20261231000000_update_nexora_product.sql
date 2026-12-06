/*
  Editar un producto de la carta (nombre, categoría, precio, descripción, disponible) o quitarlo de la carta.
  Solo propietario y gerente. Quitar = desactivar (las ventas ya hechas conservan el producto).
  Cambiar el nombre no cambia las ventas ya hechas: cada pedido guarda el nombre que tenía al venderse.
*/
CREATE OR REPLACE FUNCTION public.update_nexora_product(
  product_id_input uuid, name_input text, category_input text, price_input integer,
  description_input text DEFAULT '', available_input boolean DEFAULT true, active_input boolean DEFAULT true
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_name text := trim(coalesce(name_input, ''));
  v_cat uuid;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede editar la carta'; END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'Escribe el nombre del producto'; END IF;
  IF char_length(v_name) > 120 THEN RAISE EXCEPTION 'El nombre es demasiado largo'; END IF;
  IF price_input IS NULL OR price_input < 0 THEN RAISE EXCEPTION 'Escribe el precio de venta'; END IF;
  SELECT c.id INTO v_cat FROM public.nexora_categories c WHERE c.name = category_input AND c.is_active LIMIT 1;
  IF v_cat IS NULL THEN RAISE EXCEPTION 'Escoge la categoría de la lista'; END IF;
  IF active_input AND EXISTS (SELECT 1 FROM public.nexora_products p WHERE lower(trim(p.name)) = lower(v_name) AND p.is_active AND p.id <> product_id_input) THEN
    RAISE EXCEPTION 'Ya existe otro producto llamado %', v_name;
  END IF;
  UPDATE public.nexora_products
  SET name = v_name, category_id = v_cat, price_cop = price_input, description = coalesce(description_input, ''),
      is_available = coalesce(available_input, true) AND coalesce(active_input, true), is_active = coalesce(active_input, true)
  WHERE id = product_id_input;
  IF NOT FOUND THEN RAISE EXCEPTION 'El producto no existe'; END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.update_nexora_product(uuid, text, text, integer, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_nexora_product(uuid, text, text, integer, text, boolean, boolean) TO authenticated;
