import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';

export type ComboProduct = { product_id: string; name: string; category: string; price_cop: number; has_recipe: boolean };
export type ComboComponent = { product_id: string; name: string; price_cop: number; quantity: number };
export type Combo = {
  combo_id: string;
  name: string;
  description: string;
  price_cop: number;
  is_active: boolean;
  loose_total_cop: number;
  components: ComboComponent[];
};
export type ComboLineDraft = { product_id: string; quantity: number };

export async function fetchCombos(): Promise<{ combos: Combo[]; products: ComboProduct[]; error: string | null }> {
  const [combosResult, productsResult] = await Promise.all([
    supabase.rpc('list_nexora_combos'),
    supabase.rpc('list_nexora_combo_products'),
  ]);
  const failure = combosResult.error ?? productsResult.error;
  if (failure) return { combos: [], products: [], error: userFacingError(failure) };
  return {
    combos: (combosResult.data ?? []) as Combo[],
    products: (productsResult.data ?? []) as ComboProduct[],
    error: null,
  };
}

/** Suma de los productos sueltos, con los precios que hay hoy en la carta. */
export const looseTotal = (lines: ComboLineDraft[], products: ComboProduct[]): number =>
  lines.reduce((total: number, line: ComboLineDraft) => total + (products.find((p: ComboProduct) => p.product_id === line.product_id)?.price_cop ?? 0) * line.quantity, 0);

export async function saveCombo(input: {
  comboId: string | null;
  name: string;
  description: string;
  price: number;
  active: boolean;
  lines: ComboLineDraft[];
}): Promise<string | null> {
  const { error } = await supabase.rpc('save_nexora_combo', {
    combo_id_input: input.comboId,
    name_input: input.name,
    description_input: input.description,
    price_input: input.price,
    active_input: input.active,
    components_input: input.lines,
  });
  return error ? userFacingError(error) : null;
}
