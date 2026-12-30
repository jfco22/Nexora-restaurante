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

export type PricingRules = { opexPct: number; profitPct: number; taxPct: number; roundTo100: boolean };
export const defaultPricingRules: PricingRules = { opexPct: 50, profitPct: 20, taxPct: 8, roundTo100: false };

export type SuggestedPrice = { base: number; tax: number; final: number };

/** Porcentaje de la venta que queda para insumos = 100 − gastos − ganancia (null si no es posible). */
export const ingredientShare = (rules: PricingRules): number | null => {
  const share = 100 - rules.opexPct - rules.profitPct;
  return share > 0 ? share : null;
};

/**
 * Precio sugerido: base = costo de insumos ÷ (parte de la venta para insumos); impoconsumo = base × %; final = base + impoconsumo.
 * Ejemplo: costo 4.800, gastos 50 %, ganancia 20 % → base 16.000, impoconsumo 8 % = 1.280, final 17.280.
 */
export function suggestPrice(cost: number, rules: PricingRules): SuggestedPrice | null {
  const share = ingredientShare(rules);
  if (share === null || !(cost > 0)) return null;
  const base = cost / (share / 100);
  const tax = base * (rules.taxPct / 100);
  const final = base + tax;
  const rounded = rules.roundTo100 ? Math.ceil(final / 100) * 100 : Math.round(final);
  return { base: Math.round(base), tax: Math.round(tax), final: rounded };
}

/** Cómo se reparte hoy el precio de venta (sin el impoconsumo): insumos, gastos (según tu porcentaje) y lo que queda de ganancia. */
export function currentBreakdown(price: number, cost: number, rules: PricingRules): { ingredientsPct: number; opexPct: number; profitPct: number } | null {
  const base = price / (1 + rules.taxPct / 100);
  if (!(base > 0)) return null;
  const ingredientsPct = (cost / base) * 100;
  return { ingredientsPct, opexPct: rules.opexPct, profitPct: 100 - ingredientsPct - rules.opexPct };
}
