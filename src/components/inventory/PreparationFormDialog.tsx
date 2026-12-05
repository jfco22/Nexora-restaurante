import { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { NumberInput } from '@/components/NumberInput';
import { FormProblem } from '@/components/FormProblem';
import { formatQuantity, type InventoryItem } from '@/lib/inventory';
import { savePreparation, type Preparation } from '@/lib/preparations';
import '@/components/salon/account.css';

type Row = { key: number; itemId: string; quantity: string };
type Props = { items: InventoryItem[]; preparations: Preparation[]; editing: Preparation | null; onClose: () => void; onSaved: () => Promise<void> };

/** Crear o editar una preparación: todos los insumos se escogen de listas del inventario, sin escribir nombres. */
export function PreparationFormDialog({ items, preparations, editing, onClose, onSaved }: Props) {
  const active = items.filter((item: InventoryItem) => item.is_active);
  const usedOutputs = new Set(preparations.map((prep: Preparation) => prep.output_item_id));
  const outputChoices = active.filter((item: InventoryItem) => editing ? item.id === editing.output_item_id : !usedOutputs.has(item.id));

  const [outputId, setOutputId] = useState(editing?.output_item_id ?? '');
  const [yieldText, setYieldText] = useState(editing ? String(editing.yield_quantity) : '');
  const [rows, setRows] = useState<Row[]>(editing ? editing.lines.map((line, index) => ({ key: index, itemId: line.item_id, quantity: String(line.quantity) })) : [{ key: 0, itemId: '', quantity: '' }]);
  const [nextKey, setNextKey] = useState(editing ? editing.lines.length : 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const output = active.find((item: InventoryItem) => item.id === outputId);
  const chosen = rows.map((row: Row) => row.itemId).filter(Boolean);
  const problem = !outputId ? 'Escoge el insumo que se obtiene al cocinar (si no existe, créalo primero en Insumos).'
    : !(Number(yieldText) > 0) ? `Escribe cuánto rinde una tanda${output ? ` (en ${output.unit})` : ''}.`
    : rows.some((row: Row) => !row.itemId) ? 'Escoge el insumo en cada fila de la lista.'
    : rows.some((row: Row) => !(Number(row.quantity) > 0)) ? 'Escribe la cantidad de cada insumo.'
    : new Set(chosen).size !== chosen.length ? 'Hay un insumo repetido: déjalo una sola vez.'
    : null;

  const update = (key: number, patch: Partial<Row>): void => setRows((current: Row[]) => current.map((row: Row) => (row.key === key ? { ...row, ...patch } : row)));

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (problem) return;
    setBusy(true);
    setError(null);
    const failure = await savePreparation(outputId, Number(yieldText), rows.map((row: Row) => ({ item_id: row.itemId, quantity: Number(row.quantity) })));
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
          <label>Insumo que se obtiene al cocinar
            <select value={outputId} disabled={Boolean(editing)} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setOutputId(e.target.value)}>
              <option value="">Escoge un insumo…</option>
              {outputChoices.map((item: InventoryItem) => <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}
            </select>
          </label>
          <label>Cuánto rinde una tanda {output ? `(${output.unit})` : ''}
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
