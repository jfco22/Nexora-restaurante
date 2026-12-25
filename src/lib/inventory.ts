import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';

export type StorageLocation = 'nevera' | 'estanteria' | 'bodega';
export type InventoryUnit = 'g' | 'kg' | 'ml' | 'l' | 'unidad';
export type MovementKind = 'purchase' | 'waste' | 'adjustment';

export type InventoryItem = {
  id: string;
  name: string;
  unit: InventoryUnit;
  storage_location: StorageLocation;
  min_stock: number;
  current_stock: number;
  unit_cost_cop: number;
  is_active: boolean;
  /** Gramos que pesa 1 ml de este insumo (agua 1, leche 1,03...). Sirve para comprar o contar en litros u onzas líquidas. Opcional. */
  density_g_per_ml?: number | null;
  /** Categoría contable (1 a 7) y si carga al costo del producto (SQL 183/184). */
  accounting_category_code?: number | null;
  charges_to_product?: boolean | null;
};

export type InventoryItemInput = {
  name: string;
  unit: InventoryUnit;
  storage_location: StorageLocation;
  min_stock: number;
  density_g_per_ml?: number | null;
  accounting_category_code?: number | null;
  charges_to_product?: boolean | null;
};

export type CatalogProduct = { id: string; name: string; category: string };

export type RecipeLine = { product_id: string; item_id: string; quantity: number };

export type InventorySnapshot = {
  items: InventoryItem[];
  archivedItems: InventoryItem[];
  usedToday: Map<string, number>;
  error: string | null;
};

export const storageLabels: Record<StorageLocation, string> = {
  nevera: 'Nevera',
  estanteria: 'Estantería',
  bodega: 'Bodega',
};

export const unitLabels: Record<InventoryUnit, string> = {
  g: 'gramos',
  kg: 'kilos',
  ml: 'mililitros',
  l: 'litros',
  unidad: 'unidades',
};

export const movementLabels: Record<MovementKind, string> = {
  purchase: 'Compra',
  waste: 'Merma',
  adjustment: 'Ajuste por conteo',
};

export type StockStatus = 'negative' | 'empty' | 'low' | 'ok';

export function stockStatus(item: InventoryItem): StockStatus {
  if (item.current_stock < 0) return 'negative';
  if (item.current_stock === 0) return 'empty';
  if (item.current_stock <= item.min_stock) return 'low';
  return 'ok';
}

export const formatQuantity = (value: number, unit: InventoryUnit): string =>
  `${value.toLocaleString('es-CO', { maximumFractionDigits: 3 })} ${unit}`;

export function suggestedPurchase(item: InventoryItem): number {
  return Math.max(item.min_stock * 2 - item.current_stock, 0);
}

export async function fetchInventory(): Promise<InventorySnapshot> {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const withCategory = await supabase
    .from('nexora_inventory_items')
    .select('id, name, unit, storage_location, min_stock, current_stock, unit_cost_cop, is_active, density_g_per_ml, accounting_category_code, charges_to_product')
    .order('name');
  // Si todavía no se aplicó el 184 (categoría) o el 180 (densidad), se carga igual sin esas columnas.
  const withDensity = withCategory.error
    ? await supabase.from('nexora_inventory_items').select('id, name, unit, storage_location, min_stock, current_stock, unit_cost_cop, is_active, density_g_per_ml').order('name')
    : withCategory;
  const baseItems = withDensity.error
    ? await supabase.from('nexora_inventory_items').select('id, name, unit, storage_location, min_stock, current_stock, unit_cost_cop, is_active').order('name')
    : withDensity;

  const [itemsResult, usageResult] = await Promise.all([
    Promise.resolve(baseItems),
    supabase
      .from('nexora_inventory_movements')
      .select('item_id, quantity')
      .eq('kind', 'consumption')
      .gte('created_at', startOfToday.toISOString()),
  ]);

  if (itemsResult.error || usageResult.error) {
    return { items: [], archivedItems: [], usedToday: new Map(), error: 'No pudimos cargar el inventario.' };
  }

  const usedToday = new Map<string, number>();
  for (const movement of (usageResult.data ?? []) as { item_id: string; quantity: number }[]) {
    usedToday.set(movement.item_id, (usedToday.get(movement.item_id) ?? 0) - movement.quantity);
  }

  const allItems = (itemsResult.data ?? []) as InventoryItem[];
  return {
    items: allItems.filter((item: InventoryItem) => item.is_active),
    archivedItems: allItems.filter((item: InventoryItem) => !item.is_active),
    usedToday,
    error: null,
  };
}

export async function setInventoryItemActive(itemId: string, active: boolean): Promise<string | null> {
  const { error } = await supabase.from('nexora_inventory_items').update({ is_active: active }).eq('id', itemId);
  return error ? userFacingError(error) : null;
}

