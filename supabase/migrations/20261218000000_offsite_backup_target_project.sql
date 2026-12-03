-- PROYECTO DE RESPALDO (el segundo proyecto de Supabase). Córrelo SOLO en ese proyecto nuevo, no en el de El Taita.
-- Crea la tabla donde llegan las copias diarias. Nadie desde la app puede leerla: solo la función de respaldo (clave service_role).
create table if not exists public.nexora_offsite_backups (
  backup_date date primary key,
  source_created_at timestamptz,
  saved_at timestamptz not null default now(),
  tables_count integer not null,
  rows_count bigint not null,
  size_bytes bigint not null,
  payload jsonb not null
);
alter table public.nexora_offsite_backups enable row level security;
revoke all on public.nexora_offsite_backups from anon, authenticated;
grant usage on schema public to service_role;
grant all on public.nexora_offsite_backups to service_role;

-- Para ver lo que ha llegado:
select backup_date, saved_at, tables_count as tablas, rows_count as filas, pg_size_pretty(size_bytes) as tamano from public.nexora_offsite_backups order by backup_date desc;
