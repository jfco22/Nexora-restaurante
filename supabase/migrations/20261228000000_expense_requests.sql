/*
  Solicitudes de gasto del Encargado de turno (rol "operator").

  El encargado de turno NO registra gastos directamente: envía una solicitud. Un propietario o gerente la aprueba
  (entonces se crea el gasto real en nexora_expenses, con el nombre de quien lo pidió) o la rechaza (con motivo opcional).
  Mientras está pendiente o rechazada NO cuenta en reportes ni en "Queda".

  - Tabla nexora_expense_requests (sin acceso directo, solo con funciones).
  - request_nexora_expense: solo encargado de turno.
  - list_nexora_expense_requests: propietario y gerente ven todas; el encargado de turno solo las suyas.
  - approve_nexora_expense_request / reject_nexora_expense_request: solo propietario y gerente.
  Se puede correr varias veces.
*/
CREATE TABLE IF NOT EXISTS public.nexora_expense_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  spent_on date NOT NULL,
  category text NOT NULL CHECK (category IN ('servicios', 'arriendo', 'transporte', 'mantenimiento', 'impuestos', 'publicidad', 'insumos_varios', 'otros')),
  description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 200),
  supplier text CHECK (supplier IS NULL OR char_length(supplier) <= 120),
  amount_cop integer NOT NULL CHECK (amount_cop > 0 AND amount_cop <= 1000000000),
  method text NOT NULL DEFAULT 'efectivo' CHECK (method IN ('efectivo', 'transferencia', 'tarjeta', 'otro')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by uuid NOT NULL DEFAULT auth.uid(),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  reject_reason text,
  expense_id uuid REFERENCES public.nexora_expenses(id)
);
CREATE INDEX IF NOT EXISTS nexora_expense_requests_status_idx ON public.nexora_expense_requests (status, requested_at DESC);
ALTER TABLE public.nexora_expense_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nexora_expense_requests FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.nexora_is_operator()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role = 'operator') $$;
REVOKE EXECUTE ON FUNCTION public.nexora_is_operator() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_is_operator() TO authenticated;

CREATE OR REPLACE FUNCTION public.request_nexora_expense(
  spent_on_input date, category_input text, description_input text, amount_input integer,
  method_input text DEFAULT 'efectivo', supplier_input text DEFAULT NULL
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT public.nexora_is_operator() THEN RAISE EXCEPTION 'Solo el encargado de turno envía solicitudes de gasto (propietario y gerente registran el gasto directo)'; END IF;
  IF spent_on_input IS NULL THEN RAISE EXCEPTION 'Elige la fecha del gasto'; END IF;
  IF spent_on_input > (now() AT TIME ZONE 'America/Bogota')::date THEN RAISE EXCEPTION 'La fecha del gasto no puede ser futura'; END IF;
  IF amount_input IS NULL OR amount_input <= 0 THEN RAISE EXCEPTION 'El valor del gasto debe ser mayor a cero'; END IF;
  IF NULLIF(btrim(description_input), '') IS NULL THEN RAISE EXCEPTION 'Escribe en qué se gastó'; END IF;
  INSERT INTO public.nexora_expense_requests (spent_on, category, description, supplier, amount_cop, method)
  VALUES (spent_on_input, category_input, btrim(description_input), NULLIF(btrim(supplier_input), ''), amount_input, COALESCE(method_input, 'efectivo'))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_nexora_expense_requests()
RETURNS TABLE(id uuid, spent_on date, category text, description text, supplier text, amount_cop integer, method text,
              status text, requested_at timestamptz, requested_by_name text, decided_at timestamptz, decided_by_name text, reject_reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT (public.nexora_is_manager() OR public.nexora_is_operator()) THEN RAISE EXCEPTION 'No tienes permiso para ver las solicitudes de gasto'; END IF;
  RETURN QUERY
  SELECT r.id, r.spent_on, r.category, r.description, r.supplier, r.amount_cop, r.method, r.status, r.requested_at,
         COALESCE(rp.display_name, 'Equipo'), r.decided_at, dp.display_name, r.reject_reason
  FROM public.nexora_expense_requests r
  LEFT JOIN public.nexora_profiles rp ON rp.id = r.requested_by
  LEFT JOIN public.nexora_profiles dp ON dp.id = r.decided_by
  WHERE r.requested_at >= now() - interval '60 days'
    AND (public.nexora_is_manager() OR r.requested_by = auth.uid())
  ORDER BY (r.status = 'pending') DESC, r.requested_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_nexora_expense_request(request_id_input uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE r public.nexora_expense_requests%ROWTYPE; v_expense uuid;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede aprobar gastos'; END IF;
  SELECT * INTO r FROM public.nexora_expense_requests WHERE nexora_expense_requests.id = request_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La solicitud no existe'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'Esta solicitud ya fue resuelta'; END IF;
  INSERT INTO public.nexora_expenses (spent_on, category, description, supplier, amount_cop, method, created_by)
  VALUES (r.spent_on, r.category, r.description, r.supplier, r.amount_cop, r.method, r.requested_by)
  RETURNING id INTO v_expense;
  UPDATE public.nexora_expense_requests SET status = 'approved', decided_by = auth.uid(), decided_at = now(), expense_id = v_expense
  WHERE nexora_expense_requests.id = request_id_input;
  RETURN v_expense;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_nexora_expense_request(request_id_input uuid, reason_input text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede rechazar gastos'; END IF;
  UPDATE public.nexora_expense_requests SET status = 'rejected', decided_by = auth.uid(), decided_at = now(), reject_reason = NULLIF(btrim(reason_input), '')
  WHERE nexora_expense_requests.id = request_id_input AND status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'La solicitud no existe o ya fue resuelta'; END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.request_nexora_expense(date, text, text, integer, text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.list_nexora_expense_requests() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.approve_nexora_expense_request(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.reject_nexora_expense_request(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_nexora_expense(date, text, text, integer, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_nexora_expense_requests() TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_nexora_expense_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_nexora_expense_request(uuid, text) TO authenticated;
