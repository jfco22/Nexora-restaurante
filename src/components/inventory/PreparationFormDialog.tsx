import { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { NumberInput } from '@/components/NumberInput';
import { FormProblem } from '@/components/FormProblem';
import { supabase } from '@/lib/supabase';
import { formatQuantity, storageLabels, unitLabels, type InventoryItem, type InventoryUnit, type StorageLocation } from '@/lib/inventory';
import { createPreparation, savePreparation, type Preparation } from '@/lib/preparations';
import '@/components/salon/account.css';

type Row = { key: number; itemId: string; quantity: string };
type Props = { items: InventoryItem[]; preparations: Preparation[]; editing: Preparation | null; canSellOnMenu: boolean; onClose: () => void; onSaved: () => Promise<void> };

/** Crear o editar una preparación: todos los insumos se escogen de listas del inventario, sin escribir nombres. */
export function PreparationFormDialog({ items, editing, canSellOnMenu, onClose, onSaved }: Props) {
  const active = items.filter((item: InventoryItem) => item.is_active);

  const outputId = editing?.output_item_id ?? '';
  const [name, setName] = useState('');
  const [unit, setUnit] = useState<InventoryUnit>('g');
  const [location, setLocation] = useState<StorageLocation>('nevera');
  const [onMenu, setOnMenu] = useState(false);
  const [menuCategory, setMenuCategory] = useState('');
  const [menuPrice, setMenuPrice] = useState('');
  const [menuQuantity, setMenuQuantity] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [yieldText, setYieldText] = useState(editing ? String(editing.yield_quantity) : '');
  const [rows, setRows] = useState<Row[]>(editing ? editing.lines.map((line, index) => ({ key: index, itemId: line.item_id, quantity: String(line.quantity) })) : [{ key: 0, itemId: '', quantity: '' }]);
  const [nextKey, setNextKey] = useState(editing ? editing.lines.length : 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canSellOnMenu || editing) return;
    void supabase.from('nexora_categories').select('name').eq('is_active', true).order('sort_order').then(({ data }) => setCategories((data ?? []).map((row: { name: string }) => row.name)));
  }, [canSellOnMenu, editing]);

  const output = editing ? active.find((item: InventoryItem) => item.id === outputId) : undefined;
  const outputUnit = editing ? output?.unit ?? '' : unit;
  const chosen = rows.map((row: Row) => row.itemId).filter(Boolean);
  const problem = !editing && !name.trim() ? 'Escribe el nombre de la preparación.'
    : !(Number(yieldText) > 0) ? `Escribe cuánto rinde una tanda (en ${outputUnit}).`
    : rows.some((row: Row) => !row.itemId) ? 'Escoge el insumo en cada fila de la lista.'
    : rows.some((row: Row) => !(Number(row.quantity) > 0)) ? 'Escribe la cantidad de cada insumo.'
    : new Set(chosen).size !== chosen.length ? 'Hay un insumo repetido: déjalo una sola vez.'
    : onMenu && !menuCategory ? 'Escoge la categoría del menú de la lista.'
    : onMenu && !(Number(menuPrice) >= 0 && menuPrice !== '') ? 'Escribe el precio de venta.'
    : onMenu && !(Number(menuQuantity) > 0) ? `Escribe cuánto de la preparación lleva cada venta (en ${outputUnit}).`
    : null;

  const update = (key: number, patch: Partial<Row>): void => setRows((current: Row[]) => current.map((row: Row) => (row.key === key ? { ...row, ...patch } : row)));

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (problem) return;
    setBusy(true);
    setError(null);
    const lines = rows.map((row: Row) => ({ item_id: row.itemId, quantity: Number(row.quantity) }));
    const failure = editing
      ? await savePreparation(outputId, Number(yieldText), lines)
      : await createPreparation({ name, unit, location, yieldQuantity: Number(yieldText), lines, menu: onMenu ? { category: menuCategory, price: Number(menuPrice), quantityPerSale: Number(menuQuantity) } : null });
    setBusy(false);
    if (failure) { setError(failure); return; }
    await onSaved();
    onClose();
  };

  return (
    <div className="account-modal-layer" role="dialog" aria-modal="true" aria-label="Preparación">
      <form className="account-modal inventory-modal" onSubmit={(event: React.FormEvent<HTMLFormElement>) => void submit(event)}>
        <header className="account-header">
          <div><p className="eyebrow">Preparación</p><h2>{editing ? 'Editar preparación' : 'Nueva preparación'}</h2></div>
          <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose} disabled={busy}><X size={17} /></button>
        </header>
        <div className="inventory-form">
          {editing ? (
            <p><strong>{output?.name}</strong></p>
          ) : (
            <>
              <label>Nombre de la preparación
                <input value={name} maxLength={80} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)} placeholder="Ej. Birria cocida" />
              </label>
              <div className="inventory-form-row">
                <label>Se mide en
                  <select value={unit} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setUnit(e.target.value as InventoryUnit)}>
                    {(Object.keys(unitLabels) as InventoryUnit[]).map((option: InventoryUnit) => <option key={option} value={option}>{unitLabels[option]}</option>)}
                  </select>
                </label>
                <label>Se guarda en
                  <select value={location} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setLocation(e.target.value as StorageLocation)}>
                    {(Object.keys(storageLabels) as StorageLocation[]).map((option: StorageLocation) => <option key={option} value={option}>{storageLabels[option]}</option>)}
                  </select>
                </label>
              </div>
            </>
          )}
          <label>Cuánto rinde una tanda ({outputUnit})
            <NumberInput value={yieldText} onChange={setYieldText} decimals />
          </label>
          <div className="inventory-preview">
            <span>Insumos que gasta una tanda</span>
            {rows.map((row: Row) => {
              const item = active.find((candidate: InventoryItem) => candidate.id === row.itemId);
              return (
                <div className="inventory-form-row" key={row.key}>
                  <label>Insumo
                    <select value={row.itemId} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => update(row.key, { itemId: e.target.value })}>
                      <option value="">Escoge un insumo…</option>
                      {active.filter((candidate: InventoryItem) => candidate.id !== outputId).map((candidate: InventoryItem) => (
                        <option key={candidate.id} value={candidate.id}>{candidate.name} ({candidate.unit})</option>
                      ))}
                    </select>
                  </label>
                  <label>Cantidad {item ? `(${item.unit})` : ''}
                    <NumberInput value={row.quantity} onChange={(value: string) => update(row.key, { quantity: value })} decimals />
                  </label>
                  <button className="icon-button" type="button" aria-label="Quitar insumo" disabled={rows.length === 1} onClick={() => setRows((current: Row[]) => current.filter((r: Row) => r.key !== row.key))}><Trash2 size={15} /></button>
                  {item && <small>Hay {formatQuantity(item.current_stock, item.unit)}</small>}
                </div>
              );
            })}
            <button className="outline-button" type="button" onClick={() => { setRows((current: Row[]) => [...current, { key: nextKey, itemId: '', quantity: '' }]); setNextKey(nextKey + 1); }}><Plus size={15} /> Agregar otro insumo</button>
          </div>
          {!editing && canSellOnMenu && (
            <div className="inventory-preview">
              <label className="inline-check"><input type="checkbox" checked={onMenu} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOnMenu(e.target.checked)} /> Venderla en el menú (el producto se llamará igual)</label>
              {onMenu && (
                <>
                  <label>Categoría del menú
                    <select value={menuCategory} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setMenuCategory(e.target.value)}>
                      <option value="">Escoge una categoría…</option>
                      {categories.map((category: string) => <option key={category} value={category}>{category}</option>)}
                    </select>
                  </label>
                  <div className="inventory-form-row">
                    <label>Precio de venta (COP)<NumberInput value={menuPrice} onChange={setMenuPrice} /></label>
                    <label>Cuánto lleva cada venta ({outputUnit})<NumberInput value={menuQuantity} onChange={setMenuQuantity} decimals /></label>
                  </div>
                </>
              )}
            </div>
          )}
          {!editing && !canSellOnMenu && <p className="muted">Para ponerla en el menú, pídele a un gerente que la agregue en Carta → Nuevo producto.</p>}
          <FormProblem message={problem} />
          {error && <p className="auth-feedback error" role="alert">{error}</p>}
        </div>
        <div className="inventory-form-footer">
          <button className="primary-button full-width" type="submit" disabled={busy || problem !== null}>{busy ? 'Guardando…' : 'Guardar preparación'}</button>
        </div>
      </form>
    </div>
  );
}
