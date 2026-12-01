/*
  # Nombre de la sede editable

  El nombre de la sede (antes fijo como "Laureles") se guarda en nexora_settings
  (clave 'location_name'). Todos los usuarios con sesión lo leen; solo propietario
  y gerente lo cambian desde el menú lateral.
*/
CREATE TABLE IF NOT EXISTS public.nexora_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.nexora_settings ENABLE ROW LEVEL SECURITY;

INSERT INTO public.nexora_settings (key, value) VALUES ('location_name', 'El Taita - Iza')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_nexora_location_name()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT COALESCE((SELECT s.value FROM public.nexora_settings s WHERE s.key = 'location_name'), 'El Taita'); $$;

CREATE OR REPLACE FUNCTION public.set_nexora_location_name(name_input text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_name text := btrim(COALESCE(name_input, ''));
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o un gerente puede cambiar la sede'; END IF;
  IF char_length(v_name) < 2 OR char_length(v_name) > 40 THEN RAISE EXCEPTION 'El nombre de la sede debe tener entre 2 y 40 letras'; END IF;
  INSERT INTO public.nexora_settings (key, value) VALUES ('location_name', v_name)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  RETURN v_name;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_nexora_location_name() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_nexora_location_name() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.set_nexora_location_name(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_nexora_location_name(text) TO authenticated;
