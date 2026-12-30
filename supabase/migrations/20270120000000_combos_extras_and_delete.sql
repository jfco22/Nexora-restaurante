/*
  # Combos: insumos propios y eliminar
  1) Un combo ahora puede llevar INSUMOS PROPIOS además de los productos que lleva (por ejemplo la bolsa, la caja o una salsa
     extra). Se guardan como la receta del propio combo; al vender el combo se descuentan junto con los insumos de cada producto
     que lleva. (La venta, la disponibilidad y el costo del combo ya leían esa receta; solo faltaba poder cargarla.)
  2) list_nexora_combos devuelve también esos insumos (extra_items).
  3) save_nexora_combo_extras(combo, insumos): reemplaza los insumos propios del combo. Solo propietario y gerente.
  4) delete_nexora_combo(combo): elimina el combo si NUNCA se vendió. Si ya tiene ventas no se borra (se perdería el historial):
     hay que desactivarlo. Solo propietario y gerente.
  No toca ventas, pagos ni gastos. Se puede correr varias veces.
*/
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
  WHERE EXISTS (SELECT 1 FROM public.nexora_combo_components cc WHERE cc.combo_id = p.id)
  ORDER BY p.is_active DESC, p.name;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_nexora_combo_extras(combo_id_input uuid, items_input jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_lines integer; v_distinct integer; v_valid integer;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede cambiar combos'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.nexora_combo_components cc WHERE cc.combo_id = combo_id_input) THEN RAISE EXCEPTION 'El combo no existe'; END IF;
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

CREATE OR REPLACE FUNCTION public.delete_nexora_combo(combo_id_input uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede eliminar combos'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.nexora_combo_components cc WHERE cc.combo_id = combo_id_input) THEN RAISE EXCEPTION 'El combo no existe'; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_order_items oi WHERE oi.product_id = combo_id_input) THEN
    RAISE EXCEPTION 'Este combo ya se vendió, por eso no se puede borrar (se perdería el historial). Desactívalo para que no aparezca en la carta.';
  END IF;
  DELETE FROM public.nexora_combo_components WHERE combo_id = combo_id_input;
  DELETE FROM public.nexora_products WHERE id = combo_id_input;
EXCEPTION WHEN foreign_key_violation THEN
  RAISE EXCEPTION 'Este combo está usado en otro registro y no se puede borrar. Desactívalo para que no aparezca en la carta.';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.list_nexora_combos() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.save_nexora_combo_extras(uuid, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.delete_nexora_combo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_combos() TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_nexora_combo_extras(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_nexora_combo(uuid) TO authenticated;
