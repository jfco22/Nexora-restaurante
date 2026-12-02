/*
  # Respaldo diario automático dentro de la base de datos

  - nexora_db_backups: una fila por día con una copia completa (en JSON) de todas las tablas nexora_*.
  - nexora_run_backup(force): genera el respaldo del día (hora de Bogotá). Con force reemplaza el de hoy.
  - Borrado mensual: al generar un respaldo se borran los de hace más de un mes.
    Ejemplo: el 2 de enero se borra el respaldo del 1 de diciembre (el del 2 de diciembre sigue).
  - Programación: pg_cron lo corre todos los días a las 11:55 p. m. (hora de Bogotá).
    Respaldo de seguridad: un trigger en nexora_orders crea el respaldo del día con el primer pedido
    si ese día todavía no hay uno (nunca bloquea un pedido si falla).
  - NO se copian: nexora_meta_connection (claves de Facebook/Instagram), los respaldos mismos
    ni las copias manuales de inventario.
*/
CREATE TABLE IF NOT EXISTS public.nexora_db_backups (
  backup_date date PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  tables_count integer NOT NULL,
  rows_count bigint NOT NULL,
  size_bytes bigint NOT NULL,
  row_counts jsonb NOT NULL,
  payload jsonb NOT NULL
);
ALTER TABLE public.nexora_db_backups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nexora_db_backups FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.nexora_run_backup(force boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_date date := (now() AT TIME ZONE 'America/Bogota')::date;
  v_payload jsonb := '{}'::jsonb;
  v_counts jsonb := '{}'::jsonb;
  v_rows bigint := 0; v_n integer := 0; v_tbl text; v_data jsonb; v_len integer; v_deleted integer;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'No tienes permiso'; END IF;
  IF NOT force AND EXISTS (SELECT 1 FROM public.nexora_db_backups b WHERE b.backup_date = v_date) THEN
    RETURN 'Ya existe el respaldo de ' || v_date;
  END IF;

  FOR v_tbl IN
    SELECT t.table_name FROM information_schema.tables t
    WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND t.table_name LIKE 'nexora\_%'
      AND t.table_name NOT IN ('nexora_db_backups', 'nexora_meta_connection')
      AND t.table_name NOT LIKE 'nexora\_inventory\_backup\_%'
    ORDER BY t.table_name
  LOOP
    EXECUTE format('SELECT COALESCE(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.%I t', v_tbl) INTO v_data;
    v_len := jsonb_array_length(v_data);
    v_payload := v_payload || jsonb_build_object(v_tbl, v_data);
    v_counts := v_counts || jsonb_build_object(v_tbl, v_len);
    v_rows := v_rows + v_len; v_n := v_n + 1;
  END LOOP;

  INSERT INTO public.nexora_db_backups (backup_date, created_at, tables_count, rows_count, size_bytes, row_counts, payload)
  VALUES (v_date, now(), v_n, v_rows, octet_length(v_payload::text), v_counts, v_payload)
  ON CONFLICT (backup_date) DO UPDATE
    SET created_at = EXCLUDED.created_at, tables_count = EXCLUDED.tables_count, rows_count = EXCLUDED.rows_count,
        size_bytes = EXCLUDED.size_bytes, row_counts = EXCLUDED.row_counts, payload = EXCLUDED.payload;

  -- Borrado mensual: se conservan los últimos 31 días (el 2 de enero se borra el 1 de diciembre).
  DELETE FROM public.nexora_db_backups WHERE backup_date < v_date - interval '1 month';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN 'Respaldo ' || v_date || ' listo: ' || v_n || ' tablas, ' || v_rows || ' filas. Respaldos viejos borrados: ' || v_deleted;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_run_backup(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_run_backup(boolean) TO authenticated;

-- Respaldo de seguridad: con el primer pedido del día, si no hay respaldo de hoy.
CREATE OR REPLACE FUNCTION public.nexora_backup_on_first_order()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.nexora_db_backups b WHERE b.backup_date = (now() AT TIME ZONE 'America/Bogota')::date) THEN
      PERFORM public.nexora_run_backup(false);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL; -- el respaldo nunca debe impedir un pedido
  END;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS nexora_backup_on_first_order ON public.nexora_orders;
CREATE TRIGGER nexora_backup_on_first_order AFTER INSERT ON public.nexora_orders
  FOR EACH STATEMENT EXECUTE FUNCTION public.nexora_backup_on_first_order();

-- Programación diaria a las 11:55 p. m. de Bogotá (04:55 UTC). Si pg_cron no está disponible, se ignora sin error.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'nexora_daily_backup';
  PERFORM cron.schedule('nexora_daily_backup', '55 4 * * *', 'select public.nexora_run_backup(true)');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron no disponible (%). El respaldo se hará con el primer pedido de cada día.', SQLERRM;
END $$;

-- Primer respaldo ahora mismo.
SELECT public.nexora_run_backup(true) AS resultado;
SELECT backup_date, created_at AT TIME ZONE 'America/Bogota' AS hora_bogota, tables_count AS tablas, rows_count AS filas, pg_size_pretty(size_bytes) AS tamano
FROM public.nexora_db_backups ORDER BY backup_date DESC;
