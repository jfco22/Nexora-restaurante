/*
  # Cargar pedidos a la "cuenta de propietario" también desde el rol Encargado de turno
  El rol Encargado de turno (operator) había quedado sin poder cargar pedidos a clientes con cuenta. Ahora puede, pero SOLO a las
  cuentas que el propietario/gerente marque como "cuenta de propietario" (en Cuentas por cobrar).
  - nexora_credit_customers.is_owner_account: marca la cuenta.
  - nexora_credit_staff() vuelve a incluir al encargado de turno.
  - list_nexora_credit_customers_basic: al encargado de turno solo le devuelve las cuentas de propietario (no ve los demás clientes).
  - Un seguro en la base de datos: si el encargado de turno intenta cargar a otro cliente, se rechaza (y no se envía ni cobra nada).
  - Los cargos del encargado de turno siguen quedando "por autorizar" (los autoriza propietario o gerente), igual que el cajero.
  - set_nexora_credit_owner_account(cliente, si/no): solo propietario o gerente.
  - list_nexora_credit_accounts devuelve también is_owner_account.
  Se puede correr varias veces. No toca ventas, pagos ni gastos.
*/
ALTER TABLE public.nexora_credit_customers ADD COLUMN IF NOT EXISTS is_owner_account boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.nexora_credit_staff()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role IN ('owner', 'manager', 'cashier', 'waiter', 'operator'));
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_credit_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_credit_staff() TO authenticated;

CREATE OR REPLACE FUNCTION public.list_nexora_credit_customers_basic()
RETURNS TABLE(customer_id uuid, name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_operator boolean;
BEGIN
  IF NOT public.nexora_credit_staff() THEN RAISE EXCEPTION 'No tienes permiso para ver los clientes con cuenta'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role = 'operator') INTO v_operator;
  RETURN QUERY SELECT c.id, c.name FROM public.nexora_credit_customers c
    WHERE c.is_active AND (NOT v_operator OR c.is_owner_account) ORDER BY c.name;
END;
$$;

CREATE OR REPLACE FUNCTION public.nexora_credit_entry_operator_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.kind = 'charge' AND EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role = 'operator')
     AND NOT EXISTS (SELECT 1 FROM public.nexora_credit_customers c WHERE c.id = NEW.customer_id AND c.is_owner_account AND c.is_active) THEN
    RAISE EXCEPTION 'El encargado de turno solo puede cargar a una cuenta de propietario';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS nexora_credit_entry_operator_guard ON public.nexora_credit_entries;
CREATE TRIGGER nexora_credit_entry_operator_guard BEFORE INSERT ON public.nexora_credit_entries
  FOR EACH ROW EXECUTE FUNCTION public.nexora_credit_entry_operator_guard();

CREATE OR REPLACE FUNCTION public.set_nexora_credit_owner_account(customer_id_input uuid, is_owner_input boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede marcar cuentas de propietario'; END IF;
  UPDATE public.nexora_credit_customers SET is_owner_account = COALESCE(is_owner_input, false) WHERE id = customer_id_input;
  IF NOT FOUND THEN RAISE EXCEPTION 'El cliente no existe'; END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.set_nexora_credit_owner_account(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_nexora_credit_owner_account(uuid, boolean) TO authenticated;

DROP FUNCTION IF EXISTS public.list_nexora_credit_accounts();
CREATE OR REPLACE FUNCTION public.list_nexora_credit_accounts()
RETURNS TABLE(customer_id uuid, name text, phone text, note text, is_active boolean,
              charged_cop bigint, paid_cop bigint, balance_cop bigint, last_activity timestamptz, is_owner_account boolean)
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
         MAX(e.created_at) FILTER (WHERE e.status = 'approved'),
         c.is_owner_account
  FROM public.nexora_credit_customers c
  LEFT JOIN public.nexora_credit_entries e ON e.customer_id = c.id
  LEFT JOIN public.nexora_orders o ON o.id = e.order_id
  GROUP BY c.id
  ORDER BY c.is_active DESC, 8 DESC, c.name;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.list_nexora_credit_accounts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_credit_accounts() TO authenticated;
