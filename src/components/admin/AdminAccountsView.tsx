import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, Save, Trash2, X } from 'lucide-react';
import { NumberInput } from '@/components/NumberInput';
import { formatCurrency } from '@/lib/format';
import { paymentMethodLabels } from '@/lib/tableAccount';
import {
  addItem, deleteOrder, deletePayment, deleteTable, fetchAdminOrders, fetchAdminTables, fetchCatalog, moveOrder, orderStatusLabels,
  removeItem, saveTable, fetchAccountHealth, healthKindLabels, type AccountHealthRow, savePayment, setOrderStatus, tableStatusLabels, updateItem,
  type AdminItem, type AdminOrder, type AdminPayment, type AdminTable, type CatalogItem,
} from '@/lib/adminAccounts';
import '@/components/salon/account.css';
import './admin.css';

const when = (iso: string): string => new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });
const paidOf = (o: AdminOrder): number => o.nexora_payments.reduce((sum: number, p: AdminPayment) => sum + p.amount_cop, 0);
const whereOf = (o: AdminOrder): string => o.nexora_tables?.name ? (/^mesa\b/i.test(o.nexora_tables.name) ? o.nexora_tables.name : `Mesa ${o.nexora_tables.name}`) : o.guest_name ? o.guest_name : o.order_type === 'delivery' ? 'Domicilio' : o.order_type === 'takeaway' ? 'Para llevar' : 'Sin mesa';

