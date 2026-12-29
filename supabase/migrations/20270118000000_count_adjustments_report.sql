/*
  # Reporte de ajustes por conteo y pérdidas en plata
  nexora_count_adjustments_report(range_from, range_to): para el rango (hora de Colombia) devuelve
   - totales: cuánto faltó (ajustes negativos) y cuánto sobró (positivos), en plata y en cantidad de ajustes, el neto,
     y cuánto se botó como merma (para comparar).
   - por insumo: faltante, sobrante y neto en cantidad y en plata.
   - por día y por persona que hizo el conteo.
   - detalle: cada ajuste con fecha, insumo, cantidad, valor, nota y quién lo hizo.
  El valor = cantidad x costo del insumo (el costo guardado en el movimiento, y si no tiene, el costo actual del insumo).
  Solo lectura. Solo propietario y gerente.
*/
CREATE OR REPLACE FUNCTION public.nexora_count_adjustments_report(range_from date, range_to date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE v jsonb;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede ver este reporte'; END IF;
  IF range_from IS NULL OR range_to IS NULL OR range_to < range_from THEN RAISE EXCEPTION 'El rango de fechas no es válido'; END IF;
  WITH mv AS (
    SELECT m.id, m.kind, m.created_at, (m.created_at AT TIME ZONE 'America/Bogota')::date AS day,
           i.id AS item_id, i.name, i.unit, m.quantity, COALESCE(NULLIF(m.unit_cost_cop, 0), i.unit_cost_cop, 0) AS cost,
           round(m.quantity * COALESCE(NULLIF(m.unit_cost_cop, 0), i.unit_cost_cop, 0)) AS value_cop,
           m.note, COALESCE(p.display_name, 'Sin nombre') AS by_name
    FROM public.nexora_inventory_movements m
    JOIN public.nexora_inventory_items i ON i.id = m.item_id
    LEFT JOIN public.nexora_profiles p ON p.id = m.created_by
    WHERE m.kind IN ('adjustment', 'waste')
      AND (m.created_at AT TIME ZONE 'America/Bogota')::date BETWEEN range_from AND range_to
  ), adj AS (SELECT * FROM mv WHERE kind = 'adjustment')
  SELECT jsonb_build_object(
    'short_cop', COALESCE((SELECT -sum(value_cop) FROM adj WHERE quantity < 0), 0),
    'over_cop', COALESCE((SELECT sum(value_cop) FROM adj WHERE quantity > 0), 0),
    'net_cop', COALESCE((SELECT sum(value_cop) FROM adj), 0),
    'short_count', (SELECT count(*) FROM adj WHERE quantity < 0),
    'over_count', (SELECT count(*) FROM adj WHERE quantity > 0),
    'waste_cop', COALESCE((SELECT -sum(value_cop) FROM mv WHERE kind = 'waste'), 0),
    'items_without_cost', (SELECT count(DISTINCT item_id) FROM adj WHERE cost = 0),
    'by_item', COALESCE((SELECT jsonb_agg(x ORDER BY x.net_cop) FROM (
        SELECT name, unit, count(*) AS adjustments,
               COALESCE(-sum(quantity) FILTER (WHERE quantity < 0), 0) AS short_qty, COALESCE(sum(quantity) FILTER (WHERE quantity > 0), 0) AS over_qty,
               sum(quantity) AS net_qty, COALESCE(-sum(value_cop) FILTER (WHERE quantity < 0), 0) AS short_cop,
               COALESCE(sum(value_cop) FILTER (WHERE quantity > 0), 0) AS over_cop, sum(value_cop) AS net_cop
        FROM adj GROUP BY item_id, name, unit) x), '[]'::jsonb),
    'by_day', COALESCE((SELECT jsonb_agg(x ORDER BY x.day) FROM (
        SELECT day, count(*) AS adjustments, COALESCE(-sum(value_cop) FILTER (WHERE quantity < 0), 0) AS short_cop,
               COALESCE(sum(value_cop) FILTER (WHERE quantity > 0), 0) AS over_cop, sum(value_cop) AS net_cop
        FROM adj GROUP BY day) x), '[]'::jsonb),
    'by_person', COALESCE((SELECT jsonb_agg(x ORDER BY x.net_cop) FROM (
        SELECT by_name AS name, count(*) AS adjustments, COALESCE(-sum(value_cop) FILTER (WHERE quantity < 0), 0) AS short_cop,
               COALESCE(sum(value_cop) FILTER (WHERE quantity > 0), 0) AS over_cop, sum(value_cop) AS net_cop
        FROM adj GROUP BY by_name) x), '[]'::jsonb),
    'detail', COALESCE((SELECT jsonb_agg(x ORDER BY x.created_at DESC) FROM (
        SELECT created_at, name, unit, quantity, value_cop, note, by_name FROM adj ORDER BY created_at DESC LIMIT 500) x), '[]'::jsonb)
  ) INTO v;
  RETURN v;
END;
$$;
REVOKE ALL ON FUNCTION public.nexora_count_adjustments_report(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_count_adjustments_report(date, date) TO authenticated;
