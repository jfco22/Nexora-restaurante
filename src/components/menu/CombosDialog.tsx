import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { NumberInput } from '@/components/NumberInput';
import { FormProblem } from '@/components/FormProblem';
import { formatCurrency } from '@/lib/format';
import { ItemPicker } from '@/components/gastos/ItemPicker';
import { fetchInventory, type InventoryItem } from '@/lib/inventory';
import { deleteCombo, fetchCombos, looseTotal, saveCombo, saveComboExtras, type Combo, type ComboComponent, type ComboExtra, type ComboExtraDraft, type ComboLineDraft, type ComboProduct } from '@/lib/combos';
import '@/components/salon/account.css';
import '@/components/inventory/inventory.css';
import '@/components/menu/combos.css';

type Draft = { comboId: string | null; name: string; description: string; price: string; active: boolean; lines: ComboLineDraft[]; extras: ComboExtraDraft[]; hadExtras: boolean };

const emptyDraft = (): Draft => ({ comboId: null, name: '', description: '', price: '', active: true, lines: [], extras: [], hadExtras: false });
const toExtras = (extras: ComboExtra[] | undefined): ComboExtraDraft[] => (extras ?? []).map((e: ComboExtra) => ({ item_id: e.item_id, quantity: String(e.quantity) }));
const toLines = (components: ComboComponent[]): ComboLineDraft[] => components.map((c: ComboComponent) => ({ product_id: c.product_id, quantity: c.quantity }));

