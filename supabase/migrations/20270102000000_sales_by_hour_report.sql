/*
  # Reporte de ventas por hora (propietario y gerente)

  nexora_sales_by_hour(desde, hasta) devuelve, en hora de Bogotá:
   - hours:    por dia y hora, pedidos y valor de los pagos recibidos
   - products: por dia, hora y producto, unidades y valor vendido (la hora es la del primer pago del pedido)
  Solo pagos en estado 'paid'. Maximo 366 dias.
*/
CREATE OR REPLACE FUNCTION public.nexora_sales_by_hour(range_from date, range_to date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_hours jsonb; v_products jsonb;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede ver este reporte'; END IF;
  IF range_to - range_from > 366 THEN RAISE EXCEPTION 'El rango maximo es de un ano'; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('d', x.d, 'h', x.h, 'orders', x.orders, 'amount', x.amount) ORDER BY x.d, x.h), '[]'::jsonb)
  INTO v_hours
  FROM (
    SELECT (pay.created_at AT TIME ZONE 'America/Bogota')::date AS d,
           EXTRACT(HOUR FROM pay.created_at AT TIME ZONE 'America/Bogota')::int AS h,
           count(DISTINCT pay.order_id) AS orders, sum(pay.amount_cop) AS amount
    FROM public.nexora_payments pay
    WHERE pay.status = 'paid' AND (pay.created_at AT TIME ZONE 'America/Bogota')::date BETWEEN range_from AND range_to
    GROUP BY 1, 2
  ) x;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('d', y.d, 'h', y.h, 'name', y.name, 'category', y.category, 'units', y.units, 'revenue', y.revenue) ORDER BY y.d, y.h, y.name), '[]'::jsonb)
  INTO v_products
  FROM (
    SELECT (f.paid_at AT TIME ZONE 'America/Bogota')::date AS d,
           EXTRACT(HOUR FROM f.paid_at AT TIME ZONE 'America/Bogota')::int AS h,
           oi.product_name AS name, COALESCE(c.name, '') AS category,
           sum(oi.quantity)::int AS units, sum(oi.line_total_cop)::bigint AS revenue
    FROM (SELECT pay.order_id, min(pay.created_at) AS paid_at FROM public.nexora_payments pay WHERE pay.status = 'paid' GROUP BY pay.order_id) f
    JOIN public.nexora_order_items oi ON oi.order_id = f.order_id
    LEFT JOIN public.nexora_products p ON p.id = oi.product_id
    LEFT JOIN public.nexora_categories c ON c.id = p.category_id
    WHERE (f.paid_at AT TIME ZONE 'America/Bogota')::date BETWEEN range_from AND range_to
    GROUP BY 1, 2, 3, 4
  ) y;

  RETURN jsonb_build_object('hours', v_hours, 'products', v_products);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_sales_by_hour(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_sales_by_hour(date, date) TO authenticated;
