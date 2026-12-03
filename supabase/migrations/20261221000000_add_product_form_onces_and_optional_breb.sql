/*
  Crear productos desde la app, categoría Onces, bebidas enlazadas y Bre-B sin código obligatorio.

  - Categoría "Onces" (si no existe).
  - Bebidas embotelladas (Coca Cola, Colombiana, Manzana 400 ml): receta 1 unidad del insumo del mismo nombre.
  - list_nexora_product_form_options(): categorías e insumos para el formulario (solo propietario/gerente).
  - save_nexora_product(): crea un producto (categoría nueva si no existe) y opcionalmente lo enlaza a un insumo.
  - approve_nexora_order_payment: Bre-B sin referencia se guarda como 'Sin referencia'.
*/

INSERT INTO public.nexora_categories (name, description, sort_order)
SELECT 'Onces', 'Arepas y acompañamientos de onces', COALESCE((SELECT MAX(sort_order) FROM public.nexora_categories), 0) + 1
WHERE NOT EXISTS (SELECT 1 FROM public.nexora_categories WHERE lower(trim(name)) = 'onces');

INSERT INTO public.nexora_product_recipes (product_id, item_id, quantity, is_active)
SELECT p.id, i.id, 1, true
FROM public.nexora_products p
JOIN public.nexora_inventory_items i ON lower(trim(i.name)) = lower(trim(p.name)) AND i.unit = 'unidad'
WHERE lower(trim(p.name)) IN ('coca cola 400 ml', 'colombiana 400 ml', 'manzana 400 ml')
  AND NOT EXISTS (SELECT 1 FROM public.nexora_product_recipes r WHERE r.product_id = p.id AND r.item_id = i.id);

CREATE OR REPLACE FUNCTION public.list_nexora_product_form_options()
RETURNS TABLE(kind text, id uuid, name text, unit text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede crear productos'; END IF;
  RETURN QUERY
    SELECT 'categoria'::text, c.id, c.name, NULL::text FROM public.nexora_categories c WHERE c.is_active
    UNION ALL
    SELECT 'insumo'::text, i.id, i.name, i.unit FROM public.nexora_inventory_items i WHERE i.is_active
    ORDER BY 1, 3;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_nexora_product(
  name_input text, category_input text, price_input integer, description_input text DEFAULT '',
  item_input uuid DEFAULT NULL, quantity_input numeric DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_name text := trim(coalesce(name_input, ''));
  v_cat text := trim(coalesce(category_input, ''));
  v_cat_id uuid;
  v_id uuid;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede crear productos'; END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'Escribe el nombre del producto'; END IF;
  IF v_cat = '' THEN RAISE EXCEPTION 'Escoge o escribe la categoría'; END IF;
  IF price_input IS NULL OR price_input < 0 THEN RAISE EXCEPTION 'Escribe un precio válido'; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_products p WHERE lower(trim(p.name)) = lower(v_name) AND p.is_active) THEN
    RAISE EXCEPTION 'Ya existe un producto llamado %', v_name;
  END IF;
  IF item_input IS NOT NULL AND (quantity_input IS NULL OR quantity_input <= 0) THEN
    RAISE EXCEPTION 'Escribe cuánto insumo gasta cada venta';
  END IF;

  SELECT c.id INTO v_cat_id FROM public.nexora_categories c WHERE lower(trim(c.name)) = lower(v_cat) ORDER BY c.is_active DESC LIMIT 1;
  IF v_cat_id IS NULL THEN
    INSERT INTO public.nexora_categories (name, sort_order)
    VALUES (v_cat, COALESCE((SELECT MAX(sort_order) FROM public.nexora_categories), 0) + 1)
    RETURNING id INTO v_cat_id;
  ELSE
    UPDATE public.nexora_categories SET is_active = true WHERE id = v_cat_id AND NOT is_active;
  END IF;

  INSERT INTO public.nexora_products (category_id, name, description, price_cop)
  VALUES (v_cat_id, v_name, trim(coalesce(description_input, '')), price_input)
  RETURNING id INTO v_id;

  IF item_input IS NOT NULL THEN
    INSERT INTO public.nexora_product_recipes (product_id, item_id, quantity, is_active)
    VALUES (v_id, item_input, quantity_input, true);
  END IF;
  RETURN v_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.list_nexora_product_form_options() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_product_form_options() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.save_nexora_product(text, text, integer, text, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_nexora_product(text, text, integer, text, uuid, numeric) TO authenticated;

-- Bre-B: el código de transferencia ya no es obligatorio al aprobar en caja.
CREATE OR REPLACE FUNCTION public.approve_nexora_order_payment(
  order_id_input uuid,
  method_input text,
  reference_input text DEFAULT NULL
)
RETURNS TABLE(payment_id uuid, payment_state text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text;
  v_total integer;
  v_payment_id uuid;
  v_reference text := NULLIF(trim(coalesce(reference_input, '')), '');
BEGIN
  SELECT o.status, o.total_cop INTO v_status, v_total
  FROM public.nexora_orders o
  WHERE o.id = order_id_input
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pedido no existe';
  END IF;

  IF v_status <> 'pending_payment' THEN
    RAISE EXCEPTION 'Este pedido ya fue aprobado o no está pendiente de pago';
  END IF;

  IF method_input = 'bre_b' AND v_reference IS NULL THEN
    v_reference := 'Sin referencia';
  END IF;

  PERFORM public.check_nexora_inventory_for_order(order_id_input);

  UPDATE public.nexora_orders o
  SET status = 'submitted', updated_at = now()
  WHERE o.id = order_id_input;

  PERFORM public.consume_nexora_order_inventory(order_id_input);

  SELECT r.payment_id INTO v_payment_id
  FROM public.register_nexora_payment(order_id_input, method_input, v_total, v_reference) r;

  UPDATE public.nexora_payments p SET status = 'paid' WHERE p.id = v_payment_id;
  UPDATE public.nexora_orders o SET payment_status = 'paid', updated_at = now() WHERE o.id = order_id_input;

  RETURN QUERY SELECT v_payment_id, 'paid'::text;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.approve_nexora_order_payment(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_nexora_order_payment(uuid, text, text) TO authenticated;
