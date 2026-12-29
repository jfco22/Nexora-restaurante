import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';
import type { ExpenseCategory, ExpenseMethod } from '@/lib/finance';

export type ExpenseRequest = {
  id: string; spent_on: string; category: ExpenseCategory; description: string; supplier: string | null; amount_cop: number;
  method: ExpenseMethod; status: 'pending' | 'approved' | 'rejected'; requested_at: string; requested_by_name: string;
  decided_at: string | null; decided_by_name: string | null; reject_reason: string | null;
  item_name?: string | null; item_quantity?: number | null; item_unit?: string | null;
  /** Insumo y cantidad que sugirió quien pidió el gasto (SQL 200). */
  suggested_item_id?: string | null; suggested_item_name?: string | null; suggested_quantity?: number | null; suggested_unit?: string | null;
};

const friendly = (error: { code?: string; message?: string }): string =>
  /PGRST202|Could not find the function/i.test(error.message ?? '')
    ? 'Falta aplicar una actualización de la base de datos (archivo 70, solicitudes de gasto; para sugerir insumo, el 200).'
    : userFacingError(error);

export async function fetchExpenseRequests(): Promise<{ requests: ExpenseRequest[]; error: string | null }> {
  const { data, error } = await supabase.rpc('list_nexora_expense_requests');
  if (error) return { requests: [], error: friendly(error) };
  return { requests: (data ?? []) as ExpenseRequest[], error: null };
}

export async function requestExpense(input: { spentOn: string; category: ExpenseCategory; description: string; amount: number; method: ExpenseMethod; supplier: string; itemId?: string; quantity?: number }): Promise<string | null> {
  const { error } = await supabase.rpc('request_nexora_expense', {
    spent_on_input: input.spentOn, category_input: input.category, description_input: input.description,
    amount_input: input.amount, method_input: input.method, supplier_input: input.supplier || null,
    ...(input.itemId ? { item_id_input: input.itemId, quantity_input: input.quantity ?? null } : {}),
  });
  return error ? friendly(error) : null;
}

/** Sin insumo: gasto normal. Con insumo y cantidad: entra al inventario como compra. */
export async function approveExpenseRequest(id: string, inventory?: { itemId: string; quantity: number }): Promise<string | null> {
  const { error } = await supabase.rpc('approve_nexora_expense_request', inventory
    ? { request_id_input: id, item_id_input: inventory.itemId, quantity_input: inventory.quantity }
    : { request_id_input: id });
  return error ? friendly(error) : null;
}

export async function rejectExpenseRequest(id: string, reason: string): Promise<string | null> {
  const { error } = await supabase.rpc('reject_nexora_expense_request', { request_id_input: id, reason_input: reason || null });
  return error ? friendly(error) : null;
}
