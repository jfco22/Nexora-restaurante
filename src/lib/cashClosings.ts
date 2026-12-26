import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';

export type CashClosing = {
  shift_id: string; status: 'open' | 'closed'; opened_at: string; opened_by_name: string; closed_at: string | null; closed_by_name: string | null;
  opening_cash_cop: number; cash_sales_cop: number; card_sales_cop: number; bre_b_paid_cop: number; bre_b_pending_cop: number;
  expected_cash_cop: number; counted_cash_cop: number | null; difference_cop: number | null; payments_count: number; orders_count: number;
};
export type CashShiftPayment = {
  payment_id: string; paid_at: string; order_id: string; order_number: number; order_type: string; order_total_cop: number;
  discount_cop: number; coupon_code: string | null; method: 'cash' | 'card' | 'bre_b'; status: 'pending' | 'paid'; amount_cop: number; reference: string | null; recorded_by_name: string;
};

export const methodLabels: Record<string, string> = { cash: 'Efectivo', card: 'Tarjeta', bre_b: 'Bre-B' };
const friendly = (error: { message?: string }): string =>
  /PGRST202|Could not find the function/i.test(error.message ?? '') ? 'Falta correr el SQL 196 (cierres de caja) en la base de datos.' : userFacingError(error);

export async function fetchCashClosings(from: string, to: string): Promise<{ closings: CashClosing[]; error: string | null }> {
  const { data, error } = await supabase.rpc('list_nexora_cash_closings', { range_from: from, range_to: to });
  if (error) return { closings: [], error: friendly(error) };
  return { closings: (data ?? []) as CashClosing[], error: null };
}

export async function fetchCashShiftDetail(shiftId: string): Promise<{ payments: CashShiftPayment[]; error: string | null }> {
  const { data, error } = await supabase.rpc('get_nexora_cash_shift_detail', { shift_id_input: shiftId });
  if (error) return { payments: [], error: friendly(error) };
  return { payments: (data ?? []) as CashShiftPayment[], error: null };
}

/** Diferencia de un cierre en palabras: cuadra, sobra o falta. */
export const differenceLabel = (difference: number | null): string => {
  if (difference === null) return 'Sin cerrar';
  if (difference === 0) return 'Cuadra';
  return difference > 0 ? 'Sobra' : 'Falta';
};
