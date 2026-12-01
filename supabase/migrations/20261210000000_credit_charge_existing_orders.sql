/*
  # Cargar a un cliente pedidos ya hechos (incluye para llevar)

  - list_nexora_creditable_orders: pedidos enviados a cocina que todavía no se han cobrado ni cargado
    (de mesa o para llevar), para escogerlos desde Cuentas por cobrar y cargarlos a un cliente.
  - Un pedido sin mesa cargado a un cliente se marca pagado al autorizarse, para que no quede
    para siempre en "pendientes por cobrar" (las mesas se cierran con Cerrar cuenta).
*/

CREATE OR REPLACE FUNCTION public.list_nexora_creditable_orders()
RETURNS TABLE(order_id uuid, order_number bigint, table_name text, order_type text, guest_name text, status text,
              total_cop integer, created_at timestamptz, items jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede cargar pedidos a clientes'; END IF;
  RETURN QUERY
  SELECT o.id, o.order_number, t.name, o.order_type, o.guest_name, o.status, o.total_cop, o.created_at,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('name', oi.product_name, 'quantity', oi.quantity, 'line_total_cop', oi.line_total_cop) ORDER BY oi.created_at)
                   FROM public.nexora_order_items oi WHERE oi.order_id = o.id), '[]'::jsonb)
  FROM public.nexora_orders o
  LEFT JOIN public.nexora_tables t ON t.id = o.table_id
  WHERE o.status IN ('submitted', 'accepted', 'ready', 'completed')
    AND o.payment_status <> 'paid'
    AND o.credit_status IS NULL
    AND o.total_cop > 0
    AND NOT EXISTS (SELECT 1 FROM public.nexora_payments p WHERE p.order_id = o.id)
    AND o.created_at > now() - interval '60 days'
  ORDER BY o.created_at DESC
  LIMIT 50;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_nexora_creditable_orders() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_creditable_orders() TO authenticated;

CREATE OR REPLACE FUNCTION public.request_nexora_credit_charge(order_id_input uuid, customer_id_input uuid, note_input text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_status text; v_total integer; v_credit text; v_payment_status text;
  v_is_mgr boolean := public.nexora_is_manager();
BEGIN
  IF NOT public.nexora_credit_staff() THEN RAISE EXCEPTION 'No tienes permiso para cargar cuentas a clientes'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.nexora_credit_customers c WHERE c.id = customer_id_input AND c.is_active) THEN
    RAISE EXCEPTION 'Escoge un cliente con cuenta activa';
  END IF;

  SELECT o.status, o.total_cop, o.credit_status, o.payment_status INTO v_status, v_total, v_credit, v_payment_status
  FROM public.nexora_orders o WHERE o.id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La cuenta no existe'; END IF;
  IF v_credit IS NOT NULL THEN RAISE EXCEPTION 'Esta cuenta ya tiene un cargo a cliente'; END IF;
  IF v_status NOT IN ('submitted', 'accepted', 'ready', 'completed') OR v_total <= 0 THEN
    RAISE EXCEPTION 'La cuenta se puede cargar a un cliente después de enviarla a cocina';
  END IF;
  IF v_payment_status = 'paid' THEN RAISE EXCEPTION 'La cuenta ya está pagada'; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_payments p WHERE p.order_id = order_id_input) THEN
    RAISE EXCEPTION 'La cuenta ya tiene pagos registrados; no se puede cargar a un cliente';
  END IF;

  INSERT INTO public.nexora_credit_entries (customer_id, kind, status, order_id, amount_cop, note, resolved_by, resolved_at)
  VALUES (customer_id_input, 'charge', CASE WHEN v_is_mgr THEN 'approved' ELSE 'pending' END, order_id_input, v_total,
          NULLIF(btrim(note_input), ''), CASE WHEN v_is_mgr THEN auth.uid() END, CASE WHEN v_is_mgr THEN now() END);

  UPDATE public.nexora_orders
  SET credit_status = CASE WHEN v_is_mgr THEN 'approved' ELSE 'pending' END, credit_customer_id = customer_id_input, updated_at = now()
  WHERE id = order_id_input;

  -- Pedidos sin mesa (para llevar): no hay "cerrar cuenta", así que quedan como pagados al autorizarse el cargo.
  UPDATE public.nexora_orders SET payment_status = 'paid' WHERE id = order_id_input AND v_is_mgr AND table_id IS NULL;

  RETURN CASE WHEN v_is_mgr THEN 'approved' ELSE 'pending' END;
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_nexora_credit_charge(entry_id_input uuid, approve_input boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_order uuid; v_amount integer; v_total integer; v_order_status text;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede autorizar cargos'; END IF;
  SELECT e.order_id, e.amount_cop INTO v_order, v_amount
  FROM public.nexora_credit_entries e WHERE e.id = entry_id_input AND e.kind = 'charge' AND e.status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Esa solicitud ya no está pendiente'; END IF;

  SELECT o.total_cop, o.status INTO v_total, v_order_status FROM public.nexora_orders o WHERE o.id = v_order FOR UPDATE;
  IF COALESCE(approve_input, false) THEN
    IF v_order_status = 'cancelled' OR v_total <> v_amount THEN
      RAISE EXCEPTION 'La cuenta cambió o fue cancelada; rechaza la solicitud';
    END IF;
    UPDATE public.nexora_credit_entries SET status = 'approved', resolved_by = auth.uid(), resolved_at = now() WHERE id = entry_id_input;
    UPDATE public.nexora_orders SET credit_status = 'approved', updated_at = now() WHERE id = v_order;
    UPDATE public.nexora_orders SET payment_status = 'paid' WHERE id = v_order AND table_id IS NULL;
  ELSE
    UPDATE public.nexora_credit_entries SET status = 'rejected', resolved_by = auth.uid(), resolved_at = now() WHERE id = entry_id_input;
    UPDATE public.nexora_orders SET credit_status = NULL, credit_customer_id = NULL, updated_at = now() WHERE id = v_order;
  END IF;
END;
$$;
