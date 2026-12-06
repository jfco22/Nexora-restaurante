import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const ROLES = ["owner", "manager", "cashier", "waiter", "kitchen", "inventory", "marketing", "auditor", "operator"];
const MANAGING_ROLES = ["owner", "manager"];

const json = (body: unknown, status: number): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

type StaffInput = { email: string; password: string; display_name: string; role: string };

const parseInput = (raw: unknown): StaffInput | string => {
  if (!raw || typeof raw !== "object") return "Datos no válidos";
  const body = raw as Record<string, unknown>;
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const displayName = typeof body.display_name === "string" ? body.display_name.trim() : "";
  const role = typeof body.role === "string" ? body.role : "";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Escribe un correo electrónico válido";
  if (password.length < 6 || password.length > 72) return "La contraseña debe tener entre 6 y 72 caracteres";
  if (displayName.length < 1 || displayName.length > 80) return "El nombre debe tener entre 1 y 80 caracteres";
  if (!ROLES.includes(role)) return "Rol no válido";

  return { email, password, display_name: displayName, role };
};

type AdminClient = ReturnType<typeof createClient>;

/** Editar, desactivar, reactivar o eliminar a un miembro del equipo. */
async function manageUser(admin: AdminClient, callerId: string, callerRole: string, action: string, body: Record<string, unknown>): Promise<Response> {
  const targetId = typeof body.target_user_id === "string" ? body.target_user_id : "";
  if (!/^[0-9a-f-]{36}$/i.test(targetId)) return json({ error: "Usuario no válido" }, 400);
  if (!["update", "deactivate", "reactivate", "delete"].includes(action)) return json({ error: "Acción no válida" }, 400);
  if (targetId === callerId && action !== "update") return json({ error: "No puedes desactivar ni eliminar tu propio usuario" }, 400);

  const { data: target } = await admin.from("nexora_profiles").select("role").eq("id", targetId).maybeSingle();
  if (!target) return json({ error: "No se encontró el usuario" }, 404);
  if (target.role === "owner" && callerRole !== "owner") return json({ error: "Solo un propietario puede modificar a otro propietario" }, 403);

  if (action === "update") {
    const displayName = typeof body.display_name === "string" ? body.display_name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (displayName.length < 1 || displayName.length > 80) return json({ error: "El nombre debe tener entre 1 y 80 caracteres" }, 400);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Escribe un correo electrónico válido" }, 400);
    if (password && (password.length < 6 || password.length > 72)) return json({ error: "La contraseña debe tener entre 6 y 72 caracteres" }, 400);
    const changes: Record<string, unknown> = { user_metadata: { display_name: displayName } };
    if (email) { changes.email = email; changes.email_confirm = true; }
    if (password) changes.password = password;
    const { error: authError } = await admin.auth.admin.updateUserById(targetId, changes);
    if (authError) {
      console.error("create-staff-user: update failed", authError);
      const lower = (authError.message ?? "").toLowerCase();
      if (lower.includes("already")) return json({ error: "Ya existe un usuario con ese correo" }, 409);
      if (lower.includes("password")) return json({ error: "La contraseña no cumple las reglas de seguridad" }, 400);
      return json({ error: "No pudimos actualizar el usuario" }, 500);
    }
    const { error: profileError } = await admin.from("nexora_profiles").update({ display_name: displayName, updated_at: new Date().toISOString() }).eq("id", targetId);
    if (profileError) return json({ error: "Se actualizó el acceso, pero no el nombre del perfil" }, 500);
    return json({ ok: true }, 200);
  }

  if (action === "deactivate" || action === "reactivate") {
    const { error } = await admin.auth.admin.updateUserById(targetId, { ban_duration: action === "deactivate" ? "876000h" : "none" });
    if (error) { console.error("create-staff-user: ban failed", error); return json({ error: "No pudimos cambiar el estado del usuario" }, 500); }
    return json({ ok: true }, 200);
  }

  // Eliminar borra en cascada las horas y pagos de trabajo; por eso solo se permite si la persona no tiene historial.
  const checks: Array<[string, string]> = [["nexora_work_sessions", "user_id"], ["nexora_work_payments", "user_id"], ["nexora_cash_shifts", "opened_by"], ["nexora_payments", "recorded_by"]];
  for (const [table, column] of checks) {
    const { count, error: countError } = await admin.from(table).select("*", { count: "exact", head: true }).eq(column, targetId);
    if (countError || (count ?? 0) > 0) {
      return json({ error: "No se puede eliminar: esta persona tiene historial (horas, pagos o ventas). Usa Desactivar: no podrá entrar y el historial se conserva.", code: "has_history" }, 409);
    }
  }
  const { error } = await admin.auth.admin.deleteUser(targetId);
  if (error) {
    console.error("create-staff-user: delete failed", error);
    return json({ error: "No se pudo eliminar: esta persona tiene historial (pedidos, ventas u horas). Usa Desactivar para que no pueda entrar sin perder el historial.", code: "has_history" }, 409);
  }
  return json({ ok: true }, 200);
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    if (req.method !== "POST") {
      return json({ error: "Método no permitido" }, 405);
    }

    const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!token) {
      return json({ error: "Debes iniciar sesión" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userData, error: userError } = await admin.auth.getUser(token);
    if (userError || !userData.user) {
      return json({ error: "Debes iniciar sesión" }, 401);
    }
    const callerId = userData.user.id;

    const { data: caller, error: callerError } = await admin
      .from("nexora_profiles")
      .select("role")
      .eq("id", callerId)
      .maybeSingle();
    if (callerError || !caller || !MANAGING_ROLES.includes(caller.role)) {
      return json({ error: "No tienes permiso para crear usuarios" }, 403);
    }

    const raw: unknown = await req.json().catch(() => null);
    const action = raw && typeof raw === "object" && typeof (raw as Record<string, unknown>).action === "string" ? String((raw as Record<string, unknown>).action) : "create";
    if (action !== "create") {
      return await manageUser(admin, callerId, caller.role, action, raw as Record<string, unknown>);
    }

    const parsed = parseInput(raw);
    if (typeof parsed === "string") {
      return json({ error: parsed }, 400);
    }
    if (parsed.role === "owner" && caller.role !== "owner") {
      return json({ error: "Solo un propietario puede crear otro propietario" }, 403);
    }

    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: parsed.email,
      password: parsed.password,
      email_confirm: true,
      user_metadata: { display_name: parsed.display_name },
    });
    if (createError || !created.user) {
      const authError = createError as (Error & { code?: string; status?: number }) | null;
      const code = authError?.code ?? "";
      const lower = (authError?.message ?? "").toLowerCase();
      // Keep the real reason in the function logs: the user only sees a friendly message.
      console.error("create-staff-user: createUser failed", { code, status: authError?.status, message: authError?.message });

      if (code === "email_exists" || code === "user_already_exists" || lower.includes("already")) {
        return json({ error: "Ya existe un usuario con ese correo", code: "email_exists" }, 409);
      }
      if (code === "weak_password" || lower.includes("password")) {
        return json({ error: "La contraseña no cumple las reglas de seguridad. Usa una más larga, con letras y números", code: "weak_password" }, 400);
      }
      if (code === "email_provider_disabled" || lower.includes("provider")) {
        return json({ error: "El acceso con correo está desactivado en Supabase (Authentication, Providers, Email)", code: "email_provider_disabled" }, 500);
      }
      if (lower.includes("database error")) {
        return json({ error: "Supabase no pudo guardar el perfil del nuevo usuario. Revisa el disparador on_nexora_auth_user_created", code: "database_error" }, 500);
      }
      return json({ error: "No pudimos crear el usuario", code: code || "create_failed" }, 500);
    }

    const newUserId = created.user.id;
    const profileValues = { display_name: parsed.display_name, role: parsed.role, updated_at: new Date().toISOString() };
    const { data: updatedRows, error: profileError } = await admin
      .from("nexora_profiles")
      .update(profileValues)
      .eq("id", newUserId)
      .select("id");

    let profileFailure: unknown = profileError;
    if (!profileFailure && (!updatedRows || updatedRows.length === 0)) {
      // The profile row was not there (the signup trigger did not create it): create it so the role is not lost.
      const { error: insertError } = await admin.from("nexora_profiles").insert({ id: newUserId, ...profileValues });
      profileFailure = insertError;
    }
    if (profileFailure) {
      console.error("create-staff-user: profile setup failed", profileFailure);
      await admin.auth.admin.deleteUser(newUserId);
      return json({ error: "No pudimos configurar el perfil del usuario", code: "profile_failed" }, 500);
    }

    return json({ user_id: newUserId, email: parsed.email, role: parsed.role }, 201);
  } catch (cause) {
    console.error("create-staff-user failed", cause);
    return json({ error: "Error interno al crear el usuario", code: "internal_error" }, 500);
  }
});
