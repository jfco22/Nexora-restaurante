/*
  Reportes gerenciales: una sola consulta con todo lo que necesitan el estado de resultados, el mes a mes,
  el desglose por categoría contable (como la hoja RESUMEN del Excel) y las ventas por tipo de pedido / día de la semana.
  Solo lectura. Solo propietario y gerente.
  Clasificación: categorías contables 1-2 = costo de ventas; 3-6 y "sin categoría" = gastos operativos; 7-8 = inversión (adecuaciones y activos fijos).
  La comida del equipo (gasto comida_personal) no se suma: su costo ya está en las compras de insumos.
*/
CREATE OR REPLACE FUNCTION public.nexora_management_report(range_from date, range_to date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_result jsonb;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede ver los reportes'; END IF;

  WITH pay AS (
    SELECT p.order_id, p.amount_cop AS amount, (p.created_at AT TIME ZONE 'America/Bogota')::date AS day
    FROM public.nexora_payments p
    WHERE p.status = 'paid' AND (p.created_at AT TIME ZONE 'America/Bogota')::date BETWEEN range_from AND range_to
  ),
  ord AS (
    SELECT o.id, o.order_type, COALESCE(o.discount_cop, 0) AS discount, min(pay.day) AS day, sum(pay.amount) AS paid
    FROM pay JOIN public.nexora_orders o ON o.id = pay.order_id GROUP BY o.id, o.order_type, o.discount_cop
  ),
  cost AS (
    SELECT (m.created_at AT TIME ZONE 'America/Bogota')::date AS day,
           COALESCE(i.accounting_category_code, 1)::int AS code,
           round(m.quantity * COALESCE(m.unit_cost_cop, 0)) AS amount, 'compra'::text AS src
    FROM public.nexora_inventory_movements m JOIN public.nexora_inventory_items i ON i.id = m.item_id
    WHERE m.kind = 'purchase' AND (m.created_at AT TIME ZONE 'America/Bogota')::date BETWEEN range_from AND range_to
    UNION ALL
    SELECT e.spent_on, COALESCE(e.accounting_category_code, 0)::int, e.amount_cop::numeric, 'gasto'
    FROM public.nexora_expenses e
    WHERE e.voided_at IS NULL AND e.category <> 'comida_personal' AND e.spent_on BETWEEN range_from AND range_to
  ),
  payroll AS (
    SELECT (w.paid_at AT TIME ZONE 'America/Bogota')::date AS day, w.amount_cop::numeric AS amount
    FROM public.nexora_work_payments w
    WHERE w.voided_at IS NULL AND (w.paid_at AT TIME ZONE 'America/Bogota')::date BETWEEN range_from AND range_to
  ),
  months AS (SELECT date_trunc('month', g)::date AS month FROM generate_series(range_from::timestamp, range_to::timestamp, interval '1 month') g
             UNION SELECT date_trunc('month', range_to)::date)
  SELECT jsonb_build_object(
    'by_month', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'month', mo.month,
        'sales', COALESCE((SELECT sum(amount) FROM pay WHERE date_trunc('month', day)::date = mo.month), 0),
        'orders', (SELECT count(DISTINCT order_id) FROM pay WHERE date_trunc('month', day)::date = mo.month),
        'cogs', COALESCE((SELECT sum(amount) FROM cost WHERE code IN (1, 2) AND date_trunc('month', day)::date = mo.month), 0),
        'opex', COALESCE((SELECT sum(amount) FROM cost WHERE code NOT IN (1, 2, 7, 8) AND date_trunc('month', day)::date = mo.month), 0),
        'payroll', COALESCE((SELECT sum(amount) FROM payroll WHERE date_trunc('month', day)::date = mo.month), 0),
        'invest', COALESCE((SELECT sum(amount) FROM cost WHERE code IN (7, 8) AND date_trunc('month', day)::date = mo.month), 0)
      ) ORDER BY mo.month) FROM months mo), '[]'::jsonb),
    'by_account', COALESCE((SELECT jsonb_agg(jsonb_build_object('code', code, 'records', n, 'total', total) ORDER BY code)
                            FROM (SELECT code, count(*) AS n, sum(amount) AS total FROM cost GROUP BY code) x), '[]'::jsonb),
    'by_order_type', COALESCE((SELECT jsonb_agg(jsonb_build_object('order_type', order_type, 'orders', n, 'total', total) ORDER BY total DESC)
                               FROM (SELECT order_type, count(*) AS n, sum(paid) AS total FROM ord GROUP BY order_type) x), '[]'::jsonb),
    'by_weekday', COALESCE((SELECT jsonb_agg(jsonb_build_object('dow', dow, 'days', days, 'total', total) ORDER BY dow)
                            FROM (SELECT extract(isodow FROM day)::int AS dow, count(DISTINCT day) AS days, sum(amount) AS total FROM pay GROUP BY 1) x), '[]'::jsonb),
    'discounts_total', COALESCE((SELECT sum(discount) FROM ord), 0),
    'days_with_sales', (SELECT count(DISTINCT day) FROM pay)
  ) INTO v_result;
  RETURN v_result;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_management_report(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_management_report(date, date) TO authenticated;
