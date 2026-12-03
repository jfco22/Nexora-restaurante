import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';

export type StaffMealItem = { name: string; quantity: number };
export type StaffMeal = {
  meal_id: string; status: 'pending' | 'approved' | 'rejected'; requested_at: string; requested_by_name: string;
  decided_at: string | null; decided_by_name: string | null; note: string | null; reject_reason: string | null;
  order_number: number | null; cost_cop: number | null; items: StaffMealItem[] | null;
};
export type MealProduct = { id: string; name: string; price_cop: number };

const friendly = (error: { code?: string; message?: string }): string =>
  /PGRST202|Could not find the function/i.test(error.message ?? '')
    ? 'Falta aplicar una actualización de la base de datos (archivo 50, comida del equipo).'
    : userFacingError(error);

export async function fetchMealProducts(): Promise<MealProduct[]> {
  const { data } = await supabase.from('nexora_products').select('id, name, price_cop').eq('is_active', true).order('name');
  return (data ?? []) as MealProduct[];
}

export async function fetchStaffMeals(from: string, to: string): Promise<{ meals: StaffMeal[]; error: string | null }> {
  const { data, error } = await supabase.rpc('list_nexora_staff_meals', { range_from: from, range_to: to });
  if (error) return { meals: [], error: friendly(error) };
  return { meals: (data ?? []) as StaffMeal[], error: null };
}

export async function createStaffMeal(items: { product_id: string; quantity: number }[], note: string): Promise<string | null> {
  const { error } = await supabase.rpc('create_nexora_staff_meal', { items_input: items, note_input: note || null });
  return error ? friendly(error) : null;
}

export async function approveStaffMeal(id: string): Promise<string | null> {
  const { error } = await supabase.rpc('approve_nexora_staff_meal', { meal_id_input: id });
  return error ? friendly(error) : null;
}

export async function rejectStaffMeal(id: string, reason: string): Promise<string | null> {
  const { error } = await supabase.rpc('reject_nexora_staff_meal', { meal_id_input: id, reason_input: reason || null });
  return error ? friendly(error) : null;
}