/** Para propietario y gerente: corregir mesas y cuentas (productos, pagos, mesa, estado) y borrar cuentas. Todo queda en el registro de cambios. */
export function AdminAccountsView() {
  const [tab, setTab] = useState<'cuentas' | 'mesas' | 'revision'>('cuentas');
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [tables, setTables] = useState<AdminTable[]>([]);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [days, setDays] = useState(7);
  const [stateFilter, setStateFilter] = useState<'todas' | 'abiertas' | 'cerradas'>('todas');
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [health, setHealth] = useState<AccountHealthRow[]>([]);
  const [healthError, setHealthError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    const [o, t, h] = await Promise.all([fetchAdminOrders(days), fetchAdminTables(), fetchAccountHealth()]);
    setHealth(h.rows);
    setHealthError(h.error);
    setError(o.error ?? t.error);
    setOrders(o.orders);
    setTables(t.tables);
  }, [days]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void fetchCatalog().then(setCatalog); }, []);

  const shown = useMemo(() => orders.filter((o: AdminOrder) => {
    const closed = o.payment_status === 'paid' || o.status === 'cancelled';
    if (stateFilter === 'abiertas' && closed) return false;
    if (stateFilter === 'cerradas' && !closed) return false;
    const q = search.trim().toLowerCase().replace('#', '');
    if (!q) return true;
    return String(o.order_number) === q || whereOf(o).toLowerCase().includes(q) || o.nexora_order_items.some((i: AdminItem) => i.product_name.toLowerCase().includes(q));
  }), [orders, stateFilter, search]);

  const selected = orders.find((o: AdminOrder) => o.id === selectedId) ?? null;

  return (
    <div className="page-wrap">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Administración</p>
          <h1>Mesas y cuentas</h1>
          <p className="muted">Corrige lo que se hizo mal en caja o salón. Cada cambio queda registrado con quién lo hizo y cómo estaba antes.</p>
        </div>
        <button className="outline-button" type="button" onClick={() => void load()}><RefreshCw size={15} /> Actualizar</button>
      </div>
      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      <div className="admin-tabs" role="tablist">
        <button type="button" className={tab === 'cuentas' ? 'selected' : ''} onClick={() => setTab('cuentas')}>Cuentas</button>
        <button type="button" className={tab === 'mesas' ? 'selected' : ''} onClick={() => setTab('mesas')}>Mesas</button>
        <button type="button" className={tab === 'revision' ? 'selected' : ''} onClick={() => setTab('revision')}>Revisión{health.length > 0 ? ` (${health.length})` : ''}</button>
      </div>

      {tab === 'cuentas' && (
        <>
          <div className="admin-filters">
            <select value={days} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setDays(Number(e.target.value))} aria-label="Periodo">
              <option value={1}>Hoy y ayer</option><option value={7}>Últimos 7 días</option><option value={30}>Últimos 30 días</option><option value={90}>Últimos 90 días</option>
            </select>
            <select value={stateFilter} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setStateFilter(e.target.value as typeof stateFilter)} aria-label="Estado de la cuenta">
              <option value="todas">Todas</option><option value="abiertas">Abiertas (sin cerrar)</option><option value="cerradas">Cerradas o canceladas</option>
            </select>
            <input value={search} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)} placeholder="# pedido, mesa, cliente o producto" aria-label="Buscar" />
          </div>
          {shown.length === 0 ? <p className="account-empty">No hay cuentas con ese filtro.</p> : (
            <div className="admin-list">
              {shown.map((o: AdminOrder) => {
                const paid = paidOf(o);
                const diff = o.total_cop - paid;
                return (
                  <button key={o.id} type="button" className="admin-row" onClick={() => setSelectedId(o.id)}>
                    <span>
                      <strong>#{o.order_number} · {whereOf(o)}</strong>
                      <small>{orderStatusLabels[o.status] ?? o.status} · {when(o.created_at)} · {o.nexora_order_items.map((i: AdminItem) => `${i.quantity}× ${i.product_name}`).join(', ')}</small>
                    </span>
                    <span className="admin-amount">
                      <strong>{formatCurrency(o.total_cop)}</strong>
                      <small className={diff !== 0 && o.credit_status !== 'approved' && o.status !== 'cancelled' && o.payment_status === 'paid' ? 'admin-warn' : ''}>
                        cobrado {formatCurrency(paid)}{diff !== 0 && o.payment_status === 'paid' && o.credit_status !== 'approved' ? ` · diferencia ${formatCurrency(diff)}` : ''}
                      </small>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab === 'revision' && (
        <div className="admin-list">
          <p className="muted">Cuentas de los últimos 60 días que no cuadran o tienen algo raro. Toca una para corregirla.</p>
          {healthError && <p className="auth-feedback error" role="alert">{healthError}</p>}
          {!healthError && health.length === 0 && <p className="account-empty">Todo cuadra. No hay cuentas por revisar.</p>}
          {health.map((h: AccountHealthRow) => (
            <button key={`${h.order_id}-${h.kind}`} type="button" className="admin-row" onClick={() => { setTab('cuentas'); setDays(90); setStateFilter('todas'); setSearch(String(h.order_number)); setSelectedId(h.order_id); }}>
              <span><strong>#{h.order_number} · {healthKindLabels[h.kind] ?? h.kind}</strong><small>{h.detail} · {when(h.created_at)}</small></span>
              <span className="admin-amount"><strong>{formatCurrency(h.total_cop)}</strong><small className="admin-warn">cobrado {formatCurrency(h.paid_cop)}</small></span>
            </button>
          ))}
        </div>
      )}

      {tab === 'mesas' && <TablesAdmin tables={tables} onChanged={load} />}

      {selected && <OrderEditor order={selected} tables={tables} catalog={catalog} onChanged={load} onClose={() => setSelectedId(null)} />}
    </div>
  );
}

function TablesAdmin({ tables, onChanged }: { tables: AdminTable[]; onChanged: () => Promise<void> }) {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ name: '', seats: '4', zone: 'Salón' });

  const run = async (task: () => Promise<string | null>, ok: string): Promise<void> => {
    setBusy(true); setError(null); setMessage(null);
    const failure = await task();
    setBusy(false);
    if (failure) { setError(failure); return; }
    setMessage(ok);
    await onChanged();
  };

  return (
    <section>
      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {message && <p className="auth-feedback success" role="status">{message}</p>}
      <h3>Nueva mesa</h3>
      <div className="admin-table-form">
        <label>Nombre<input value={draft.name} maxLength={60} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, name: e.target.value })} placeholder="Ej. Mesa 7" /></label>
        <label>Puestos<NumberInput value={draft.seats} onChange={(v: string) => setDraft({ ...draft, seats: v })} /></label>
        <label>Zona<input value={draft.zone} maxLength={60} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, zone: e.target.value })} /></label>
        <button className="primary-button" type="button" disabled={busy || !draft.name.trim() || !(Number(draft.seats) >= 1)}
          onClick={() => void run(() => saveTable({ id: null, name: draft.name.trim(), seats: Number(draft.seats), zone: draft.zone, status: 'free', active: true }), 'Mesa creada.').then(() => setDraft({ name: '', seats: '4', zone: 'Salón' }))}><Plus size={15} /> Crear</button>
      </div>
      <h3>Mesas</h3>
      {tables.length === 0 && <p className="account-empty">Aún no hay mesas.</p>}
      {tables.map((t: AdminTable) => <TableRow key={t.id} table={t} busy={busy} onSave={(next) => run(() => saveTable({ id: t.id, ...next }), 'Mesa guardada.')} onDelete={() => { if (window.confirm(`¿Borrar la mesa "${t.name}"? Solo se puede si nunca tuvo cuentas.`)) void run(() => deleteTable(t.id), 'Mesa borrada.'); }} />)}
    </section>
  );
}

