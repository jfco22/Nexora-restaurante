-- PROGRAMAR EL ENVÍO NOCTURNO DEL RESPALDO AL PROYECTO EXTERNO. Córrelo en el proyecto PRINCIPAL (El Taita).
-- ANTES de correrlo:
--   1. Debe estar desplegada la función "offsite-backup" con sus 3 secretos.
--   2. Cambia las dos líneas marcadas con  <<< CAMBIAR  (dirección del proyecto y la contraseña que inventaste).
-- Se ejecuta todos los días a las 11:58 p. m. hora de Bogotá (04:58 UTC), 3 minutos después del respaldo interno.

do $$
declare
  v_url    text := 'https://PEGA-AQUI-TU-PROYECTO.supabase.co';   -- <<< CAMBIAR: dirección del proyecto PRINCIPAL (sin / al final)
  v_secret text := 'PEGA-AQUI-LA-CONTRASENA-DEL-RESPALDO';         -- <<< CAMBIAR: la misma de BACKUP_CRON_SECRET
begin
  if v_url like '%PEGA-AQUI%' or v_secret like 'PEGA-AQUI%' then
    raise exception 'Primero cambia las dos líneas marcadas con <<< CAMBIAR (dirección y contraseña). No se programó nada.';
  end if;

  create extension if not exists pg_net;
  create extension if not exists pg_cron;

  grant execute on function public.nexora_run_backup(boolean) to service_role;
  grant select on public.nexora_db_backups to service_role;

  perform cron.unschedule(jobid) from cron.job where jobname = 'nexora_offsite_backup';
  perform cron.schedule(
    'nexora_offsite_backup', '58 4 * * *',
    format($job$select net.http_post(url := %L, headers := jsonb_build_object('Content-Type','application/json','x-backup-secret',%L), body := '{}'::jsonb, timeout_milliseconds := 120000)$job$,
           v_url || '/functions/v1/offsite-backup', v_secret)
  );
  raise notice 'Listo: el respaldo externo se enviará todos los días a las 11:58 p. m.';
end $$;

-- Para ver si ya corrió (al día siguiente): 
-- select status_code, content, created from net._http_response order by created desc limit 5;
