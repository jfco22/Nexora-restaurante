import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';

export type ProductCost = {
  product_id: string; name: string; category: string; is_combo: boolean; price_cop: number;
  cost_cop: number; margin_cop: number; cost_pct: number | null; lines: number; missing: string | null; has_options: boolean;
};

/** Costo de insumos por producto. Solo propietario (la base lo exige). */
export async function fetchProductCosts(): Promise<{ data: ProductCost[]; error: string | null }> {
  const { data, error } = await supabase.rpc('get_nexora_product_costs');
  if (error) return { data: [], error: userFacingError(error) };
  const rows = ((data ?? []) as ProductCost[]).map((row: ProductCost) => ({ ...row, cost_cop: Number(row.cost_cop), margin_cop: Number(row.margin_cop), cost_pct: row.cost_pct === null ? null : Number(row.cost_pct) }));
  return { data: rows, error: null };
}