function TableRow({ table, busy, onSave, onDelete }: {
  table: AdminTable; busy: boolean;
  onSave: (next: { name: string; seats: number; zone: string; status: AdminTable['status']; active: boolean }) => Promise<void>; onDelete: () => void;
}) {
  const [name, setName] = useState(table.name);
  const [seats, setSeats] = useState(String(table.seats));
  const [zone, setZone] = useState(table.zone);
  const [status, setStatus] = useState<AdminTable['status']>(table.status);
  const [active, setActive] = useState(table.is_active);
  const dirty = name !== table.name || Number(seats) !== table.seats || zone !== table.zone || status !== table.status || active !== table.is_active;
  return (
    <div className="admin-table-form" style={table.is_active ? undefined : { opacity: 0.6 }}>
      <label>Nombre<input value={name} maxLength={60} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)} /></label>
      <label>Puestos<NumberInput value={seats} onChange={setSeats} /></label>
      <label>Zona<input value={zone} maxLength={60} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setZone(e.target.value)} /></label>
      <label>Estado
        <select value={status} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setStatus(e.target.value as AdminTable['status'])}>
          {Object.entries(tableStatusLabels).map(([value, label]: [string, string]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={active} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setActive(e.target.checked)} style={{ width: 'auto' }} /> Activa</label>
      <div className="admin-actions">
        <button className="primary-button" type="button" disabled={busy || !dirty || !name.trim() || !(Number(seats) >= 1)} onClick={() => void onSave({ name: name.trim(), seats: Number(seats), zone, status, active })}><Save size={14} /> Guardar</button>
        <button className="outline-button admin-danger" type="button" disabled={busy} onClick={onDelete} aria-label={`Borrar ${table.name}`}><Trash2 size={14} /></button>
      </div>
    </div>
  );
}

