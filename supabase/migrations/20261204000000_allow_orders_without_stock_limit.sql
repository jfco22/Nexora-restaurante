/*
  # Pedidos sin límite por inventario (interruptor)

  Por ahora el restaurante necesita poder tomar pedidos aunque el inventario
  digitado no alcance. Este cambio agrega un interruptor en nexora_settings
  (clave 'enforce_stock_limit', por defecto apagado):

  - Apagado: check_nexora_inventory_for_order no bloquea nunca y la carta
    deja de marcar productos como agotados (servings_available = NULL).
  - Encendido: todo vuelve a funcionar como antes.

  El descuento de inventario sigue corriendo (el stock puede quedar negativo,
  lo que sirve para ver qué falta registrar). Los roles no cambian: mesero,
  cajero y demás siguen creando pedidos igual que antes.

  Para volver a activar el bloqueo:
    update public.nexora_settings set value = 'true' where key = 'enforce_stock_limit';
*/

CREATE TABLE IF NOT EXISTS public.nexora_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.nexora_settings ENABLE ROW LEVEL SECURITY;

INSERT INTO public.nexora_settings (key, value)
VALUES ('enforce_stock_limit', 'false')
ON CONFLICT (key) DO UPDATE SET value = 'false', updated_at = now();

CREATE OR REPLACE FUNCTION public.nexora_stock_limit_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT s.value = 'true' FROM public.nexora_settings s WHERE s.key = 'enforce_stock_limit'), false);
$$;

CREATE OR REPLACE FUNCTION public.check_nexora_inventory_for_order(order_id_input uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  shortage record;
BEGIN
  IF NOT public.nexora_stock_limit_enabled() THEN
    RETURN;
  END IF;

  SELECT i.name, need.required_quantity, i.current_stock AS available_stock
  INTO shortage
  FROM public.nexora_order_requirements(order_id_input) need
  JOIN public.nexora_inventory_items i ON i.id = need.item_id
  WHERE i.current_stock < need.required_quantity
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Sin inventario suficiente de %. Quita cantidades o elige otro producto.', shortage.name;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_nexora_menu_availability()
RETURNS TABLE(product_id uuid, servings_available integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id,
         CASE WHEN public.nexora_stock_limit_enabled()
              THEN MIN(GREATEST(FLOOR(i.current_stock / r.quantity), 0))::integer
              ELSE NULL::integer
         END
  FROM public.nexora_products p
  LEFT JOIN public.nexora_product_recipes r ON r.product_id = p.id AND r.is_active
  LEFT JOIN public.nexora_inventory_items i ON i.id = r.item_id
  WHERE p.is_active AND p.is_available
  GROUP BY p.id;
$$;

REVOKE EXECUTE ON FUNCTION public.nexora_stock_limit_enabled() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.check_nexora_inventory_for_order(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_nexora_menu_availability() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_nexora_menu_availability() TO anon, authenticated;
