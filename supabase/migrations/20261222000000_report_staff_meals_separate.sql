/*
  Reporte: la comida del equipo se muestra aparte (informativa) y ya no se resta otra vez en "Queda",
  porque su costo ya está dentro de las compras de insumos.
*/

CREATE OR REPLACE FUNCTION public.nexora_report_summary(range_from date, range_to date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_purchases numeric; v_expenses integer; v_staff integer; v_work integer; v_exp_cat jsonb; v_sales jsonb;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede ver los reportes'; END IF;

  WITH pay AS (
    SELECT p.order_id, p.method, p.amount_cop AS amount, (p.created_at AT TIME ZONE 'America/Bogota')::date AS day
    FROM public.nexora_payments p
    WHERE p.status = 'paid' AND (p.created_at AT TIME ZONE 'America/Bogota')::date BETWEEN range_from AND range_to
  )
  SELECT jsonb_build_object(
    'sales_total', COALESCE((SELECT sum(amount) FROM pay), 0),
    'payments_count', (SELECT count(*) FROM pay),
    'orders_count', (SELECT count(DISTINCT order_id) FROM pay),
    'by_method', COALESCE((SELECT jsonb_agg(jsonb_build_object('method', method, 'total', total, 'count', n) ORDER BY total DESC)
                           FROM (SELECT method, sum(amount) AS total, count(*) AS n FROM pay GROUP BY method) x), '[]'::jsonb),
    'by_day', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', day, 'total', total, 'count', n) ORDER BY day)
                        FROM (SELECT day, sum(amount) AS total, count(*) AS n FROM pay GROUP BY day) x), '[]'::jsonb),
    'top_products', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', name, 'quantity', qty, 'total', total) ORDER BY qty DESC, name)
                              FROM (SELECT oi.product_name AS name, sum(oi.quantity) AS qty, sum(oi.line_total_cop) AS total
                                    FROM public.nexora_order_items oi
                                    WHERE oi.order_id IN (SELECT order_id FROM pay)
                                    GROUP BY oi.product_name ORDER BY sum(oi.quantity) DESC LIMIT 15) x), '[]'::jsonb)
  ) INTO v_sales;

  SELECT COALESCE(sum(round(m.quantity * COALESCE(m.unit_cost_cop, 0))), 0) INTO v_purchases
  FROM public.nexora_inventory_movements m
  WHERE m.kind = 'purchase' AND (m.created_at AT TIME ZONE 'America/Bogota')::date BETWEEN range_from AND range_to;

  -- La comida del equipo se muestra aparte: su costo ya está dentro de las compras de insumos.
  SELECT COALESCE(sum(amount_cop) FILTER (WHERE category <> 'comida_personal'), 0),
         COALESCE(sum(amount_cop) FILTER (WHERE category = 'comida_personal'), 0)
  INTO v_expenses, v_staff FROM public.nexora_expenses
  WHERE voided_at IS NULL AND spent_on BETWEEN range_from AND range_to;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('category', category, 'total', total) ORDER BY total DESC), '[]'::jsonb)
  INTO v_exp_cat FROM (SELECT category, sum(amount_cop) AS total FROM public.nexora_expenses
                       WHERE voided_at IS NULL AND category <> 'comida_personal' AND spent_on BETWEEN range_from AND range_to GROUP BY category) x;

  SELECT COALESCE(sum(amount_cop), 0) INTO v_work FROM public.nexora_work_payments
  WHERE voided_at IS NULL AND (paid_at AT TIME ZONE 'America/Bogota')::date BETWEEN range_from AND range_to;

  RETURN v_sales || jsonb_build_object(
    'purchases_total', v_purchases, 'expenses_total', v_expenses, 'expenses_by_category', v_exp_cat,
    'work_paid_total', v_work, 'staff_meals_total', v_staff,
    'result', (v_sales->>'sales_total')::numeric - v_purchases - v_expenses - v_work
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_report_summary(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_report_summary(date, date) TO authenticated;