function OrderEditor({ order, tables, catalog, onChanged, onClose }: { order: AdminOrder; tables: AdminTable[]; catalog: CatalogItem[]; onChanged: () => Promise<void>; onClose: () => void }) {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [moveTo, setMoveTo] = useState(order.table_id ?? '');
  const [newStatus, setNewStatus] = useState(order.status);
  const [reopen, setReopen] = useState(false);
  const [newProduct, setNewProduct] = useState('');
  const [newQty, setNewQty] = useState('1');
  const [newPrice, setNewPrice] = useState('');
  const [payDraft, setPayDraft] = useState({ method: 'cash', amount: '', reference: '' });
  const [deleteText, setDeleteText] = useState('');

  const run = async (task: () => Promise<string | null>, ok: string): Promise<boolean> => {
    setBusy(true); setError(null); setMessage(null);
    const failure = await task();
    setBusy(false);
    if (failure) { setError(failure); return false; }
    setMessage(ok);
    await onChanged();
    return true;
  };

  const paid = paidOf(order);
  const diff = order.total_cop - paid;

  return (
    <div className="account-layer">
      <button className="account-backdrop" type="button" aria-label="Cerrar" onClick={onClose} />
      <aside className="account-drawer" role="dialog" aria-modal="true" aria-label={`Cuenta #${order.order_number}`}>
        <header className="account-header">
          <div>
            <p className="eyebrow">Corregir cuenta</p>
            <h2>#{order.order_number} · {whereOf(order)}</h2>
            <p className="muted">{orderStatusLabels[order.status] ?? order.status} · {order.payment_status === 'paid' ? 'cerrada/pagada' : 'sin cerrar'} · {when(order.created_at)}</p>
          </div>
          <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose}><X size={17} /></button>
        </header>
        <div className="account-body">
          {error && <p className="auth-feedback error" role="alert">{error}</p>}
          {message && <p className="auth-feedback success" role="status">{message}</p>}

          <section className="account-section">
            <h3>Mesa y estado</h3>
            <div className="admin-inline">
              <select value={moveTo} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setMoveTo(e.target.value)} aria-label="Mesa">
                <option value="">Sin mesa</option>
                {tables.filter((t: AdminTable) => t.is_active || t.id === order.table_id).map((t: AdminTable) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <button className="outline-button" type="button" disabled={busy || moveTo === (order.table_id ?? '')} onClick={() => void run(() => moveOrder(order.id, moveTo || null), 'Cuenta movida de mesa.')}>Mover a esa mesa</button>
            </div>
            <div className="admin-inline">
              <select value={newStatus} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setNewStatus(e.target.value)} aria-label="Estado de la cuenta">
                {Object.entries(orderStatusLabels).filter(([v]: [string, string]) => v !== 'pending_payment' || order.status === 'pending_payment').map(([value, label]: [string, string]) => <option key={value} value={value} disabled={value === 'pending_payment'}>{label}</option>)}
              </select>
              {order.payment_status === 'paid' && (
                <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={reopen} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setReopen(e.target.checked)} style={{ width: 'auto' }} /> Reabrir la cuenta (volver a "sin cerrar" y ocupar la mesa)</label>
              )}
              <button className="outline-button" type="button" disabled={busy || (newStatus === order.status && !reopen)} onClick={() => void run(() => setOrderStatus(order.id, newStatus, reopen), 'Estado actualizado (el inventario se rehízo).')}>Cambiar estado</button>
            </div>
          </section>

          <section className="account-section">
            <h3>Productos</h3>
            {order.nexora_order_items.map((item: AdminItem) => <ItemRow key={item.id} item={item} busy={busy}
              onSave={(q: number, p: number) => run(() => updateItem(item.id, q, p), 'Producto actualizado.')}
              onRemove={() => { if (window.confirm(`¿Quitar "${item.product_name}" de la cuenta?`)) void run(() => removeItem(item.id), 'Producto quitado.'); }} />)}
            <div className="admin-edit-grid">
              <select value={newProduct} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => { setNewProduct(e.target.value); const p = catalog.find((c: CatalogItem) => c.id === e.target.value); setNewPrice(p ? String(p.price_cop) : ''); }} aria-label="Producto a agregar">
                <option value="">Agregar producto...</option>
                {catalog.map((c: CatalogItem) => <option key={c.id} value={c.id}>{c.name} · {formatCurrency(c.price_cop)}</option>)}
              </select>
              <NumberInput value={newQty} onChange={setNewQty} aria-label="Cantidad" />
              <NumberInput value={newPrice} onChange={setNewPrice} aria-label="Precio unitario" />
              <button className="outline-button" type="button" disabled={busy || !newProduct || !(Number(newQty) >= 1)} onClick={() => void run(() => addItem(order.id, newProduct, Number(newQty), newPrice === '' ? null : Number(newPrice)), 'Producto agregado.').then((ok) => { if (ok) { setNewProduct(''); setNewQty('1'); setNewPrice(''); } })}><Plus size={14} /></button>
            </div>
          </section>

          <section className="account-section">
            <h3>Pagos</h3>
            <div className="admin-sum">
              <span>Total de la cuenta <strong>{formatCurrency(order.total_cop)}</strong></span>
              <span>Cobrado <strong>{formatCurrency(paid)}</strong></span>
              <span className={diff === 0 ? 'admin-ok' : 'admin-warn'}>{diff === 0 ? 'Cuadra' : diff > 0 ? `Falta ${formatCurrency(diff)}` : `Sobran ${formatCurrency(-diff)}`}</span>
            </div>
            {order.nexora_payments.map((p: AdminPayment) => <PaymentRow key={p.id} payment={p} busy={busy}
              onSave={(next) => run(() => savePayment({ id: p.id, orderId: order.id, ...next }), 'Pago actualizado.')}
              onRemove={() => { if (window.confirm(`¿Quitar el pago de ${formatCurrency(p.amount_cop)} (${paymentMethodLabels[p.method]})?`)) void run(() => deletePayment(p.id), 'Pago quitado.'); }} />)}
            <div className="admin-edit-grid payments">
              <select value={payDraft.method} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setPayDraft({ ...payDraft, method: e.target.value })} aria-label="Medio del nuevo pago">
                {Object.entries(paymentMethodLabels).map(([value, label]: [string, string]) => <option key={value} value={value}>{label}</option>)}
              </select>
              <NumberInput value={payDraft.amount} onChange={(v: string) => setPayDraft({ ...payDraft, amount: v })} aria-label="Valor del nuevo pago" placeholder={diff > 0 ? String(diff) : 'Valor'} />
              <input value={payDraft.reference} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPayDraft({ ...payDraft, reference: e.target.value })} placeholder="Referencia (Bre-B)" aria-label="Referencia" />
              <button className="outline-button" type="button" disabled={busy || !(Number(payDraft.amount) > 0)} onClick={() => void run(() => savePayment({ id: null, orderId: order.id, method: payDraft.method, amount: Number(payDraft.amount), reference: payDraft.reference, status: 'paid' }), 'Pago agregado.').then((ok) => { if (ok) setPayDraft({ method: 'cash', amount: '', reference: '' }); })}><Plus size={14} /></button>
            </div>
          </section>

          <section className="account-section">
            <h3>Borrar la cuenta</h3>
            <p className="muted">Borra la cuenta, sus productos, pagos y descuentos de inventario (el inventario se devuelve). Queda una copia completa en el registro de cambios. Escribe BORRAR para confirmar.</p>
            <div className="admin-inline">
              <input value={deleteText} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDeleteText(e.target.value)} placeholder="BORRAR" aria-label="Escribe BORRAR" />
              <button className="outline-button admin-danger" type="button" disabled={busy || deleteText.trim().toUpperCase() !== 'BORRAR'} onClick={() => void run(() => deleteOrder(order.id), 'Cuenta borrada.').then((ok) => { if (ok) onClose(); })}><Trash2 size={14} /> Borrar la cuenta #{order.order_number}</button>
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}

