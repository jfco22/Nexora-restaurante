/*
  # Cuentas por cobrar a clientes (fiado)

  Para clientes como los propietarios que pagan después. Se lleva una cuenta acumulada por cliente:
  - Cargo: una cuenta de mesa ya enviada a cocina se carga a un cliente. El inventario ya salió
    al enviarse a cocina; el dinero NO cuenta como venta de caja hasta que el cliente abone.
  - Un mesero o cajero solo puede PEDIR el cargo; lo autoriza el propietario o un gerente.
    Si lo pide un gerente, queda autorizado al instante.
  - Abono: solo propietario y gerente lo registran (efectivo, tarjeta, Bre-B o transferencia).
  - Saldo del cliente = cargos autorizados - abonos.

  Los abonos NO se suman a los pagos de caja ni a los reportes de ventas: se ven en la pantalla
  "Cuentas por cobrar" (por ahora quedan separados de los turnos de caja).
  Todo el acceso a las tablas es por funciones; los clientes no leen ni escriben directo.
*/

CREATE TABLE IF NOT EXISTS public.nexora_credit_customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  phone text,
  note text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS nexora_credit_customers_name_key ON public.nexora_credit_customers (lower(btrim(name)));

CREATE TABLE IF NOT EXISTS public.nexora_credit_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.nexora_credit_customers(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('charge', 'payment')),
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('pending', 'approved', 'rejected')),
  order_id uuid REFERENCES public.nexora_orders(id) ON DELETE RESTRICT,
  amount_cop integer NOT NULL CHECK (amount_cop > 0),
  method text CHECK (method IN ('cash', 'card', 'bre_b', 'transfer')),
  reference text,
  note text,
  requested_by uuid DEFAULT auth.uid(),
  resolved_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CHECK (kind <> 'charge' OR order_id IS NOT NULL),
  CHECK (kind <> 'payment' OR (method IS NOT NULL AND status = 'approved'))
);
CREATE UNIQUE INDEX IF NOT EXISTS nexora_credit_one_charge_per_order
  ON public.nexora_credit_entries (order_id) WHERE kind = 'charge' AND status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS nexora_credit_entries_customer_idx ON public.nexora_credit_entries (customer_id, created_at DESC);

ALTER TABLE public.nexora_credit_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nexora_credit_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nexora_credit_customers FROM anon, authenticated;
REVOKE ALL ON public.nexora_credit_entries FROM anon, authenticated;

ALTER TABLE public.nexora_orders
  ADD COLUMN IF NOT EXISTS credit_status text CHECK (credit_status IN ('pending', 'approved')),
  ADD COLUMN IF NOT EXISTS credit_customer_id uuid REFERENCES public.nexora_credit_customers(id) ON DELETE RESTRICT;

-- Una cuenta cargada (o con cargo pendiente) no se puede cobrar por la caja normal.
CREATE OR REPLACE FUNCTION public.nexora_block_payment_on_credit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.nexora_orders o WHERE o.id = NEW.order_id AND o.credit_status IS NOT NULL) THEN
    RAISE EXCEPTION 'Esta cuenta está cargada a un cliente (o espera autorización). Cancela la solicitud para cobrarla en caja.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS nexora_block_payment_on_credit ON public.nexora_payments;
CREATE TRIGGER nexora_block_payment_on_credit BEFORE INSERT ON public.nexora_payments
  FOR EACH ROW EXECUTE FUNCTION public.nexora_block_payment_on_credit();

