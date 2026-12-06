/*
  Nuevo rol "operator" (Encargado de turno): hace todo el proceso de caja + mesero + cocina.
  Puede tomar pedidos en salón, llevarlos por cocina hasta terminarlos, cobrar (aprobar pagos, a cuenta, rechazar),
  y abrir y cerrar caja. No ve ventas, reportes, gastos, equipo ni inventario (eso sigue siendo de propietario y gerente).

  - Se agrega a la restricción de roles de nexora_profiles.
  - Las funciones que validan el rol al asignarlo, y las que permiten acciones de caja, rechazar pedidos y cocinar la
    preparación de cocina, lo incluyen (se modifica la lista de roles de cada función sin cambiar el resto de su lógica).
  Se puede correr varias veces.
*/
DO $do$
DECLARE
  c record;
  f record;
  v_def text;
  v_new text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.nexora_profiles'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%role%IN%'
  LOOP
    EXECUTE format('ALTER TABLE public.nexora_profiles DROP CONSTRAINT %I', c.conname);
  END LOOP;
  ALTER TABLE public.nexora_profiles
    ADD CONSTRAINT nexora_profiles_role_check
    CHECK (role IN ('owner', 'manager', 'cashier', 'waiter', 'kitchen', 'inventory', 'marketing', 'auditor', 'operator'));

  FOR f IN
    SELECT p.oid AS fid
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
      AND p.proname NOT IN ('nexora_credit_staff', 'nexora_loyalty_staff')
      AND (p.prosrc ~ 'p\.role IN \([^)]*''cashier''' OR p.prosrc ~ 'role_input NOT IN \(' OR p.prosrc ~ 'p\.role = ''kitchen''')
  LOOP
    v_def := pg_get_functiondef(f.fid);
    v_new := v_def;
    -- listas "p.role IN (... 'cashier' ...)" -> agrega 'operator' si todavía no está
    IF v_new !~ 'p\.role IN \([^)]*''operator''' THEN
    v_new := regexp_replace(v_new, '(p\.role IN \((?:(?!''operator'')[^)])*''cashier'')', '\1, ''operator''', 'g');
    END IF;
    -- validación del rol que se asigna
    IF v_new ~ 'role_input NOT IN \(' AND v_new !~ 'role_input NOT IN \([^)]*''operator''' THEN
      v_new := regexp_replace(v_new, '(role_input NOT IN \([^)]*''auditor'')', '\1, ''operator''', 'g');
    END IF;
    -- cocinar lo que cocina el equipo de cocina
    v_new := replace(v_new, 'p.role = ''kitchen''', 'p.role IN (''kitchen'', ''operator'')');
    IF v_new <> v_def THEN
      EXECUTE v_new;
    END IF;
  END LOOP;

  -- El encargado de turno NO cobra a cuenta de cliente ni usa lealtad: se asegura que no quede en esas dos funciones.
  FOR f IN SELECT p.oid AS fid FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('nexora_credit_staff', 'nexora_loyalty_staff')
  LOOP
    v_def := pg_get_functiondef(f.fid);
    v_new := replace(v_def, ', ''operator''', '');
    IF v_new <> v_def THEN EXECUTE v_new; END IF;
  END LOOP;
END
$do$;