/** Crear y cambiar combos. Solo propietario y gerente. Productos y precios salen de la carta. */
export function CombosDialog({ onClose, onChanged, openComboId }: { onClose: () => void; onChanged: () => void; openComboId?: string | null }) {
  const [combos, setCombos] = useState<Combo[]>([]);
  const [products, setProducts] = useState<ComboProduct[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState('');
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [extraPick, setExtraPick] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => { void fetchInventory().then((snap) => setInventory(snap.items)); }, []);

  const load = useCallback(async (): Promise<void> => {
    const result = await fetchCombos();
    setCombos(result.combos);
    setProducts(result.products);
    setError(result.error);
    setLoaded(true);
    const wanted = openComboId ? result.combos.find((c: Combo) => c.combo_id === openComboId) : undefined;
    if (wanted) setDraft({ comboId: wanted.combo_id, name: wanted.name, description: wanted.description, price: String(wanted.price_cop), active: wanted.is_active, lines: toLines(wanted.components), extras: toExtras(wanted.extra_items), hadExtras: (wanted.extra_items ?? []).length > 0 });
    else if (openComboId && !result.error) setError('Este combo no aparece en la lista porque falta correr el SQL 203 en la base de datos.');
  }, [openComboId]);

  useEffect(() => { void load(); }, [load]);

  const categories = useMemo(() => Array.from(new Set(products.map((p: ComboProduct) => p.category))), [products]);
  const priceNumber = Number(draft?.price ?? '');
  const loose = draft ? looseTotal(draft.lines, products) : 0;
  const units = draft ? draft.lines.reduce((total: number, line: ComboLineDraft) => total + line.quantity, 0) : 0;
  const discount = loose - priceNumber;
  const noRecipe = draft ? draft.lines.filter((line: ComboLineDraft) => products.find((p: ComboProduct) => p.product_id === line.product_id)?.has_recipe === false) : [];

  const problem = !draft ? null
    : draft.name.trim() === '' ? 'Escribe el nombre del combo, por ejemplo "Combo perro + limonada".'
    : draft.lines.length === 0 ? 'Agrega los productos que lleva el combo con la lista de abajo.'
    : units < 2 ? 'Un combo lleva al menos dos productos (o dos unidades del mismo).'
    : draft.price.trim() === '' || !(priceNumber > 0) ? 'Escribe el precio de venta del combo.'
    : draft.extras.some((extra: ComboExtraDraft) => !(Number(extra.quantity.replace(',', '.')) > 0)) ? 'Escribe la cantidad de cada insumo extra (o quítalo).'
    : discount < 0 ? `El combo no puede costar más que los productos sueltos (${formatCurrency(loose)}). Baja el precio.`
    : null;

  const edit = (combo: Combo): void => {
    setError(null);
    setDraft({ comboId: combo.combo_id, name: combo.name, description: combo.description, price: String(combo.price_cop), active: combo.is_active, lines: toLines(combo.components), extras: toExtras(combo.extra_items), hadExtras: (combo.extra_items ?? []).length > 0 });
  };

  const addLine = (): void => {
    if (!draft || !pick) return;
    if (draft.lines.some((line: ComboLineDraft) => line.product_id === pick)) { setError('Ese producto ya está en el combo: cámbiale la cantidad.'); return; }
    setError(null);
    setDraft({ ...draft, lines: [...draft.lines, { product_id: pick, quantity: 1 }] });
    setPick('');
  };

  const setQuantity = (productId: string, quantity: number): void => {
    if (!draft) return;
    setDraft({ ...draft, lines: draft.lines.map((line: ComboLineDraft) => line.product_id === productId ? { ...line, quantity } : line) });
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!draft || problem || busy) return;
    setBusy(true);
    setError(null);
    const saved = await saveCombo({ comboId: draft.comboId, name: draft.name, description: draft.description, price: priceNumber, active: draft.active, lines: draft.lines });
    if (saved.error) { setBusy(false); setError(saved.error); return; }
    if (saved.id && (draft.extras.length > 0 || draft.hadExtras)) {
      const extrasFailure = await saveComboExtras(saved.id, draft.extras);
      if (extrasFailure) {
        // El combo ya quedó guardado; se queda en pantalla para reintentar los insumos.
        setBusy(false); setError(`El combo se guardó, pero no los insumos: ${extrasFailure}`); setDraft({ ...draft, comboId: saved.id }); await load(); onChanged(); return;
      }
    }
    setBusy(false);
    setDraft(null);
    await load();
    onChanged();
  };

  const toggleActive = async (combo: Combo): Promise<void> => {
    setBusy(true);
    setError(null);
    const saved = await saveCombo({ comboId: combo.combo_id, name: combo.name, description: combo.description, price: combo.price_cop, active: !combo.is_active, lines: toLines(combo.components) });
    setBusy(false);
    if (saved.error) { setError(saved.error); return; }
    await load();
    onChanged();
  };

  const remove = async (combo: Combo): Promise<void> => {
    setBusy(true);
    setError(null);
    const failure = await deleteCombo(combo.combo_id);
    setBusy(false);
    setConfirmDelete(null);
    if (failure) { setError(failure); return; }
    await load();
    onChanged();
  };

  const addExtra = (): void => {
    if (!draft || !extraPick) return;
    if (draft.extras.some((extra: ComboExtraDraft) => extra.item_id === extraPick)) { setError('Ese insumo ya está en el combo: cámbiale la cantidad.'); return; }
    setError(null);
    setDraft({ ...draft, extras: [...draft.extras, { item_id: extraPick, quantity: '' }] });
    setExtraPick('');
  };

  return (
    <div className="account-modal-layer" role="dialog" aria-modal="true" aria-label="Combos">
      <div className="account-modal combos-modal">
        <header className="account-header">
          <div>
            <p className="eyebrow">Carta</p>
            <h2>{draft ? (draft.comboId ? 'Editar combo' : 'Nuevo combo') : 'Combos'}</h2>
          </div>
          <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose}><X size={17} /></button>
        </header>

        {error && <p className="auth-feedback error combos-error" role="alert">{error}</p>}

        {!draft && (
          <div className="inventory-form">
            <p className="inventory-intro">Un combo es un producto de la carta con precio propio. Al venderlo se descuentan los insumos de cada producto que lleva y la caja cobra el precio del combo.</p>
            <button className="primary-button" type="button" onClick={() => { setError(null); setDraft(emptyDraft()); }} disabled={!loaded || products.length === 0}><Plus size={16} /> Nuevo combo</button>
            {loaded && products.length === 0 && !error && <p className="inventory-empty">Primero carga los productos en la carta.</p>}
            {loaded && combos.length === 0 && products.length > 0 && !error && <p className="inventory-empty">Todavía no hay combos.</p>}
            <ul className="combo-list">
              {combos.map((combo: Combo) => (
                <li key={combo.combo_id} className={combo.is_active ? '' : 'combo-off'}>
                  <div className="combo-main">
                    <strong>{combo.name}</strong>
                    <small>{combo.components.map((c: ComboComponent) => `${c.quantity} ${c.name}`).join(' + ')}</small>
                    {(combo.extra_items ?? []).length > 0 && <small>Insumos propios: {(combo.extra_items ?? []).map((e: ComboExtra) => `${e.quantity} ${e.unit} ${e.name}`).join(', ')}</small>}
                    <small>Venta {formatCurrency(combo.price_cop)} · sueltos {formatCurrency(combo.loose_total_cop)} · descuento {formatCurrency(combo.loose_total_cop - combo.price_cop)}</small>
                  </div>
                  <div className="combo-actions">
                    <span className={`combo-badge ${combo.is_active ? 'on' : ''}`}>{combo.is_active ? 'Activo' : 'Desactivado'}</span>
                    <button className="icon-button" type="button" aria-label={`Editar ${combo.name}`} onClick={() => edit(combo)}><Pencil size={15} /></button>
                    <button className="outline-button" type="button" disabled={busy} onClick={() => void toggleActive(combo)}>{combo.is_active ? 'Desactivar' : 'Activar'}</button>
                    {confirmDelete === combo.combo_id ? (
                      <>
                        <button className="primary-button" type="button" disabled={busy} onClick={() => void remove(combo)}>Sí, eliminar</button>
                        <button className="outline-button" type="button" disabled={busy} onClick={() => setConfirmDelete(null)}>No</button>
                      </>
                    ) : (
                      <button className="icon-button" type="button" aria-label={`Eliminar ${combo.name}`} disabled={busy} onClick={() => setConfirmDelete(combo.combo_id)}><Trash2 size={15} /></button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {draft && (
          <form className="inventory-form" onSubmit={(event: React.FormEvent<HTMLFormElement>) => void submit(event)}>
            <label>
              Nombre del combo
              <input value={draft.name} maxLength={120} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, name: e.target.value })} placeholder="Combo perro + limonada" />
            </label>

            <div className="combo-lines">
              <p className="recipe-add-title">Qué lleva (se escoge de la carta)</p>
              {draft.lines.length === 0 && <p className="inventory-empty">Todavía no has agregado productos.</p>}
              <ul>
                {draft.lines.map((line: ComboLineDraft) => {
                  const product = products.find((p: ComboProduct) => p.product_id === line.product_id);
                  return (
                    <li key={line.product_id}>
                      <div className="combo-line-name"><strong>{product?.name ?? 'Producto'}</strong><small>{product ? `${formatCurrency(product.price_cop)} c/u` : ''}</small></div>
                      <select aria-label="Cantidad" value={line.quantity} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setQuantity(line.product_id, Number(e.target.value))}>
                        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n: number) => <option key={n} value={n}>{n}</option>)}
                      </select>
                      <button className="icon-button" type="button" aria-label={`Quitar ${product?.name ?? 'producto'}`} onClick={() => setDraft({ ...draft, lines: draft.lines.filter((l: ComboLineDraft) => l.product_id !== line.product_id) })}><Trash2 size={15} /></button>
                    </li>
                  );
                })}
              </ul>
              <div className="combo-add">
                <select aria-label="Producto de la carta" value={pick} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setPick(e.target.value)}>
                  <option value="">Escoge un producto…</option>
                  {categories.map((category: string) => (
                    <optgroup key={category} label={category}>
                      {products.filter((p: ComboProduct) => p.category === category).map((p: ComboProduct) => (
                        <option key={p.product_id} value={p.product_id}>{p.name} — {formatCurrency(p.price_cop)}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <button className="outline-button" type="button" onClick={addLine} disabled={!pick}><Plus size={15} /> Agregar</button>
              </div>
              {noRecipe.length > 0 && <p className="combo-warning">Sin receta de inventario: {noRecipe.map((line: ComboLineDraft) => products.find((p: ComboProduct) => p.product_id === line.product_id)?.name).join(', ')}. Mientras no la tengan, el combo no descontará sus insumos (pestaña Recetas de Inventario).</p>}
            </div>

            <div className="combo-lines">
              <p className="recipe-add-title">Insumos propios del combo que se descuentan del inventario <span className="muted">(opcional)</span></p>
              <p className="muted">Además de los insumos de cada producto que lleva: por ejemplo la bolsa, la caja o una salsa extra.</p>
              <ul>
                {draft.extras.map((extra: ComboExtraDraft) => {
                  const item = inventory.find((i: InventoryItem) => i.id === extra.item_id);
                  return (
                    <li key={extra.item_id}>
                      <div className="combo-line-name"><strong>{item?.name ?? 'Insumo'}</strong><small>cantidad en {item?.unit ?? 'su unidad'}</small></div>
                      <NumberInput value={extra.quantity} decimals onChange={(raw: string) => setDraft({ ...draft, extras: draft.extras.map((x: ComboExtraDraft) => x.item_id === extra.item_id ? { ...x, quantity: raw } : x) })} placeholder="1" />
                      <button className="icon-button" type="button" aria-label={`Quitar ${item?.name ?? 'insumo'}`} onClick={() => setDraft({ ...draft, extras: draft.extras.filter((x: ComboExtraDraft) => x.item_id !== extra.item_id) })}><Trash2 size={15} /></button>
                    </li>
                  );
                })}
              </ul>
              <ItemPicker items={inventory} value={extraPick} onChange={setExtraPick} label="Agregar insumo" />
              <button className="outline-button" type="button" onClick={addExtra} disabled={!extraPick}><Plus size={15} /> Agregar insumo</button>
            </div>

            <label>
              Precio de venta del combo (COP)
              <NumberInput value={draft.price} onChange={(raw: string) => setDraft({ ...draft, price: raw })} placeholder="17000" />
            </label>

            <dl className="combo-summary">
              <div><dt>Suma de productos sueltos</dt><dd>{formatCurrency(loose)}</dd></div>
              <div><dt>Descuento para el cliente</dt><dd className={discount < 0 ? 'bad' : ''}>{draft.price.trim() === '' ? '—' : formatCurrency(Math.max(discount, 0))}</dd></div>
            </dl>

            <label>
              Descripción <span className="muted">(opcional)</span>
              <input value={draft.description} maxLength={200} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, description: e.target.value })} placeholder="Un perro caliente con limonada" />
            </label>
            <label className="combo-check">
              <input type="checkbox" checked={draft.active} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, active: e.target.checked })} /> Mostrar en la carta
            </label>

            <FormProblem message={problem} />
            <div className="combo-footer">
              <button className="outline-button" type="button" onClick={() => { setDraft(null); setError(null); setConfirmDelete(null); }} disabled={busy}>Volver</button>
              {draft.comboId && (confirmDelete === draft.comboId ? (
                <>
                  <button className="primary-button" type="button" disabled={busy} onClick={() => { const found = combos.find((c: Combo) => c.combo_id === draft.comboId); if (found) void remove(found).then(() => setDraft(null)); }}>Sí, eliminar combo</button>
                  <button className="outline-button" type="button" disabled={busy} onClick={() => setConfirmDelete(null)}>No</button>
                </>
              ) : (
                <button className="outline-button" type="button" disabled={busy} onClick={() => setConfirmDelete(draft.comboId)}><Trash2 size={15} /> Eliminar combo</button>
              ))}
              <button className="primary-button" type="submit" disabled={Boolean(problem) || busy}><Save size={16} /> {busy ? 'Guardando…' : 'Guardar combo'}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