-- Cerrar la cuenta: ahora también vale una cuenta cargada a un cliente y autorizada.
CREATE OR REPLACE FUNCTION public.close_nexora_table_order(order_id_input uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text;
  v_total integer;
  v_table_id uuid;
  v_credit text;
  v_paid integer;
  v_pending integer;
BEGIN
  SELECT o.status, o.total_cop, o.table_id, o.credit_status INTO v_status, v_total, v_table_id, v_credit
  FROM public.nexora_orders o
  WHERE o.id = order_id_input
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La cuenta no existe';
  END IF;

  IF v_status <> 'completed' THEN
    RAISE EXCEPTION 'La cuenta debe estar entregada antes de cerrarla';
  END IF;

  IF v_credit = 'pending' THEN
    RAISE EXCEPTION 'La cuenta espera que un administrador autorice el cargo al cliente';
  END IF;

  IF v_credit IS DISTINCT FROM 'approved' THEN
    SELECT
      COALESCE(SUM(p.amount_cop) FILTER (WHERE p.status = 'paid'), 0),
      COALESCE(SUM(p.amount_cop) FILTER (WHERE p.status = 'pending'), 0)
    INTO v_paid, v_pending
    FROM public.nexora_payments p
    WHERE p.order_id = order_id_input;

    IF v_pending > 0 THEN
      RAISE EXCEPTION 'Hay pagos Bre-B pendientes de confirmar';
    END IF;

    IF v_paid < v_total THEN
      RAISE EXCEPTION 'Aún queda saldo por cobrar';
    END IF;
  END IF;

  UPDATE public.nexora_orders o
  SET payment_status = 'paid', updated_at = now()
  WHERE o.id = order_id_input;

  IF v_table_id IS NOT NULL THEN
    UPDATE public.nexora_tables t
    SET status = 'free', updated_at = now()
    WHERE t.id = v_table_id;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.close_nexora_table_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_nexora_table_order(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.nexora_credit_staff()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role IN ('owner', 'manager', 'cashier', 'waiter'));
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_credit_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_credit_staff() TO authenticated;

-- Clientes con cuenta, solo nombre (para que el mesero escoja a quién cargar).
CREATE OR REPLACE FUNCTION public.list_nexora_credit_customers_basic()
RETURNS TABLE(customer_id uuid, name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_credit_staff() THEN RAISE EXCEPTION 'No tienes permiso para ver los clientes con cuenta'; END IF;
  RETURN QUERY SELECT c.id, c.name FROM public.nexora_credit_customers c WHERE c.is_active ORDER BY c.name;
END;
$$;

-- Clientes con saldo (solo propietario y gerente).
CREATE OR REPLACE FUNCTION public.list_nexora_credit_accounts()
RETURNS TABLE(customer_id uuid, name text, phone text, note text, is_active boolean,
              charged_cop bigint, paid_cop bigint, balance_cop bigint, last_activity timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede ver las cuentas por cobrar'; END IF;
  RETURN QUERY
  SELECT c.id, c.name, c.phone, c.note, c.is_active,
         COALESCE(SUM(e.amount_cop) FILTER (WHERE e.kind = 'charge' AND e.status = 'approved' AND o.status IS DISTINCT FROM 'cancelled'), 0)::bigint,
         COALESCE(SUM(e.amount_cop) FILTER (WHERE e.kind = 'payment' AND e.status = 'approved'), 0)::bigint,
         (COALESCE(SUM(e.amount_cop) FILTER (WHERE e.kind = 'charge' AND e.status = 'approved' AND o.status IS DISTINCT FROM 'cancelled'), 0)
          - COALESCE(SUM(e.amount_cop) FILTER (WHERE e.kind = 'payment' AND e.status = 'approved'), 0))::bigint,
         MAX(e.created_at) FILTER (WHERE e.status = 'approved')
  FROM public.nexora_credit_customers c
  LEFT JOIN public.nexora_credit_entries e ON e.customer_id = c.id
  LEFT JOIN public.nexora_orders o ON o.id = e.order_id
  GROUP BY c.id
  ORDER BY c.is_active DESC, 8 DESC, c.name;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_nexora_credit_customer(
  customer_id_input uuid, name_input text, phone_input text, note_input text, active_input boolean
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_name text := btrim(COALESCE(name_input, ''));
  v_id uuid := customer_id_input;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede crear clientes con cuenta'; END IF;
  IF char_length(v_name) < 1 OR char_length(v_name) > 80 THEN RAISE EXCEPTION 'Escribe el nombre del cliente (hasta 80 letras)'; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_credit_customers c WHERE lower(btrim(c.name)) = lower(v_name) AND c.id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'Ya existe un cliente con el nombre "%"', v_name;
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO public.nexora_credit_customers (name, phone, note, is_active)
    VALUES (v_name, NULLIF(btrim(phone_input), ''), NULLIF(btrim(note_input), ''), COALESCE(active_input, true))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.nexora_credit_customers
    SET name = v_name, phone = NULLIF(btrim(phone_input), ''), note = NULLIF(btrim(note_input), ''), is_active = COALESCE(active_input, true)
    WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ese cliente no existe'; END IF;
  END IF;
  RETURN v_id;
END;
$$;

-- Pedir (o hacer, si es gerente) el cargo de una cuenta a un cliente.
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
  ELSE
    UPDATE public.nexora_credit_entries SET status = 'rejected', resolved_by = auth.uid(), resolved_at = now() WHERE id = entry_id_input;
    UPDATE public.nexora_orders SET credit_status = NULL, credit_customer_id = NULL, updated_at = now() WHERE id = v_order;
  END IF;
END;
$$;

-- Quien pidió el cargo (o un gerente) puede retirar la solicitud mientras esté pendiente.
CREATE OR REPLACE FUNCTION public.cancel_nexora_credit_request(order_id_input uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_entry uuid;
BEGIN
  IF NOT public.nexora_credit_staff() THEN RAISE EXCEPTION 'No tienes permiso para esto'; END IF;
  SELECT e.id INTO v_entry FROM public.nexora_credit_entries e
  WHERE e.order_id = order_id_input AND e.kind = 'charge' AND e.status = 'pending'
    AND (e.requested_by = auth.uid() OR public.nexora_is_manager())
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No hay una solicitud pendiente que puedas cancelar'; END IF;
  UPDATE public.nexora_credit_entries SET status = 'rejected', resolved_by = auth.uid(), resolved_at = now() WHERE id = v_entry;
  UPDATE public.nexora_orders SET credit_status = NULL, credit_customer_id = NULL, updated_at = now() WHERE id = order_id_input;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_nexora_credit_pending()
RETURNS TABLE(entry_id uuid, order_id uuid, order_number bigint, table_name text, customer_name text,
              amount_cop integer, requested_by_name text, note text, created_at timestamptz, items jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede ver las solicitudes'; END IF;
  RETURN QUERY
  SELECT e.id, o.id, o.order_number, t.name, c.name, e.amount_cop, COALESCE(pr.display_name, '—'), e.note, e.created_at,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('name', oi.product_name, 'quantity', oi.quantity, 'line_total_cop', oi.line_total_cop) ORDER BY oi.created_at)
                   FROM public.nexora_order_items oi WHERE oi.order_id = o.id), '[]'::jsonb)
  FROM public.nexora_credit_entries e
  JOIN public.nexora_orders o ON o.id = e.order_id
  JOIN public.nexora_credit_customers c ON c.id = e.customer_id
  LEFT JOIN public.nexora_tables t ON t.id = o.table_id
  LEFT JOIN public.nexora_profiles pr ON pr.id = e.requested_by
  WHERE e.kind = 'charge' AND e.status = 'pending'
  ORDER BY e.created_at;
END;
$$;

-- Estado de cuenta de un cliente: cargos y abonos autorizados.
CREATE OR REPLACE FUNCTION public.nexora_credit_statement(customer_id_input uuid)
RETURNS TABLE(entry_id uuid, created_at timestamptz, kind text, amount_cop integer, method text, reference text, note text,
              order_number bigint, table_name text, recorded_by_name text, items jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede ver el estado de cuenta'; END IF;
  RETURN QUERY
  SELECT e.id, COALESCE(e.resolved_at, e.created_at), e.kind, e.amount_cop, e.method, e.reference, e.note,
         o.order_number, t.name, COALESCE(pr.display_name, '—'),
         COALESCE((SELECT jsonb_agg(jsonb_build_object('name', oi.product_name, 'quantity', oi.quantity, 'line_total_cop', oi.line_total_cop) ORDER BY oi.created_at)
                   FROM public.nexora_order_items oi WHERE oi.order_id = e.order_id), '[]'::jsonb)
  FROM public.nexora_credit_entries e
  LEFT JOIN public.nexora_orders o ON o.id = e.order_id
  LEFT JOIN public.nexora_tables t ON t.id = o.table_id
  LEFT JOIN public.nexora_profiles pr ON pr.id = COALESCE(e.resolved_by, e.requested_by)
  WHERE e.customer_id = customer_id_input AND e.status = 'approved' AND o.status IS DISTINCT FROM 'cancelled'
  ORDER BY COALESCE(e.resolved_at, e.created_at) DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_nexora_credit_payment(
  customer_id_input uuid, amount_input integer, method_input text, reference_input text DEFAULT NULL, note_input text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_balance bigint; v_ref text := NULLIF(btrim(reference_input), ''); v_id uuid;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede registrar abonos'; END IF;
  IF method_input NOT IN ('cash', 'card', 'bre_b', 'transfer') THEN RAISE EXCEPTION 'Método de pago no válido'; END IF;
  IF method_input IN ('bre_b', 'transfer') AND v_ref IS NULL THEN RAISE EXCEPTION 'Escribe la referencia de la transferencia'; END IF;
  IF amount_input IS NULL OR amount_input <= 0 THEN RAISE EXCEPTION 'Escribe el valor del abono'; END IF;
  PERFORM 1 FROM public.nexora_credit_customers c WHERE c.id = customer_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ese cliente no existe'; END IF;

  SELECT COALESCE(SUM(e.amount_cop) FILTER (WHERE e.kind = 'charge' AND o.status IS DISTINCT FROM 'cancelled'), 0)
         - COALESCE(SUM(e.amount_cop) FILTER (WHERE e.kind = 'payment'), 0)
  INTO v_balance
  FROM public.nexora_credit_entries e LEFT JOIN public.nexora_orders o ON o.id = e.order_id
  WHERE e.customer_id = customer_id_input AND e.status = 'approved';

  IF amount_input > v_balance THEN RAISE EXCEPTION 'El abono supera el saldo del cliente (% COP)', v_balance; END IF;

  INSERT INTO public.nexora_credit_entries (customer_id, kind, status, amount_cop, method, reference, note, resolved_by, resolved_at)
  VALUES (customer_id_input, 'payment', 'approved', amount_input, method_input, v_ref, NULLIF(btrim(note_input), ''), auth.uid(), now())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.list_nexora_credit_customers_basic() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.list_nexora_credit_accounts() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.save_nexora_credit_customer(uuid, text, text, text, boolean) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.request_nexora_credit_charge(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.resolve_nexora_credit_charge(uuid, boolean) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.cancel_nexora_credit_request(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.list_nexora_credit_pending() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.nexora_credit_statement(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.register_nexora_credit_payment(uuid, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_credit_customers_basic() TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_nexora_credit_accounts() TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_nexora_credit_customer(uuid, text, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_nexora_credit_charge(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_nexora_credit_charge(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_nexora_credit_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_nexora_credit_pending() TO authenticated;
GRANT EXECUTE ON FUNCTION public.nexora_credit_statement(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_nexora_credit_payment(uuid, integer, text, text, text) TO authenticated;
