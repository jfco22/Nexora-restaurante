import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';

export type AccountingCategory = { code: number; name: string; charges_to_product: boolean };

/** Las 7 categorías contables (tabla del SQL 183). Si todavía no existe, devuelve una lista vacía. */
export async function fetchAccountingCategories(): Promise<AccountingCategory[]> {
  const { data, error } = await supabase.from('nexora_accounting_categories').select('code, name, charges_to_product').order('sort_order');
  return error ? [] : ((data ?? []) as AccountingCategory[]);
}

/** Cambia la categoría contable de un insumo (y si carga o no al costo del producto). */
export async function setItemCategory(itemId: string, code: number | null, charges: boolean | null): Promise<string | null> {
  const { error } = await supabase.from('nexora_inventory_items').update({ accounting_category_code: code, charges_to_product: charges }).eq('id', itemId);
  return error ? userFacingError(error) : null;
}

export async function setItemCategoryByName(name: string, code: number | null, charges: boolean | null): Promise<string | null> {
  const { error } = await supabase.from('nexora_inventory_items').update({ accounting_category_code: code, charges_to_product: charges }).eq('name', name.trim());
  return error ? userFacingError(error) : null;
}
