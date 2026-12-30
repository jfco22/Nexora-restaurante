import { useCallback, useEffect, useState } from 'react';
import { Check, Send, X } from 'lucide-react';
import { NumberInput } from '@/components/NumberInput';
import { formatCurrency } from '@/lib/format';
import { expenseCategories, expenseMethodLabels, type ExpenseCategory, type ExpenseMethod } from '@/lib/finance';
import { fetchInventory, formatQuantity, type InventoryItem, type InventoryUnit } from '@/lib/inventory';
import { approveExpenseRequest, fetchExpenseRequests, rejectExpenseRequest, requestExpense, type ExpenseRequest } from '@/lib/expenseRequests';
import { ItemPicker } from '@/components/gastos/ItemPicker';
import '@/components/comidas/staff-meals.css';

const bogotaDay = (): string => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
const when = (iso: string): string => new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });
const statusLabel = { pending: 'Por aprobar', approved: 'Aprobado', rejected: 'Rechazado' } as const;
const requestCategories = Object.entries(expenseCategories).filter(([key]: [string, string]) => key !== 'comida_personal') as [ExpenseCategory, string][];

/** Solicitudes de gasto: el encargado de turno las envía; propietario y gerente las aprueban o rechazan. Al aprobar, se registra el gasto. */
export function ExpenseRequestsView({ canApprove }: { canApprove: boolean }) {
  const [requests, setRequests] = useState<ExpenseRequest[]>([]);
  const [spentOn, setSpentOn] = useState(bogotaDay());
  const [category, setCategory] = useState<ExpenseCategory>('transporte');
  const [description, setDescription] = useState('');
  const [supplier, setSupplier] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<ExpenseMethod>('efectivo');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [approving, setApproving] = useState<string | null>(null);
  const [toInventory, setToInventory] = useState(false);
  const [itemId, setItemId] = useState('');
  const [itemQty, setItemQty] = useState('');
  // Insumo sugerido por quien pide el gasto (opcional)
  const [affectsItem, setAffectsItem] = useState(false);
  const [reqItemId, setReqItemId] = useState('');
  const [reqQty, setReqQty] = useState('');

  useEffect(() => { void fetchInventory().then((snap) => setItems(snap.items)); }, []);

  const load = useCallback(async (): Promise<void> => {
    const result = await fetchExpenseRequests();
    if (result.error) setError(result.error); else setRequests(result.requests);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (task: () => Promise<string | null>, success: string): Promise<boolean> => {
    setBusy(true); setError(null); setNotice(null);
    const failure = await task();
    setBusy(false);
    if (failure) { setError(failure); return false; }
    setNotice(success);
    await load();
    return true;
  };

  const amountNumber = Number(amount.replace(/[^0-9]/g, ''));
  const reqQtyNumber = Number(reqQty.replace(',', '.'));
  const itemOk = !affectsItem || (reqItemId !== '' && reqQtyNumber > 0);
  const canSend = description.trim() !== '' && amountNumber > 0 && spentOn !== '' && itemOk && !busy;

  const submit = async (): Promise<void> => {
    const ok = await run(() => requestExpense({ spentOn, category, description: description.trim(), amount: amountNumber, method, supplier: supplier.trim(), ...(affectsItem ? { itemId: reqItemId, quantity: reqQtyNumber } : {}) }), 'Solicitud enviada. Un administrador la revisará.');
    if (ok) { setDescription(''); setSupplier(''); setAmount(''); setAffectsItem(false); setReqItemId(''); setReqQty(''); }
  };

  const pending = requests.filter((r: ExpenseRequest) => r.status === 'pending');
  const history = requests.filter((r: ExpenseRequest) => r.status !== 'pending');

  return (
    <div className="page-wrap staff-meals">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{canApprove ? 'Administración' : 'Turno'} · Gastos</p>
          <h1>Solicitudes de gasto</h1>
          <p className="muted">{canApprove
            ? 'Gastos que pide el encargado de turno. Solo cuentan en reportes cuando los apruebas.'
            : 'Registra un gasto y envíalo a aprobación. Cuenta en los reportes solo cuando el administrador, propietario o gerente lo aprueba.'}</p>
        </div>
      </div>

      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {notice && <p className="auth-feedback success" role="status">{notice}</p>}

      {!canApprove && (
        <section className="meal-box">
          <h2>Nuevo gasto</h2>
          <label>¿En qué se gastó?<input value={description} maxLength={200} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDescription(e.target.value)} placeholder="Ej: hielo, domicilio, gas" /></label>
          <label>Valor (COP)<NumberInput value={amount} onChange={setAmount} /></label>
          <label>Categoría
            <select value={category} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setCategory(e.target.value as ExpenseCategory)}>
              {requestCategories.map(([value, label]: [ExpenseCategory, string]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>Cómo se pagó
            <select value={method} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setMethod(e.target.value as ExpenseMethod)}>
              {Object.entries(expenseMethodLabels).map(([value, label]: [string, string]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>Fecha<input type="date" value={spentOn} max={bogotaDay()} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSpentOn(e.target.value)} /></label>
          <label>Proveedor o lugar (opcional)<input value={supplier} maxLength={120} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSupplier(e.target.value)} /></label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="checkbox" checked={affectsItem} onChange={(e: React.ChangeEvent<HTMLInputElement>) => { setAffectsItem(e.target.checked); if (!e.target.checked) { setReqItemId(''); setReqQty(''); } }} />
            Es una compra de un insumo del inventario
          </label>
          {affectsItem && (
            <>
              <ItemPicker items={items} value={reqItemId} onChange={setReqItemId} />
              <label>Cantidad comprada{reqItemId ? ` (en ${items.find((it: InventoryItem) => it.id === reqItemId)?.unit ?? ''})` : ''}
                <NumberInput value={reqQty} onChange={setReqQty} decimals />
              </label>
              <small className="muted">Es una sugerencia: el administrador la confirma al aprobar y recién ahí entra al inventario.</small>
            </>
          )}
          <button className="primary-button" type="button" disabled={!canSend} onClick={() => void submit()}><Send size={16} /> Enviar a aprobación</button>
        </section>
      )}

      <section className="meal-box">
        <h2>Por aprobar {pending.length > 0 && <span className="meal-count">{pending.length}</span>}</h2>
        {pending.length === 0 ? <p className="muted">No hay solicitudes pendientes.</p> : pending.map((r: ExpenseRequest) => (
          <article key={r.id} className="meal-card">
            <header>
              <strong>{r.description} · {formatCurrency(r.amount_cop)}</strong>
              <small>{expenseCategories[r.category] ?? r.category} · {expenseMethodLabels[r.method] ?? r.method} · {r.spent_on}{r.supplier ? ` · ${r.supplier}` : ''} · pidió {r.requested_by_name} ({when(r.requested_at)})</small>
              {r.suggested_item_name && <small>Sugiere insumo: <strong>{r.suggested_item_name}</strong> · {formatQuantity(Number(r.suggested_quantity ?? 0), (r.suggested_unit ?? 'unidad') as InventoryUnit)}</small>}
            </header>
            {canApprove && approving === r.id && (
              <div className="meal-actions" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input type="radio" name={`dest-${r.id}`} checked={!toInventory} onChange={() => setToInventory(false)} /> Gasto normal (no toca el inventario)
                </label>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input type="radio" name={`dest-${r.id}`} checked={toInventory} onChange={() => setToInventory(true)} /> Es una compra de insumo: sumarla al inventario
                </label>
                {toInventory && (
                  <>
                    <ItemPicker items={items} value={itemId} onChange={setItemId} />
                    <label>Cantidad comprada{itemId ? ` (en ${items.find((it: InventoryItem) => it.id === itemId)?.unit ?? ''})` : ''}
                      <NumberInput value={itemQty} onChange={setItemQty} decimals />
                    </label>
                    {itemId && Number(itemQty) > 0 && (
                      <small className="muted">Costo por {items.find((it: InventoryItem) => it.id === itemId)?.unit}: {formatCurrency(Math.round((r.amount_cop / Number(itemQty)) * 100) / 100)} · stock quedaría en {formatQuantity((items.find((it: InventoryItem) => it.id === itemId)?.current_stock ?? 0) + Number(itemQty), items.find((it: InventoryItem) => it.id === itemId)!.unit)}. No se registra como gasto aparte: cuenta como compra.</small>
                    )}
                  </>
                )}
                <button className="primary-button" type="button" disabled={busy || (toInventory && (!itemId || !(Number(itemQty) > 0)))}
                  onClick={() => void run(() => approveExpenseRequest(r.id, toInventory ? { itemId, quantity: Number(itemQty) } : undefined), toInventory ? 'Aprobado: la compra entró al inventario.' : 'Aprobado: quedó registrado como gasto.').then(() => setApproving(null))}>
                  Confirmar aprobación
                </button>
              </div>
            )}
            {canApprove && approving !== r.id && (rejecting === r.id ? (
              <div className="meal-actions">
                <input value={reason} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setReason(e.target.value)} placeholder="Motivo (opcional)" aria-label="Motivo" />
                <button className="outline-button" type="button" onClick={() => setRejecting(null)}>Cancelar</button>
                <button className="primary-button" type="button" disabled={busy} onClick={() => void run(() => rejectExpenseRequest(r.id, reason.trim()), 'Solicitud rechazada.').then(() => { setRejecting(null); setReason(''); })}>Rechazar</button>
              </div>
            ) : (
              <div className="meal-actions">
                <button className="primary-button" type="button" disabled={busy} onClick={() => { setApproving(approving === r.id ? null : r.id); const hasSuggestion = Boolean(r.suggested_item_id); setToInventory(hasSuggestion); setItemId(r.suggested_item_id ?? ''); setItemQty(r.suggested_quantity ? String(r.suggested_quantity) : ''); }}><Check size={16} /> Aprobar</button>
                <button className="outline-button" type="button" disabled={busy} onClick={() => { setRejecting(r.id); setReason(''); }}><X size={16} /> Rechazar</button>
              </div>
            ))}
          </article>
        ))}
      </section>

      <section className="meal-box">
        <h2>Historial (últimos 60 días)</h2>
        {history.length === 0 ? <p className="muted">Aún no hay solicitudes resueltas.</p> : (
          <ul className="meal-history">
            {history.map((r: ExpenseRequest) => (
              <li key={r.id}>
                <div><strong>{r.description} · {formatCurrency(r.amount_cop)}</strong>
                  <small>{when(r.requested_at)} · pidió {r.requested_by_name}{r.decided_by_name ? ` · ${statusLabel[r.status].toLowerCase()} por ${r.decided_by_name}` : ''}{r.reject_reason ? ` · motivo: ${r.reject_reason}` : ''}{r.item_name ? ` · entró al inventario: ${r.item_quantity} ${r.item_unit} de ${r.item_name}` : ''}</small></div>
                <span className={`meal-status ${r.status}`}>{statusLabel[r.status]}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
