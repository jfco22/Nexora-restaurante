/*
  # Reporte de costos por producto (solo propietario)

  get_nexora_product_costs() devuelve, por cada producto activo de la carta, su costo de insumos:
  suma de (cantidad de la receta x costo por unidad del insumo). Los combos suman los productos que llevan.
  - costo_pct = costo / precio de venta.
  - missing = insumos de la receta que no tienen costo cargado (el costo real sería mayor).
  - has_options = el producto tiene opciones a escoger (sabor, carne...); su costo NO incluye esas opciones.
  Solo el propietario puede llamarla.
*/
CREATE OR REPLACE FUNCTION public.get_nexora_product_costs()
RETURNS TABLE(product_id uuid, name text, category text, is_combo boolean, price_cop integer, cost_cop numeric, margin_cop numeric, cost_pct numeric, lines integer, missing text, has_options boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.nexora_profiles pr WHERE pr.id = auth.uid() AND pr.role = 'owner') THEN
    RAISE EXCEPTION 'Solo el propietario puede ver los costos';
  END IF;
  RETURN QUERY
  SELECT p.id, p.name, COALESCE(c.name, ''),
         EXISTS (SELECT 1 FROM public.nexora_combo_components cc WHERE cc.combo_id = p.id),
         p.price_cop,
         round(COALESCE(x.cost, 0), 2)::numeric,
         round(p.price_cop - COALESCE(x.cost, 0), 2)::numeric,
         CASE WHEN p.price_cop > 0 THEN round(COALESCE(x.cost, 0) * 100 / p.price_cop, 1) ELSE NULL END::numeric,
         COALESCE(x.n, 0)::integer,
         x.missing,
         EXISTS (SELECT 1 FROM public.nexora_product_options po WHERE po.product_id = p.id)
  FROM public.nexora_products p
  LEFT JOIN public.nexora_categories c ON c.id = p.category_id
  LEFT JOIN LATERAL (
    SELECT sum(l.quantity * COALESCE(i.unit_cost_cop, 0)) AS cost,
           count(*) AS n,
           string_agg(DISTINCT i.name, ', ') FILTER (WHERE COALESCE(i.unit_cost_cop, 0) = 0) AS missing
    FROM public.nexora_product_recipe_lines(p.id) l
    JOIN public.nexora_inventory_items i ON i.id = l.item_id
  ) x ON true
  WHERE p.is_active
  ORDER BY c.sort_order NULLS LAST, c.name, p.name;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.get_nexora_product_costs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_nexora_product_costs() TO authenticated;
