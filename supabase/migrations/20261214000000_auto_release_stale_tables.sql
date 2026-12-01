/*
  # Liberar mesas con más de 12 horas sin movimiento

  release_nexora_stale_tables(horas): libera las mesas "ocupadas" cuya última actividad
  (cuenta creada, producto agregado, envío a cocina, etc.) fue hace más de 12 horas.
  - Cuentas sin enviar a cocina y sin pagos: se cancelan (se olvidaron abiertas).
  - Cuentas ya enviadas a cocina y sin cobrar: NO se cancelan ni se pierden; siguen en
    "Pedidos abiertos" para cobrar o cargar a un cliente. Solo se libera la mesa.
  Se ejecuta sola al abrir Salón y, si la base de datos tiene pg_cron, cada hora.
*/
CREATE OR REPLACE FUNCTION public.release_nexora_stale_tables(hours_input integer DEFAULT 12)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_cutoff timestamptz := now() - make_interval(hours => GREATEST(COALESCE(hours_input, 12), 1));
  v_count integer;
  v_ids uuid[];
BEGIN
  IF auth.uid() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid()) THEN
    RAISE EXCEPTION 'No tienes permiso';
  END IF;

  SELECT COALESCE(array_agg(t.id), ARRAY[]::uuid[]) INTO v_ids
  FROM public.nexora_tables t
  WHERE t.status = 'occupied'
    AND GREATEST(t.updated_at, COALESCE((SELECT max(o.updated_at) FROM public.nexora_orders o WHERE o.table_id = t.id), t.updated_at)) < v_cutoff;

  UPDATE public.nexora_orders o
  SET status = 'cancelled', updated_at = now()
  WHERE o.table_id = ANY(v_ids)
    AND o.status = 'draft'
    AND NOT EXISTS (SELECT 1 FROM public.nexora_payments p WHERE p.order_id = o.id);

  UPDATE public.nexora_tables t
  SET status = 'free', updated_at = now()
  WHERE t.id = ANY(v_ids) AND t.status = 'occupied';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.release_nexora_stale_tables(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_nexora_stale_tables(integer) TO authenticated;

-- Programación cada hora (solo si pg_cron está disponible; si no, se ignora sin error).
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'nexora_release_stale_tables';
  PERFORM cron.schedule('nexora_release_stale_tables', '0 * * * *', 'select public.release_nexora_stale_tables(12)');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron no disponible: las mesas se liberan al abrir Salón (%).', SQLERRM;
END $$;
