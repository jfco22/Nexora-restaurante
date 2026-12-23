import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { NumberInput } from '@/components/NumberInput';
import { formatCurrency } from '@/lib/format';
import { formatQuantity, type InventoryUnit } from '@/lib/inventory';
import '@/components/inventory/purchase-history.css';

type PurchaseRow = {
  id: string;
  quantity: number;
  unit_cost_cop: number | null;
  note: string | null;
  created_at: string;
  registered_at?: string | null;
  nexora_inventory_items: ItemRef | ItemRef[] | null;
};
type ItemRef = { name: string; unit: InventoryUnit; accounting_category_code?: number | null; charges_to_product?: boolean | null };
type SortKey = 'day' | 'itemName' | 'quantity' | 'unitCost' | 'total' | 'category';

type Purchase = { id: string; itemName: string; unit: InventoryUnit; quantity: number; unitCost: number; total: number; note: string; day: string; createdAt: string; imported: boolean; categoryCode: number | null; charges: boolean | null; registeredAt: string | null };

const bogotaDay = (iso: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const dayLabel = (day: string): string => { const [y, m, d] = day.split('-'); return `${d}/${m}/${y}`; };
const normalize = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const isImportNote = (note: string): boolean => /^Importaci[oó]n desde Excel|^Compra registrada en importaci[oó]n/i.test(note);

/** Historial de compras de inventario, una por una, con filtros por insumo, fechas y valor. */
export function PurchaseHistoryTab() {
  const [rows, setRows] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nameFilter, setNameFilter] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [minTotal, setMinTotal] = useState('');
  const [maxTotal, setMaxTotal] = useState('');
  const [showImports, setShowImports] = useState(false);
  const [itemFilter, setItemFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [chargeFilter, setChargeFilter] = useState('');
  const [categories, setCategories] = useState<{ code: number; name: string }[]>([]);
  const [sortKey, setSortKey] = useState<SortKey>('day');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    const query = (columns: string) => supabase.from('nexora_inventory_movements').select(columns).eq('kind', 'purchase').order('created_at', { ascending: false }).limit(3000);
    let result = await query('id, quantity, unit_cost_cop, note, created_at, registered_at, nexora_inventory_items(name, unit, accounting_category_code, charges_to_product)');
    // Si todavia no se corrio el 186 (fecha de registro) se carga igual sin ella; y sin categoria si falta el 184.
    if (result.error) result = await query('id, quantity, unit_cost_cop, note, created_at, nexora_inventory_items(name, unit, accounting_category_code, charges_to_product)');
    if (result.error) result = await query('id, quantity, unit_cost_cop, note, created_at, nexora_inventory_items(name, unit)');
    const { data, error } = result;
    const cats = await supabase.from('nexora_accounting_categories').select('code, name').order('sort_order');
    if (!cats.error) setCategories((cats.data ?? []) as { code: number; name: string }[]);
    if (error) { setLoadError('No pudimos cargar el historial de compras.'); setLoading(false); return; }
    const list = ((data ?? []) as unknown as PurchaseRow[]).map((row: PurchaseRow): Purchase => {
      const item = Array.isArray(row.nexora_inventory_items) ? row.nexora_inventory_items[0] : row.nexora_inventory_items;
      const quantity = Number(row.quantity);
      const unitCost = Number(row.unit_cost_cop ?? 0);
      const note = row.note ?? '';
      return { id: row.id, itemName: item?.name ?? 'Insumo eliminado', unit: item?.unit ?? 'unidad', quantity, unitCost, total: Math.round(quantity * unitCost), note, day: bogotaDay(row.created_at), createdAt: row.created_at, imported: isImportNote(note), categoryCode: item?.accounting_category_code ?? null, charges: item?.charges_to_product ?? null, registeredAt: row.registered_at ?? null };
    });
    setRows(list);
    setLoadError(null);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const minValue = minTotal.trim() === '' ? null : Number(minTotal);
  const maxValue = maxTotal.trim() === '' ? null : Number(maxTotal);
  const visible = useMemo((): Purchase[] => {
    const key = normalize(nameFilter);
    return rows.filter((row: Purchase) => {
      if (!showImports && row.imported) return false;
      if (itemFilter !== '' && row.itemName !== itemFilter) return false;
      if (categoryFilter === 'none' ? row.categoryCode !== null : categoryFilter !== '' && String(row.categoryCode) !== categoryFilter) return false;
      if (chargeFilter !== '' && String(row.charges) !== chargeFilter) return false;
      if (key !== '' && !normalize(row.itemName).includes(key) && !normalize(row.note).includes(key)) return false;
      if (from !== '' && row.day < from) return false;
      if (to !== '' && row.day > to) return false;
      if (minValue !== null && row.total < minValue) return false;
      if (maxValue !== null && row.total > maxValue) return false;
      return true;
    });
  }, [rows, nameFilter, from, to, minValue, maxValue, showImports, itemFilter, categoryFilter, chargeFilter]);

  const itemNames = useMemo((): string[] => Array.from(new Set(rows.map((row: Purchase) => row.itemName))).sort((a: string, b: string) => a.localeCompare(b, 'es')), [rows]);
  const categoryName = (code: number | null): string => (code === null ? 'Sin categoría' : categories.find((c) => c.code === code)?.name ?? `Categoría ${code}`);
  const sorted = useMemo((): Purchase[] => {
    const factor = sortDir === 'asc' ? 1 : -1;
    const value = (row: Purchase): string | number => {
      if (sortKey === 'day') return row.createdAt;
      if (sortKey === 'category') return row.categoryCode ?? 99;
      return row[sortKey];
    };
    return [...visible].sort((a: Purchase, b: Purchase) => {
      const x = value(a); const y = value(b);
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * factor;
      return String(x).localeCompare(String(y), 'es') * factor;
    });
  }, [visible, sortKey, sortDir]);
  const toggleSort = (key: SortKey): void => { if (key === sortKey) setSortDir(sortDir === 'asc' ? 'desc' : 'asc'); else { setSortKey(key); setSortDir(key === 'itemName' || key === 'category' ? 'asc' : 'desc'); } };
  const arrow = (key: SortKey): string => (key === sortKey ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '');

  const totalSpent = visible.reduce((sum: number, row: Purchase) => sum + row.total, 0);
  const hasFilters = itemFilter !== '' || categoryFilter !== '' || chargeFilter !== '' || nameFilter !== '' || from !== '' || to !== '' || minTotal !== '' || maxTotal !== '';
  const clear = (): void => { setItemFilter(''); setCategoryFilter(''); setChargeFilter(''); setNameFilter(''); setFrom(''); setTo(''); setMinTotal(''); setMaxTotal(''); };

  return (
    <section className="purchase-history" aria-label="Historial de compras">
      <div className="purchase-filters">
        <label>Insumo (uno exacto)
          <select value={itemFilter} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setItemFilter(event.target.value)}>
            <option value="">Todos</option>
            {itemNames.map((name: string) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        {categories.length > 0 && (
          <label>Categoría contable
            <select value={categoryFilter} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setCategoryFilter(event.target.value)}>
              <option value="">Todas</option>
              {categories.map((c) => <option key={c.code} value={String(c.code)}>{c.name}</option>)}
              <option value="none">Sin categoría</option>
            </select>
          </label>
        )}
        {categories.length > 0 && (
          <label>¿Carga al producto?
            <select value={chargeFilter} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setChargeFilter(event.target.value)}>
              <option value="">Todas</option>
              <option value="true">Sí</option>
              <option value="false">No</option>
            </select>
          </label>
        )}
        <label>Buscar por texto (insumo o nota)<input value={nameFilter} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setNameFilter(event.target.value)} placeholder="Ej. leche" /></label>
        <label>Desde<input type="date" value={from} max={to || undefined} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setFrom(event.target.value)} /></label>
        <label>Hasta<input type="date" value={to} min={from || undefined} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setTo(event.target.value)} /></label>
        <label>Valor total desde ($)<NumberInput value={minTotal} onChange={setMinTotal} hideEmptyError /></label>
        <label>Valor total hasta ($)<NumberInput value={maxTotal} onChange={setMaxTotal} hideEmptyError /></label>
      </div>
      <div className="purchase-toolbar">
        <label className="inline-check"><input type="checkbox" checked={showImports} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setShowImports(event.target.checked)} /> Incluir compras de importaciones de Excel</label>
        {hasFilters && <button className="outline-button" type="button" onClick={clear}>Quitar filtros</button>}
        <button className="outline-button" type="button" onClick={() => void load()}>Actualizar</button>
      </div>
      {loadError && <p className="auth-feedback error" role="alert">{loadError}</p>}
      {loading ? <p className="muted">Cargando compras…</p> : (
        <>
          <p className="purchase-summary"><strong>{visible.length}</strong> {visible.length === 1 ? 'compra' : 'compras'} · Total <strong>{formatCurrency(totalSpent)}</strong></p>
          {visible.length === 0 ? <p className="muted">No hay compras con esos filtros.</p> : (
            <div className="purchase-table-wrap purchase-history-scroll">
              <table className="purchase-table">
                <thead><tr>
                  <th><button type="button" className="th-sort" onClick={() => toggleSort('day')}>Fecha de compra{arrow('day')}</button></th>
                  <th>Fecha de registro</th>
                  <th><button type="button" className="th-sort" onClick={() => toggleSort('itemName')}>Insumo{arrow('itemName')}</button></th>
                  {categories.length > 0 && <th><button type="button" className="th-sort" onClick={() => toggleSort('category')}>Categoría{arrow('category')}</button></th>}
                  <th className="num"><button type="button" className="th-sort" onClick={() => toggleSort('quantity')}>Cantidad{arrow('quantity')}</button></th>
                  <th className="num"><button type="button" className="th-sort" onClick={() => toggleSort('unitCost')}>Costo por unidad{arrow('unitCost')}</button></th>
                  <th className="num"><button type="button" className="th-sort" onClick={() => toggleSort('total')}>Total{arrow('total')}</button></th>
                  <th>Nota</th></tr></thead>
                <tbody>
                  {sorted.map((row: Purchase) => (
                    <tr key={row.id}>
                      <td>{dayLabel(row.day)}</td>
                      <td>{row.registeredAt ? new Date(row.registeredAt).toLocaleString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' }) : '—'}</td>
                      <td>{row.itemName}</td>
                      {categories.length > 0 && <td>{categoryName(row.categoryCode)}</td>}
                      <td className="num">{formatQuantity(row.quantity, row.unit)}</td>
                      <td className="num">{row.unitCost > 0 ? `$${row.unitCost.toLocaleString('es-CO', { maximumFractionDigits: 4 })}` : '—'}</td>
                      <td className="num"><strong>{row.total > 0 ? formatCurrency(row.total) : '—'}</strong></td>
                      <td>{row.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rows.length >= 3000 && <p className="muted">Se muestran las 3.000 compras más recientes.</p>}
        </>
      )}
    </section>
  );
}
