import { supabase } from '@/lib/supabase';

const FUNCTION_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/create-staff-user`;

export type StaffAction = 'update' | 'deactivate' | 'reactivate' | 'delete';

/** Llama a la función de administración de usuarios; devuelve un mensaje de error en español o null si salió bien. */
export async function manageStaff(action: StaffAction, targetUserId: string, extra: Record<string, string> = {}): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return 'Tu sesión venció. Cierra sesión, vuelve a entrar e inténtalo de nuevo.';
    const response = await fetch(FUNCTION_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, target_user_id: targetUserId, ...extra }),
    });
    if (response.ok) return null;
    const body: unknown = await response.json().catch(() => null);
    const message = typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string' ? body.error : null;
    if (message) return message;
    return 'La función create-staff-user necesita actualizarse en Supabase (Edge Functions → create-staff-user → pegar el código nuevo → Deploy).';
  } catch {
    return 'No pudimos comunicarnos con la función de usuarios. Revisa la conexión.';
  }
}
