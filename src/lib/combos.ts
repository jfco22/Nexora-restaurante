import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';

export type ComboProduct = { product_id: string; name: string; category: string; price_cop: number; has_recipe: boolean };
export type ComboComponent = { product_id: string; name: string; price_cop: number; quantity: number };
export type ComboExtra = { item_id: string; name: string; unit: string; quantity: number };
export type ComboExtraDraft = { item_id: string; quantity: string };
export type Combo = {
  combo_id: string;
  name: string;
  description: string;
  price_cop: number;
  is_active: boolean;
  loose_total_cop: number;
  components: ComboComponent[];
  /** Insumos propios del combo (bolsa, caja...), además de los de cada producto. Viene del SQL 201. */
  extra_items?: ComboExtra[];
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
}): Promise<{ error: string | null; id: string | null }> {
  const { data, error } = await supabase.rpc('save_nexora_combo', {
    combo_id_input: input.comboId,
    name_input: input.name,
    description_input: input.description,
    price_input: input.price,
    active_input: input.active,
    components_input: input.lines,
  });
  return { error: error ? userFacingError(error) : null, id: typeof data === 'string' ? data : input.comboId };
}

const needs201 = (error: { message?: string }): string | null =>
  /PGRST202|Could not find the function/i.test(error.message ?? '') ? 'Falta correr el SQL 201 (combos con insumos y eliminar) en la base de datos.' : null;

/** Reemplaza los insumos propios del combo. */
export async function saveComboExtras(comboId: string, extras: ComboExtraDraft[]): Promise<string | null> {
  const { error } = await supabase.rpc('save_nexora_combo_extras', {
    combo_id_input: comboId,
    items_input: extras.map((extra: ComboExtraDraft) => ({ item_id: extra.item_id, quantity: Number(extra.quantity.replace(',', '.')) })),
  });
  return error ? (needs201(error) ?? userFacingError(error)) : null;
}

/** Elimina un combo que nunca se vendió. */
export async function deleteCombo(comboId: string): Promise<string | null> {
  const { error } = await supabase.rpc('delete_nexora_combo', { combo_id_input: comboId });
  return error ? (needs201(error) ?? userFacingError(error)) : null;
}
