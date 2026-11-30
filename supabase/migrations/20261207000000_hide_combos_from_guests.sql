/*
  # Los combos son solo para el personal

  Los invitados y clientes (menú por enlace, sin iniciar sesión) no ven los combos ni pueden pedirlos.
  Todos los usuarios con sesión sí los ven.

  - nexora_products.staff_only: true en los combos (se marca solo al crear un combo).
  - La carta pública (rol anon) ya no lee los productos staff_only.
  - get_nexora_menu_availability no los lista para anon.
  - Un pedido sin sesión que incluya un producto staff_only se rechaza (aunque lo intenten por la API).
*/

ALTER TABLE public.nexora_products ADD COLUMN IF NOT EXISTS staff_only boolean NOT NULL DEFAULT false;

UPDATE public.nexora_products p SET staff_only = true
WHERE EXISTS (SELECT 1 FROM public.nexora_combo_components cc WHERE cc.combo_id = p.id);

CREATE OR REPLACE FUNCTION public.nexora_mark_combo_staff_only()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  UPDATE public.nexora_products SET staff_only = true WHERE id = NEW.combo_id AND NOT staff_only;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS nexora_mark_combo_staff_only ON public.nexora_combo_components;
CREATE TRIGGER nexora_mark_combo_staff_only AFTER INSERT ON public.nexora_combo_components
  FOR EACH ROW EXECUTE FUNCTION public.nexora_mark_combo_staff_only();

DROP POLICY IF EXISTS "Public can read products" ON public.nexora_products;
DROP POLICY IF EXISTS "Guests read public products" ON public.nexora_products;
DROP POLICY IF EXISTS "Staff read all products" ON public.nexora_products;
CREATE POLICY "Guests read public products" ON public.nexora_products FOR SELECT TO anon USING (NOT staff_only);
CREATE POLICY "Staff read all products" ON public.nexora_products FOR SELECT TO authenticated USING (true);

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
  WHERE p.is_active AND p.is_available AND (NOT p.staff_only OR auth.uid() IS NOT NULL)
  GROUP BY p.id;
$$;
REVOKE EXECUTE ON FUNCTION public.get_nexora_menu_availability() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_nexora_menu_availability() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.nexora_block_staff_only_items_for_guests()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL AND EXISTS (SELECT 1 FROM public.nexora_products p WHERE p.id = NEW.product_id AND p.staff_only) THEN
    RAISE EXCEPTION 'Ese producto no está disponible en el menú para clientes';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS nexora_block_staff_only_items_for_guests ON public.nexora_order_items;
CREATE TRIGGER nexora_block_staff_only_items_for_guests BEFORE INSERT ON public.nexora_order_items
  FOR EACH ROW EXECUTE FUNCTION public.nexora_block_staff_only_items_for_guests();
