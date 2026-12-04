/*
  Mesero: solo lectura en Caja y en Cocina (también bloqueado en la base de datos).

  - approve_nexora_order_payment, approve_nexora_order_on_credit, open/close_nexora_cash_shift:
    el mesero ya no puede ejecutarlas (solo propietario, gerente y cajero).
  - advance_nexora_order_status: el mesero solo puede enviar una cuenta a cocina (borrador -> enviado);
    no puede aceptar, marcar lista ni entregar pedidos.
  Se agrega la validación al inicio de cada función sin cambiar el resto de su lógica. Se puede correr varias veces.
*/

CREATE OR REPLACE FUNCTION public.nexora_is_cashier_staff()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role IN ('owner', 'manager', 'cashier'));
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_is_cashier_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_is_cashier_staff() TO authenticated;

DO $do$
DECLARE
  v_sig text;
  v_def text;
  v_guard text;
  v_pos int;
  v_marker constant text := '-- guard:solo-lectura-mesero';
BEGIN
  FOREACH v_sig IN ARRAY ARRAY[
    'public.approve_nexora_order_payment(uuid,text,text)',
    'public.approve_nexora_order_on_credit(uuid,uuid,text)',
    'public.open_nexora_cash_shift(integer)',
    'public.close_nexora_cash_shift(integer)',
    'public.advance_nexora_order_status(uuid)'
  ] LOOP
    v_def := pg_get_functiondef(v_sig::regprocedure);
    CONTINUE WHEN position(v_marker IN v_def) > 0;
    IF v_sig LIKE '%advance_nexora_order_status%' THEN
      v_guard := E'\n  ' || v_marker || E'\n  IF EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role = ''waiter'')'
        || E'\n     AND COALESCE((SELECT o.status FROM public.nexora_orders o WHERE o.id = order_id_input), '''') <> ''draft'' THEN'
        || E'\n    RAISE EXCEPTION ''El mesero solo puede enviar cuentas a cocina; avanzar el pedido lo hace cocina o caja'';'
        || E'\n  END IF;\n';
    ELSE
      v_guard := E'\n  ' || v_marker || E'\n  IF NOT public.nexora_is_cashier_staff() THEN RAISE EXCEPTION ''Solo caja o administración puede hacer esto''; END IF;\n';
    END IF;
    v_pos := COALESCE(NULLIF(regexp_instr(v_def, E'\\nBEGIN\\s'), 0), 0);
    IF v_pos = 0 THEN RAISE EXCEPTION 'No se pudo proteger %', v_sig; END IF;
    v_def := substr(v_def, 1, v_pos + 5) || v_guard || substr(v_def, v_pos + 6);
    EXECUTE v_def;
  END LOOP;
END
$do$;