function ItemRow({ item, busy, onSave, onRemove }: { item: AdminItem; busy: boolean; onSave: (q: number, p: number) => Promise<boolean>; onRemove: () => void }) {
  const [qty, setQty] = useState(String(item.quantity));
  const [price, setPrice] = useState(String(item.unit_price_cop));
  const dirty = Number(qty) !== item.quantity || Number(price) !== item.unit_price_cop;
  return (
    <div className="admin-edit-grid">
      <span className="admin-name">{item.product_name}</span>
      <NumberInput value={qty} onChange={setQty} aria-label={`Cantidad de ${item.product_name}`} />
      <NumberInput value={price} onChange={setPrice} aria-label={`Precio de ${item.product_name}`} />
      <span className="admin-actions">
        <button className="primary-button" type="button" disabled={busy || !dirty || !(Number(qty) >= 1)} onClick={() => void onSave(Number(qty), Number(price))} aria-label="Guardar producto"><Save size={14} /></button>
        <button className="outline-button admin-danger" type="button" disabled={busy} onClick={onRemove} aria-label={`Quitar ${item.product_name}`}><Trash2 size={14} /></button>
      </span>
    </div>
  );
}

function PaymentRow({ payment, busy, onSave, onRemove }: {
  payment: AdminPayment; busy: boolean;
  onSave: (next: { method: string; amount: number; reference: string; status: string }) => Promise<boolean>; onRemove: () => void;
}) {
  const [method, setMethod] = useState<string>(payment.method);
  const [amount, setAmount] = useState(String(payment.amount_cop));
  const [reference, setReference] = useState(payment.reference ?? '');
  const dirty = method !== payment.method || Number(amount) !== payment.amount_cop || reference !== (payment.reference ?? '');
  return (
    <div className="admin-edit-grid payments">
      <select value={method} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setMethod(e.target.value)} aria-label="Medio de pago">
        {Object.entries(paymentMethodLabels).map(([value, label]: [string, string]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <NumberInput value={amount} onChange={setAmount} aria-label="Valor del pago" />
      <input value={reference} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setReference(e.target.value)} placeholder="Referencia" aria-label="Referencia" />
      <span className="admin-actions">
        <button className="primary-button" type="button" disabled={busy || !dirty || !(Number(amount) > 0)} onClick={() => void onSave({ method, amount: Number(amount), reference, status: 'paid' })} aria-label="Guardar pago"><Save size={14} /></button>
        <button className="outline-button admin-danger" type="button" disabled={busy} onClick={onRemove} aria-label="Quitar pago"><Trash2 size={14} /></button>
      </span>
    </div>
  );
}
