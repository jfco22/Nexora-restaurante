/*
  Equipo: la lista indica si el usuario está activo (no desactivado).
  Desactivar / reactivar / editar / eliminar lo hace la función create-staff-user (necesita la clave de servidor).
*/
DROP FUNCTION IF EXISTS public.list_nexora_staff();

CREATE FUNCTION public.list_nexora_staff()
RETURNS TABLE(user_id uuid, display_name text, role text, email text, created_at timestamptz, is_active boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role text;
BEGIN
  SELECT p.role INTO v_caller_role FROM public.nexora_profiles p WHERE p.id = auth.uid();
  IF v_caller_role IS NULL OR v_caller_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'No tienes permiso para ver el equipo';
  END IF;

  RETURN QUERY
  SELECT p.id, p.display_name, p.role, u.email::text, p.created_at,
         (u.banned_until IS NULL OR u.banned_until < now())
  FROM public.nexora_profiles p
  LEFT JOIN auth.users u ON u.id = p.id
  ORDER BY p.created_at;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.list_nexora_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_staff() TO authenticated;