export async function saveInventoryItem(itemId: string | null, input: InventoryItemInput): Promise<string | null> {
  const payload = {
    name: input.name.trim(),
    unit: input.unit,
    storage_location: input.storage_location,
    min_stock: input.min_stock,
    ...(input.density_g_per_ml !== undefined ? { density_g_per_ml: input.density_g_per_ml } : {}),
    ...(input.accounting_category_code !== undefined ? { accounting_category_code: input.accounting_category_code, charges_to_product: input.charges_to_product ?? null } : {}),
  };
  const { error } = itemId
    ? await supabase.from('nexora_inventory_items').update(payload).eq('id', itemId)
    : await supabase.from('nexora_inventory_items').insert(payload);
  if (!error) return null;
  return error.code === '23505' ? 'Ya existe un insumo con ese nombre.' : userFacingError(error);
}

/** Crea el insumo y, a la vez, el producto de la carta que lo vende directo (descuenta `quantityPerSale` por venta). */
export async function createInventoryItemOnMenu(input: InventoryItemInput, menu: { category: string; price: number; quantityPerSale: number }): Promise<string | null> {
  const { error } = await supabase.rpc('create_nexora_inventory_item_on_menu', {
    name_input: input.name.trim(), unit_input: input.unit, location_input: input.storage_location, min_stock_input: input.min_stock,
    menu_category_input: menu.category, menu_price_input: Math.round(menu.price), menu_quantity_input: menu.quantityPerSale,
  });
  if (!error) return null;
  return /PGRST202|Could not find the function/i.test(error.message) ? 'Falta aplicar una actualización de la base de datos (archivo 73, insumo en la carta).'
    : /Ya existe|Escribe|Escoge|Solo propietario|no es válido/i.test(error.message) ? error.message : userFacingError(error);
}

export async function registerInventoryMovement(
  itemId: string,
  kind: MovementKind,
  quantity: number,
  unitCost: number | null,
  note: string | null,
  movementDate: string | null = null,
): Promise<string | null> {
  // La fecha solo se envía si es distinta de hoy: así la pantalla sigue funcionando aunque falte aplicar la actualización de la base de datos (archivo 163).
  const { error } = await supabase.rpc('register_nexora_inventory_movement', {
    item_id_input: itemId,
    kind_input: kind,
    quantity_input: quantity,
    unit_cost_input: unitCost,
    note_input: note,
    ...(movementDate ? { movement_date_input: movementDate } : {}),
  });
  if (error && movementDate && /PGRST202|Could not find the function/i.test(error.message)) {
    return 'Falta aplicar una actualización de la base de datos (archivo 163, fecha de la compra).';
  }
  return error ? userFacingError(error) : null;
}

export async function fetchCatalogForRecipes(): Promise<{
  products: CatalogProduct[];
  recipeLines: RecipeLine[];
  error: string | null;
}> {
  const [productsResult, categoriesResult, linesResult] = await Promise.all([
    supabase.from('nexora_products').select('id, name, category_id').eq('is_active', true).order('name'),
    supabase.from('nexora_categories').select('id, name'),
    supabase.from('nexora_product_recipes').select('product_id, item_id, quantity').eq('is_active', true),
  ]);

  if (productsResult.error || categoriesResult.error || linesResult.error) {
    return { products: [], recipeLines: [], error: 'No pudimos cargar la carta y las recetas.' };
  }

  const categoryNames = new Map<string, string>(
    (categoriesResult.data ?? []).map((category: { id: string; name: string }) => [category.id, category.name]),
  );
  const products: CatalogProduct[] = (productsResult.data ?? []).map((product: { id: string; name: string; category_id: string }) => ({
    id: product.id,
    name: product.name,
    category: categoryNames.get(product.category_id) ?? 'Carta',
  }));

  return { products, recipeLines: (linesResult.data ?? []) as RecipeLine[], error: null };
}

export async function saveRecipeLine(productId: string, itemId: string, quantity: number): Promise<string | null> {
  const { error } = await supabase
    .from('nexora_product_recipes')
    .upsert({ product_id: productId, item_id: itemId, quantity, is_active: true }, { onConflict: 'product_id,item_id' });
  return error ? userFacingError(error) : null;
}

export async function deactivateRecipeLine(productId: string, itemId: string): Promise<string | null> {
  const { error } = await supabase
    .from('nexora_product_recipes')
    .update({ is_active: false })
    .eq('product_id', productId)
    .eq('item_id', itemId);
  return error ? userFacingError(error) : null;
}

/**
 * Cuántas recetas, opciones de producto y cocinas usan este insumo (o null si no se pudo saber).
 * Si es 0, el insumo no se descuenta al vender: hay que crear una receta.
 */
export async function fetchItemRecipeUsage(itemId: string): Promise<number | null> {
  const [products, options, kitchen] = await Promise.all([
    supabase.from('nexora_product_recipes').select('item_id', { count: 'exact', head: true }).eq('item_id', itemId).eq('is_active', true),
    supabase.from('nexora_option_choice_lines').select('item_id', { count: 'exact', head: true }).eq('item_id', itemId),
    supabase.from('nexora_preparation_lines').select('item_id', { count: 'exact', head: true }).eq('item_id', itemId),
  ]);
  if (products.error || options.error || kitchen.error) return null;
  return (products.count ?? 0) + (options.count ?? 0) + (kitchen.count ?? 0);
}
