import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';

export type AdjustmentByItem = { name: string; unit: string; adjustments: number; short_qty: number; over_qty: number; net_qty: number; short_cop: number; over_cop: number; net_cop: number };
export type AdjustmentByDay = { day: string; adjustments: number; short_cop: number; over_cop: number; net_cop: number };
export type AdjustmentByPerson = { name: string; adjustments: number; short_cop: number; over_cop: number; net_cop: number };
export type AdjustmentDetail = { created_at: string; name: string; unit: string; quantity: number; value_cop: number; note: string | null; by_name: string };
export type CountAdjustmentsReport = {
  short_cop: number; over_cop: number; net_cop: number; short_count: number; over_count: number; waste_cop: number; items_without_cost: number;
  by_item: AdjustmentByItem[]; by_day: AdjustmentByDay[]; by_person: AdjustmentByPerson[]; detail: AdjustmentDetail[];
};

/** Ajustes por conteo del inventario y lo que valen en plata (SQL 199). */
export async function fetchCountAdjustments(from: string, to: string): Promise<{ report: CountAdjustmentsReport | null; error: string | null }> {
  const { data, error } = await supabase.rpc('nexora_count_adjustments_report', { range_from: from, range_to: to });
  if (error) {
    return { report: null, error: /PGRST202|Could not find the function/i.test(error.message ?? '') ? 'Falta correr el SQL 199 (ajustes por conteo) en la base de datos.' : userFacingError(error) };
  }
  return { report: (data ?? null) as CountAdjustmentsReport | null, error: null };
}
