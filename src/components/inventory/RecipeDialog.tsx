import { NumberInput } from '@/components/NumberInput';
import { FormProblem } from '@/components/FormProblem';
import { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import '@/components/salon/account.css';
import {
  deactivateRecipeLine,
  saveRecipeLine,
  type CatalogProduct,
  type InventoryItem,
  type RecipeLine,
} from '@/lib/inventory';

type RecipeDialogProps = {
  product: CatalogProduct;
  items: InventoryItem[];
  lines: RecipeLine[];
  onChanged: () => Promise<void>;
  onClose: () => void;
};

type Row = { key: number; itemId: string; quantity: string; existing: boolean };

/** Receta de un plato: se pueden poner todos los insumos a la vez; cada uno se escoge de la lista del inventario. */
export function RecipeDialog({ product, items, lines, onChanged, onClose }: RecipeDialogProps) {
  const [rows, setRows] = useState<Row[]>(() => [
    ...lines.map((line: RecipeLine, index: number) => ({ key: index, itemId: line.item_id, quantity: String(line.quantity), existing: true })),
    { key: lines.length, itemId: '', quantity: '', existing: false },
  ]);
  const [nextKey, setNextKey] = useState(lines.length + 1);
  const [removed, setRemoved] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const filled = rows.filter((row: Row) => row.itemId !== '' || row.quantity.trim() !== '');
  const chosen = filled.map((row: Row) => row.itemId).filter(Boolean);
  const problem = filled.some((row: Row) => !row.itemId) ? 'Escoge el insumo de la lista en cada fila.'
    : filled.some((row: Row) => !(Number(row.quantity) > 0 && Number(row.quantity) <= 1000000)) ? 'Escribe la cantidad de cada insumo (ej. 150 si está en gramos).'
    : new Set(chosen).size !== chosen.length ? 'Hay un insumo repetido: déjalo una sola vez.'
    : filled.length === 0 && removed.length === 0 ? 'Agrega al menos un insumo.'
    : null;

  const update = (key: number, patch: Partial<Row>): void => { setSaved(false); setRows((current: Row[]) => current.map((row: Row) => (row.key === key ? { ...row, ...patch } : row))); };
  const addRow = (): void => { setRows((current: Row[]) => [...current, { key: nextKey, itemId: '', quantity: '', existing: false }]); setNextKey(nextKey + 1); };
  const removeRow = (row: Row): void => {
    setSaved(false);
    if (row.existing && row.itemId) setRemoved((current: string[]) => [...current, row.itemId]);
    setRows((current: Row[]) => { const left = current.filter((r: Row) => r.key !== row.key); return left.length === 0 ? [{ key: nextKey, itemId: '', quantity: '', existing: false }] : left; });
    setNextKey(nextKey + 1);
  };

  const save = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (problem || busy) return;
    setBusy(true);
    setError(null);
    for (const itemId of removed.filter((id: string) => !chosen.includes(id))) {
      const failure = await deactivateRecipeLine(product.id, itemId);
      if (failure) { setBusy(false); setError(failure); return; }
    }
    for (const row of filled) {
      const failure = await saveRecipeLine(product.id, row.itemId, Number(row.quantity));
      if (failure) { setBusy(false); setError(failure); return; }
    }
    setBusy(false);
    setRemoved([]);
    setSaved(true);
    setRows((current: Row[]) => current.filter((row: Row) => row.itemId !== '').map((row: Row) => ({ ...row, existing: true })).concat([{ key: nextKey, itemId: '', quantity: '', existing: false }]));
    setNextKey(nextKey + 1);
    await onChanged();
  };

  return (
    <div className="account-modal-layer" role="dialog" aria-modal="true" aria-label={`Receta de ${product.name}`}>
      <form className="account-modal inventory-modal" onSubmit={(event: React.FormEvent<HTMLFormElement>) => void save(event)}>
        <header className="account-header">
          <div>
            <p className="eyebrow">Receta</p>
            <h2>{product.name}</h2>
          </div>
          <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose}><X size={17} /></button>
        </header>

        <div className="inventory-form">
          {items.length === 0 ? (
            <p className="inventory-empty">Primero crea insumos en la pestaña Insumos.</p>
          ) : (
            <>
              <p className="recipe-add-title">Insumos que gasta un plato</p>
              {rows.map((row: Row) => {
                const item = items.find((candidate: InventoryItem) => candidate.id === row.itemId);
                return (
                  <div className="inventory-form-row" key={row.key}>
                    <label>
                      Insumo
                      <select value={row.itemId} disabled={row.existing} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => update(row.key, { itemId: event.target.value })}>
                        <option value="">Escoge un insumo…</option>
                        {items.filter((candidate: InventoryItem) => candidate.id === row.itemId || !rows.some((other: Row) => other.itemId === candidate.id)).map((candidate: InventoryItem) => (
                          <option key={candidate.id} value={candidate.id}>{candidate.name} ({candidate.unit})</option>
                        ))}
                        {row.existing && !item && <option value={row.itemId}>Insumo desactivado</option>}
                      </select>
                    </label>
                    <label>
                      Cantidad {item ? `(${item.unit})` : ''}
                      <NumberInput value={row.quantity} onChange={(value: string) => update(row.key, { quantity: value })} decimals />
                    </label>
                    <button className="icon-button" type="button" aria-label="Quitar insumo" disabled={busy} onClick={() => removeRow(row)}><Trash2 size={15} /></button>
                  </div>
                );
              })}
              <button className="outline-button" type="button" onClick={addRow} disabled={busy}><Plus size={15} /> Agregar otro insumo</button>
              <FormProblem message={problem} />
              {saved && <p className="auth-feedback success" role="status">Receta guardada.</p>}
              <button className="primary-button full-width" type="submit" disabled={busy || problem !== null}>
                {busy ? 'Guardando...' : 'Guardar receta'}
              </button>
            </>
          )}
          {error && <p className="auth-feedback error" role="alert">{error}</p>}
        </div>
      </form>
    </div>
  );
}
