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
  nexora_inventory_items: { name: string; unit: InventoryUnit } | { name: string; unit: InventoryUnit }[] | null;
};

type Purchase = { id: string; itemName: string; unit: InventoryUnit; quantity: number; unitCost: number; total: number; note: string; day: string; createdAt: string; imported: boolean };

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

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    const { data, error } = await supabase
      .from('nexora_inventory_movements')
      .select('id, quantity, unit_cost_cop, note, created_at, nexora_inventory_items(name, unit)')
      .eq('kind', 'purchase')
      .order('created_at', { ascending: false })
      .limit(3000);
    if (error) { setLoadError('No pudimos cargar el historial de compras.'); setLoading(false); return; }
    const list = ((data ?? []) as unknown as PurchaseRow[]).map((row: PurchaseRow): Purchase => {
      const item = Array.isArray(row.nexora_inventory_items) ? row.nexora_inventory_items[0] : row.nexora_inventory_items;
      const quantity = Number(row.quantity);
      const unitCost = Number(row.unit_cost_cop ?? 0);
      const note = row.note ?? '';
      return { id: row.id, itemName: item?.name ?? 'Insumo eliminado', unit: item?.unit ?? 'unidad', quantity, unitCost, total: Math.round(quantity * unitCost), note, day: bogotaDay(row.created_at), createdAt: row.created_at, imported: isImportNote(note) };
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
      if (key !== '' && !normalize(row.itemName).includes(key) && !normalize(row.note).includes(key)) return false;
      if (from !== '' && row.day < from) return false;
      if (to !== '' && row.day > to) return false;
      if (minValue !== null && row.total < minValue) return false;
      if (maxValue !== null && row.total > maxValue) return false;
      return true;
    });
  }, [rows, nameFilter, from, to, minValue, maxValue, showImports]);

  const totalSpent = visible.reduce((sum: number, row: Purchase) => sum + row.total, 0);
  const hasFilters = nameFilter !== '' || from !== '' || to !== '' || minTotal !== '' || maxTotal !== '';
  const clear = (): void => { setNameFilter(''); setFrom(''); setTo(''); setMinTotal(''); setMaxTotal(''); };

  return (
    <section className="purchase-history" aria-label="Historial de compras">
      <div className="purchase-filters">
        <label>Insumo o nota<input value={nameFilter} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setNameFilter(event.target.value)} placeholder="Ej. leche" /></label>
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
            <div className="purchase-table-wrap">
              <table className="purchase-table">
                <thead><tr><th>Fecha</th><th>Insumo</th><th className="num">Cantidad</th><th className="num">Costo por unidad</th><th className="num">Total</th><th>Nota</th></tr></thead>
                <tbody>
                  {visible.map((row: Purchase) => (
                    <tr key={row.id}>
                      <td>{dayLabel(row.day)}</td>
                      <td>{row.itemName}</td>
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
