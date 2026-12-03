import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';

export type FormOption = { kind: 'categoria' | 'insumo'; id: string; name: string; unit: string | null };

export async function fetchProductFormOptions(): Promise<{ options: FormOption[]; error: string | null }> {
  const { data, error } = await supabase.rpc('list_nexora_product_form_options');
  if (error) return { options: [], error: userFacingError(error) };
  return { options: (data ?? []) as FormOption[], error: null };
}

export async function saveProduct(input: { name: string; category: string; price: number; description: string; itemId: string | null; quantity: number | null }): Promise<string | null> {
  const { error } = await supabase.rpc('save_nexora_product', {
    name_input: input.name,
    category_input: input.category,
    price_input: input.price,
    description_input: input.description,
    item_input: input.itemId,
    quantity_input: input.itemId ? input.quantity : null,
  });
  return error ? userFacingError(error) : null;
}
