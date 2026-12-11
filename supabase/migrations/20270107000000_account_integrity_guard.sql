/*
  # Candado de cuentas: una cuenta cerrada siempre debe sumar lo que vale

  A) Candado en la base de datos: al terminar cualquier operación (confirmada la transacción), si un pedido
     está marcado como pagado, sin crédito y con valor > 0, la suma de sus pagos "paid" debe ser IGUAL al valor.
     Si no, la operación completa se rechaza con un mensaje claro. Aplica a toda vía: app, administrador y scripts.
     Solo se revisan los pedidos que se tocan (los antiguos no se re-validan hasta que se editen).
  B) Edición del administrador: al cambiar productos o pagos de una cuenta, la cuenta se reabre ('unpaid')
     si deja de cuadrar y se vuelve a cerrar sola cuando completada y cuadra otra vez. Así puedes editar en pasos.
  D) list_nexora_account_health(): lista de cuentas que no cuadran (solo propietario/gerente), últimos 60 días.
*/

CREATE OR REPLACE FUNCTION public.nexora_check_order_balance()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_id uuid; rec record; v_paid integer;
BEGIN
  IF TG_TABLE_NAME = 'nexora_orders' THEN v_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN v_id := OLD.order_id;
  ELSE v_id := NEW.order_id; END IF;
  IF v_id IS NULL THEN RETURN NULL; END IF;
  SELECT o.order_number, o.payment_status, o.credit_status, o.total_cop, o.status INTO rec FROM public.nexora_orders o WHERE o.id = v_id;
  IF NOT FOUND THEN RETURN NULL; END IF;                                  -- el pedido ya no existe
  IF rec.payment_status <> 'paid' OR rec.credit_status IS NOT NULL OR rec.status = 'cancelled' OR rec.total_cop = 0 THEN RETURN NULL; END IF;
  SELECT COALESCE(sum(amount_cop) FILTER (WHERE status = 'paid'), 0) INTO v_paid FROM public.nexora_payments WHERE order_id = v_id;
  IF v_paid <> rec.total_cop THEN
    RAISE EXCEPTION 'La cuenta del pedido #% no cuadra: vale $% y los pagos suman $% (diferencia $%). Corrige el pago o el valor para que sean iguales.',
      rec.order_number, rec.total_cop, v_paid, v_paid - rec.total_cop USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS nexora_orders_balance_guard ON public.nexora_orders;
CREATE CONSTRAINT TRIGGER nexora_orders_balance_guard
  AFTER INSERT OR UPDATE OF total_cop, payment_status, status, credit_status ON public.nexora_orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.payment_status = 'paid')
  EXECUTE FUNCTION public.nexora_check_order_balance();
DROP TRIGGER IF EXISTS nexora_payments_balance_guard ON public.nexora_payments;
CREATE CONSTRAINT TRIGGER nexora_payments_balance_guard
  AFTER INSERT OR UPDATE OR DELETE ON public.nexora_payments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.nexora_check_order_balance();
DROP TRIGGER IF EXISTS nexora_order_items_balance_guard ON public.nexora_order_items;
CREATE CONSTRAINT TRIGGER nexora_order_items_balance_guard
  AFTER INSERT OR UPDATE OR DELETE ON public.nexora_order_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.nexora_check_order_balance();

-- B) Recalculo de las ediciones del administrador: reabre si no cuadra, cierra si completada y cuadra
CREATE OR REPLACE FUNCTION public.nexora_admin_recalc_order(order_id_input uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_total integer; v_paid integer; v_table uuid; v_pay text; v_credit text; v_status text;
BEGIN
  SELECT COALESCE(sum(line_total_cop), 0) INTO v_total FROM public.nexora_order_items WHERE order_id = order_id_input;
  SELECT COALESCE(sum(amount_cop) FILTER (WHERE status = 'paid'), 0) INTO v_paid FROM public.nexora_payments WHERE order_id = order_id_input;
  UPDATE public.nexora_orders SET total_cop = v_total, updated_at = now() WHERE id = order_id_input
  RETURNING table_id, payment_status, credit_status, status INTO v_table, v_pay, v_credit, v_status;
  IF v_credit IS NOT NULL OR v_pay NOT IN ('paid', 'unpaid') THEN RETURN; END IF;
  IF v_pay = 'paid' AND v_paid <> v_total AND v_total > 0 THEN
    UPDATE public.nexora_orders SET payment_status = 'unpaid', updated_at = now() WHERE id = order_id_input;
    IF v_table IS NOT NULL THEN UPDATE public.nexora_tables SET status = 'occupied', updated_at = now() WHERE id = v_table AND status = 'free'; END IF;
  ELSIF v_pay = 'unpaid' AND v_status = 'completed' AND v_total > 0 AND v_paid = v_total THEN
    UPDATE public.nexora_orders SET payment_status = 'paid', updated_at = now() WHERE id = order_id_input;
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.nexora_admin_recalc_order(uuid) FROM PUBLIC, anon, authenticated;

-- D) Revisión de cuentas
CREATE OR REPLACE FUNCTION public.list_nexora_account_health()
RETURNS TABLE(order_id uuid, order_number bigint, kind text, detail text, total_cop integer, paid_cop integer, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede ver esto'; END IF;
  RETURN QUERY
  WITH x AS (
    SELECT o.id, o.order_number, o.payment_status, o.credit_status, o.status, o.total_cop, o.created_at,
           COALESCE((SELECT sum(p.amount_cop) FROM public.nexora_payments p WHERE p.order_id = o.id AND p.status = 'paid'), 0)::integer AS paid
    FROM public.nexora_orders o
    WHERE o.created_at >= now() - interval '60 days' AND o.status <> 'cancelled' AND o.credit_status IS NULL
      AND o.payment_status IN ('paid', 'unpaid', 'pending')
  )
  SELECT x.id, x.order_number, 'cerrada_no_cuadra'::text,
         'Cuenta cerrada: vale $' || x.total_cop || ' y se cobró $' || x.paid, x.total_cop, x.paid, x.created_at
  FROM x WHERE x.payment_status = 'paid' AND x.total_cop > 0 AND x.paid <> x.total_cop
  UNION ALL
  SELECT x.id, x.order_number, 'cobro_de_mas',
         'Se cobró $' || (x.paid - x.total_cop) || ' de más', x.total_cop, x.paid, x.created_at
  FROM x WHERE x.payment_status <> 'paid' AND x.paid > x.total_cop
  UNION ALL
  SELECT x.id, x.order_number, 'completada_sin_cobrar',
         'Entregada hace más de 12 h y falta cobrar $' || (x.total_cop - x.paid), x.total_cop, x.paid, x.created_at
  FROM x WHERE x.payment_status <> 'paid' AND x.status = 'completed' AND x.total_cop > x.paid AND x.created_at < now() - interval '12 hours'
  UNION ALL
  SELECT x.id, x.order_number, 'sin_descuento_inventario',
         'Debería descontar insumos y no tiene ningún descuento', x.total_cop, x.paid, x.created_at
  FROM x WHERE x.status IN ('submitted', 'accepted', 'ready', 'completed') AND x.total_cop > 0
    AND EXISTS (SELECT 1 FROM public.nexora_order_requirements(x.id) q WHERE q.required_quantity > 0)
    AND NOT EXISTS (SELECT 1 FROM public.nexora_inventory_movements m WHERE m.order_id = x.id AND m.kind = 'consumption')
  ORDER BY 1 DESC;
END $$;
REVOKE EXECUTE ON FUNCTION public.list_nexora_account_health() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_account_health() TO authenticated;
