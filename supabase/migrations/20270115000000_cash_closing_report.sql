/*
  # Trazabilidad de los cierres de caja

  - list_nexora_cash_closings(range_from, range_to): un renglón por turno de caja (por fecha de apertura, hora de Colombia):
    quién abrió y quién cerró, a qué hora, fondo inicial, ventas por medio de pago, efectivo esperado, contado y diferencia,
    cuántos cobros y cuántas cuentas tuvo. Si el turno sigue abierto, el esperado se calcula al momento.
  - get_nexora_cash_shift_detail(shift_id): los cobros de ese turno, uno por uno (hora, cuenta, medio, referencia, quién cobró).
  Solo lectura. Solo propietario y gerente.
*/
CREATE OR REPLACE FUNCTION public.list_nexora_cash_closings(range_from date, range_to date)
RETURNS TABLE(
  shift_id uuid, status text, opened_at timestamptz, opened_by_name text, closed_at timestamptz, closed_by_name text,
  opening_cash_cop integer, cash_sales_cop bigint, card_sales_cop bigint, bre_b_paid_cop bigint, bre_b_pending_cop bigint,
  expected_cash_cop integer, counted_cash_cop integer, difference_cop integer, payments_count bigint, orders_count bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede ver los cierres de caja'; END IF;
  IF range_from IS NULL OR range_to IS NULL OR range_to < range_from THEN RAISE EXCEPTION 'El rango de fechas no es válido'; END IF;
  RETURN QUERY
  SELECT s.id, s.status, s.opened_at, COALESCE(po.display_name, 'Sin nombre'), s.closed_at, pc.display_name,
         s.opening_cash_cop,
         COALESCE(sum(p.amount_cop) FILTER (WHERE p.method = 'cash' AND p.status = 'paid'), 0)::bigint,
         COALESCE(sum(p.amount_cop) FILTER (WHERE p.method = 'card' AND p.status = 'paid'), 0)::bigint,
         COALESCE(sum(p.amount_cop) FILTER (WHERE p.method = 'bre_b' AND p.status = 'paid'), 0)::bigint,
         COALESCE(sum(p.amount_cop) FILTER (WHERE p.method = 'bre_b' AND p.status = 'pending'), 0)::bigint,
         COALESCE(s.expected_cash_cop, (s.opening_cash_cop + COALESCE(sum(p.amount_cop) FILTER (WHERE p.method = 'cash' AND p.status = 'paid'), 0))::integer),
         s.counted_cash_cop, s.difference_cop,
         count(p.id), count(DISTINCT p.order_id)
  FROM public.nexora_cash_shifts s
  LEFT JOIN public.nexora_payments p ON p.shift_id = s.id
  LEFT JOIN public.nexora_profiles po ON po.id = s.opened_by
  LEFT JOIN public.nexora_profiles pc ON pc.id = s.closed_by
  WHERE (s.opened_at AT TIME ZONE 'America/Bogota')::date BETWEEN range_from AND range_to
  GROUP BY s.id, po.display_name, pc.display_name
  ORDER BY s.opened_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_nexora_cash_shift_detail(shift_id_input uuid)
RETURNS TABLE(
  payment_id uuid, paid_at timestamptz, order_id uuid, order_number bigint, order_type text, order_total_cop integer,
  discount_cop integer, coupon_code text, method text, status text, amount_cop integer, reference text, recorded_by_name text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede ver los cierres de caja'; END IF;
  RETURN QUERY
  SELECT p.id, p.created_at, o.id, o.order_number::bigint, o.order_type::text, o.total_cop,
         COALESCE(o.discount_cop, 0), o.coupon_code, p.method, p.status, p.amount_cop, p.reference, COALESCE(pr.display_name, 'Sin nombre')
  FROM public.nexora_payments p
  JOIN public.nexora_orders o ON o.id = p.order_id
  LEFT JOIN public.nexora_profiles pr ON pr.id = p.recorded_by
  WHERE p.shift_id = shift_id_input
  ORDER BY p.created_at;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.list_nexora_cash_closings(date, date), public.get_nexora_cash_shift_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_cash_closings(date, date), public.get_nexora_cash_shift_detail(uuid) TO authenticated;
