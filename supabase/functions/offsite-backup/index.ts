// Copia el respaldo diario de la base principal a OTRO proyecto de Supabase (copia fuera del proyecto).
// Se llama cada noche desde la base principal (pg_cron + pg_net) con la cabecera x-backup-secret.
// Variables (Edge Functions → Secrets):
//   BACKUP_CRON_SECRET        contraseña que tú inventas; debe ser igual a la del archivo 49
//   BACKUP_TARGET_URL         dirección del proyecto de respaldo (https://XXXX.supabase.co)
//   BACKUP_TARGET_SERVICE_KEY clave "service_role" del proyecto de respaldo
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY ya las pone Supabase solas.
import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status: number): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Limpia espacios, saltos de línea y comillas que se cuelan al pegar un secreto.
const clean = (value: string): string => value.trim().replace(/^["']+|["']+$/g, "").trim();

// Describe la clave sin revelarla (para diagnosticar errores de "Invalid API key").
const describeKey = (key: string): string => {
  const kind = key.startsWith("eyJ") ? "JWT (clave antigua)" : key.startsWith("sb_secret_") ? "sb_secret (clave nueva, correcta)" : key.startsWith("sb_publishable_") ? "sb_publishable (INCORRECTA: es la pública)" : "formato desconocido";
  return `${kind}, ${key.length} caracteres`;
};

const sameSecret = (a: string, b: string): boolean => {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

Deno.serve(async (req: Request): Promise<Response> => {
  try {
    if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

    const cronSecret = clean(Deno.env.get("BACKUP_CRON_SECRET") ?? "");
    if (!sameSecret(clean(req.headers.get("x-backup-secret") ?? ""), cronSecret)) return json({ error: "No autorizado" }, 401);

    const targetUrl = clean(Deno.env.get("BACKUP_TARGET_URL") ?? "").replace(/\/+$/, "");
    const targetKey = clean(Deno.env.get("BACKUP_TARGET_SERVICE_KEY") ?? "");
    if (!targetUrl || !targetKey) return json({ error: "Faltan BACKUP_TARGET_URL o BACKUP_TARGET_SERVICE_KEY" }, 500);

    const source = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
      auth: { persistSession: false },
    });
    const target = createClient(targetUrl, targetKey, { auth: { persistSession: false } });

    // 1. Respaldo fresco en la base principal (reemplaza el de hoy).
    const run = await source.rpc("nexora_run_backup", { force: true });
    if (run.error) return json({ error: `No se pudo generar el respaldo: ${run.error.message}` }, 500);

    // 2. Leer el respaldo más reciente.
    const latest = await source
      .from("nexora_db_backups")
      .select("backup_date, created_at, tables_count, rows_count, size_bytes, payload")
      .order("backup_date", { ascending: false })
      .limit(1)
      .single();
    if (latest.error || !latest.data) return json({ error: `No se pudo leer el respaldo: ${latest.error?.message ?? "vacío"}` }, 500);
    const b = latest.data as {
      backup_date: string; created_at: string; tables_count: number; rows_count: number; size_bytes: number; payload: unknown;
    };

    // 3. Guardarlo en el proyecto de respaldo.
    const saved = await target.from("nexora_offsite_backups").upsert({
      backup_date: b.backup_date,
      source_created_at: b.created_at,
      tables_count: b.tables_count,
      rows_count: b.rows_count,
      size_bytes: b.size_bytes,
      payload: b.payload,
      saved_at: new Date().toISOString(),
    }, { onConflict: "backup_date" });
    if (saved.error) return json({
      error: `No se pudo guardar en el proyecto de respaldo: ${saved.error.message}`,
      diagnostico: { proyecto_de_respaldo: targetUrl.replace(/^https?:\/\//, ""), clave: describeKey(targetKey) },
    }, 500);

    // 4. Borrado mensual en el proyecto de respaldo (se conservan 31 días).
    const cutoff = new Date(`${b.backup_date}T12:00:00Z`);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - 1);
    const cutoffDate = cutoff.toISOString().slice(0, 10);
    const cleaned = await target.from("nexora_offsite_backups").delete().lt("backup_date", cutoffDate);
    if (cleaned.error) return json({ error: `Respaldo guardado, pero no se pudo borrar los viejos: ${cleaned.error.message}` }, 500);

    return json({ ok: true, backup_date: b.backup_date, tables: b.tables_count, rows: b.rows_count, bytes: b.size_bytes }, 200);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Error inesperado" }, 500);
  }
});
