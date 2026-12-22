import type { InventoryItem, InventoryUnit } from '@/lib/inventory';

/**
 * Unidades en las que se puede escribir una compra o un conteo. `factor` = cuántas unidades "base" hay en 1 de esta unidad:
 *  - peso: gramos (1 kg = 1000 g, 1 libra = 500 g, 1 onza = 28,3495 g)
 *  - volumen: mililitros (1 l = 1000 ml, 1 onza líquida = 29,5735 ml, 1 cucharada = 15 ml, 1 cucharadita = 5 ml, 1 taza = 240 ml)
 * Para pasar volumen a gramos se multiplica por la densidad del insumo (g por ml).
 */
export type BuyUnit = { id: string; plural: string; singular: string; factor: number };
type Dimension = 'weight' | 'volume';
type UnitDef = { id: string; plural: string; singular: string; dimension: Dimension; base: number };

export const UNIT_DEFS: UnitDef[] = [
  { id: 'kg', plural: 'Kilos', singular: 'kilo', dimension: 'weight', base: 1000 },
  { id: 'lb', plural: 'Libras', singular: 'libra', dimension: 'weight', base: 500 },
  { id: 'g', plural: 'Gramos', singular: 'gramo', dimension: 'weight', base: 1 },
  { id: 'oz', plural: 'Onzas', singular: 'onza', dimension: 'weight', base: 28.3495 },
  { id: 'l', plural: 'Litros', singular: 'litro', dimension: 'volume', base: 1000 },
  { id: 'ml', plural: 'Mililitros', singular: 'mililitro', dimension: 'volume', base: 1 },
  { id: 'floz', plural: 'Onzas líquidas', singular: 'onza líquida', dimension: 'volume', base: 29.5735 },
  { id: 'tbsp', plural: 'Cucharadas', singular: 'cucharada', dimension: 'volume', base: 15 },
  { id: 'tsp', plural: 'Cucharaditas', singular: 'cucharadita', dimension: 'volume', base: 5 },
  { id: 'cup', plural: 'Tazas', singular: 'taza', dimension: 'volume', base: 240 },
];

const pick = (ids: string[]): UnitDef[] => ids.map((id: string) => UNIT_DEFS.find((unit: UnitDef) => unit.id === id)).filter((unit): unit is UnitDef => unit !== undefined);
const toBuyUnit = (def: UnitDef, factor: number): BuyUnit => ({ id: def.id, plural: def.plural, singular: def.singular, factor });
const round6 = (value: number): number => Math.round(value * 1e6) / 1e6;

/**
 * Unidades que se pueden usar al registrar un movimiento de este insumo, con su factor hacia la unidad del inventario.
 * - Insumo en gramos: kilos, libras, gramos, onzas; y, si el insumo tiene densidad, también litros, ml, onzas líquidas, cucharadas...
 * - Insumo en kilos: igual pero relativo a kilos.
 * - Insumo en ml o litros: litros, ml, onzas líquidas, cucharadas...
 * - Insumo en unidades: ninguna (se cuenta directo).
 */
export function buyUnitsForItem(item: Pick<InventoryItem, 'unit'> & { density_g_per_ml?: number | null }): BuyUnit[] {
  const density = item.density_g_per_ml && item.density_g_per_ml > 0 ? item.density_g_per_ml : null;
  const unit: InventoryUnit = item.unit;
  if (unit === 'unidad') return [];
  const weights = pick(['kg', 'lb', 'g', 'oz']);
  const volumes = pick(['l', 'ml', 'floz', 'tbsp', 'tsp', 'cup']);
  if (unit === 'g' || unit === 'kg') {
    const divisor = unit === 'kg' ? 1000 : 1;
    const list = weights.map((def: UnitDef) => toBuyUnit(def, round6(def.base / divisor)));
    if (density) list.push(...volumes.map((def: UnitDef) => toBuyUnit(def, round6((def.base * density) / divisor))));
    return list;
  }
  // ml o litros: el volumen es directo; el peso solo si hay densidad
  const divisor = unit === 'l' ? 1000 : 1;
  const list = volumes.map((def: UnitDef) => toBuyUnit(def, round6(def.base / divisor)));
  if (density) list.push(...weights.map((def: UnitDef) => toBuyUnit(def, round6(def.base / density / divisor))));
  return list;
}

/** Convierte una cantidad escrita en `fromId` (ej. "floz") a la unidad del inventario del insumo. NaN si la unidad no se puede usar con ese insumo. */
export function toItemUnit(amount: number, fromId: string, item: Pick<InventoryItem, 'unit'> & { density_g_per_ml?: number | null }): number {
  const found = buyUnitsForItem(item).find((unit: BuyUnit) => unit.id === fromId);
  return found ? Math.round(amount * found.factor * 10000) / 10000 : NaN;
}
