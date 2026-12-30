import { useCallback, useEffect, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { NumberInput } from '@/components/NumberInput';
import { FormProblem } from '@/components/FormProblem';
import { formatCurrency } from '@/lib/format';
import {
  creditMethodLabels, fetchCreditableOrders, fetchCreditOverview, requestCreditCharge, fetchCreditStatement, registerCreditPayment, resolveCreditCharge, saveCreditCustomer, setCreditOwnerAccount,
  type CreditAccount, type CreditItem, type CreditMethod, type CreditPending, type CreditStatementRow, type CreditableOrder,
} from '@/lib/credit';
import '@/components/credit/credit.css';

const dateLabel = (iso: string): string => new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const itemsLabel = (items: CreditItem[]): string => items.map((i: CreditItem) => `${i.quantity} ${i.name}`).join(', ');

type CustomerDraft = { id: string | null; name: string; phone: string; note: string; active: boolean };

/** Pantalla para propietario y gerente: clientes con cuenta, saldos, autorizaciones y abonos. */
export function CreditView() {
  const [accounts, setAccounts] = useState<CreditAccount[]>([]);
  const [pending, setPending] = useState<CreditPending[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<CustomerDraft | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    const result = await fetchCreditOverview();
    setAccounts(result.accounts);
    setPending(result.pending);
    setError(result.error);
    setLoaded(true);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const totalOwed = accounts.reduce((sum: number, a: CreditAccount) => sum + a.balance_cop, 0);
  const openAccount = accounts.find((a: CreditAccount) => a.customer_id === openId) ?? null;

  const resolve = async (entryId: string, approve: boolean): Promise<void> => {
    setBusy(true);
    setError(null);
    const failure = await resolveCreditCharge(entryId, approve);
    setBusy(false);
    if (failure) setError(failure);
    await load();
  };

  const toggleOwner = async (account: CreditAccount): Promise<void> => {
    setBusy(true);
    setError(null);
    const failure = await setCreditOwnerAccount(account.customer_id, !account.is_owner_account);
    setBusy(false);
    if (failure) setError(failure);
    await load();
  };

  const saveCustomer = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!draft || draft.name.trim() === '' || busy) return;
    setBusy(true);
    setError(null);
    const failure = await saveCreditCustomer({ id: draft.id, name: draft.name, phone: draft.phone, note: draft.note, active: draft.active });
    setBusy(false);
    if (failure) { setError(failure); return; }
    setDraft(null);
    await load();
  };

  return (
    <div className="page-wrap credit-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Clientes · Cartera</p>
          <h1>Cuentas por cobrar</h1>
          <p className="muted">Consumos que los clientes pagan después. El inventario sale al consumir; el dinero se cuenta cuando abonan.</p>
        </div>
        <div className="page-heading-actions">
          <div className="credit-total"><span>Total por cobrar</span><strong>{formatCurrency(totalOwed)}</strong></div>
          <button className="primary-button" type="button" onClick={() => { setError(null); setDraft({ id: null, name: '', phone: '', note: '', active: true }); }}><Plus size={16} /> Nuevo cliente</button>
        </div>
      </div>

      {error && <p className="auth-feedback error" role="alert">{error}</p>}

      {draft && (
        <form className="credit-card credit-form" onSubmit={(e: React.FormEvent<HTMLFormElement>) => void saveCustomer(e)}>
          <h2>{draft.id ? 'Editar cliente' : 'Nuevo cliente con cuenta'}</h2>
          <label>Nombre<input value={draft.name} maxLength={80} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, name: e.target.value })} placeholder="Nombre del cliente o empresa" /></label>
          <label>Teléfono <span className="muted">(opcional)</span><input value={draft.phone} maxLength={30} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, phone: e.target.value })} /></label>
          <label>Nota <span className="muted">(opcional)</span><input value={draft.note} maxLength={200} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, note: e.target.value })} placeholder="Paga el último día del mes" /></label>
          <label className="credit-check"><input type="checkbox" checked={draft.active} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, active: e.target.checked })} /> Se le puede cargar cuenta</label>
          <FormProblem message={draft.name.trim() === '' ? 'Escribe el nombre del cliente.' : null} />
          <div className="credit-actions">
            <button className="outline-button" type="button" onClick={() => setDraft(null)} disabled={busy}>Cancelar</button>
            <button className="primary-button" type="submit" disabled={busy || draft.name.trim() === ''}>Guardar cliente</button>
          </div>
        </form>
      )}

      {pending.length > 0 && (
        <section className="credit-card">
          <h2>Por autorizar ({pending.length})</h2>
          <ul className="credit-pending">
            {pending.map((p: CreditPending) => (
              <li key={p.entry_id}>
                <div className="credit-pending-main">
                  <strong>{p.customer_name} · {formatCurrency(p.amount_cop)}</strong>
                  <small>Pedido #{p.order_number}{p.table_name ? ` · ${p.table_name}` : ''} · pidió {p.requested_by_name} · {dateLabel(p.created_at)}</small>
                  <small>{itemsLabel(p.items)}</small>
                  {p.note && <small>Nota: {p.note}</small>}
                </div>
                <div className="credit-actions">
                  <button className="outline-button" type="button" disabled={busy} onClick={() => void resolve(p.entry_id, false)}><X size={14} /> Rechazar</button>
                  <button className="primary-button" type="button" disabled={busy} onClick={() => void resolve(p.entry_id, true)}><Check size={14} /> Autorizar</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="credit-card">
        <h2>Clientes</h2>
        {loaded && accounts.length === 0 && !error && <p className="muted">Todavía no hay clientes con cuenta. Crea el primero con "Nuevo cliente".</p>}
        {accounts.length > 0 && (
          <div className="credit-table-wrap">
            <table className="credit-table">
              <thead><tr><th>Cliente</th><th>Cargado</th><th>Abonado</th><th>Saldo</th><th>Último movimiento</th><th /></tr></thead>
              <tbody>
                {accounts.map((a: CreditAccount) => (
                  <tr key={a.customer_id} className={a.is_active ? '' : 'credit-off'}>
                    <td><strong>{a.name}</strong>{!a.is_active && <small> · inactivo</small>}{a.is_owner_account && <small> · cuenta de propietario</small>}{a.note && <small className="credit-note">{a.note}</small>}</td>
                    <td>{formatCurrency(a.charged_cop)}</td>
                    <td>{formatCurrency(a.paid_cop)}</td>
                    <td className={a.balance_cop > 0 ? 'credit-owed' : ''}><b>{formatCurrency(a.balance_cop)}</b></td>
                    <td>{a.last_activity ? dateLabel(a.last_activity) : '—'}</td>
                    <td><button className="outline-button" type="button" onClick={() => setOpenId(openId === a.customer_id ? null : a.customer_id)}>{openId === a.customer_id ? 'Cerrar' : 'Ver cuenta'}</button>{' '}
                      <button className="outline-button" type="button" disabled={busy} title="El encargado de turno solo puede cargar a las cuentas de propietario" onClick={() => void toggleOwner(a)}>{a.is_owner_account ? 'Quitar de propietario' : 'Es de propietario'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {openAccount && (
        <Statement
          key={openAccount.customer_id}
          account={openAccount}
          onEdit={() => setDraft({ id: openAccount.customer_id, name: openAccount.name, phone: openAccount.phone ?? '', note: openAccount.note ?? '', active: openAccount.is_active })}
          onChanged={load}
        />
      )}
    </div>
  );
}

function Statement({ account, onEdit, onChanged }: { account: CreditAccount; onEdit: () => void; onChanged: () => Promise<void> }) {
  const [rows, setRows] = useState<CreditStatementRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<CreditMethod>('cash');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [creditable, setCreditable] = useState<CreditableOrder[]>([]);

  const chargeOrder = async (orderId: string): Promise<void> => {
    setBusy(true);
    setError(null);
    const result = await requestCreditCharge(orderId, account.customer_id, '');
    setBusy(false);
    if (result.error) { setError(result.error); return; }
    await onChanged();
    await loadRows();
  };

  const loadRows = useCallback(async (): Promise<void> => {
    const result = await fetchCreditStatement(account.customer_id);
    setRows(result.rows);
    setError(result.error);
    const orders = await fetchCreditableOrders();
    setCreditable(orders.orders);
  }, [account.customer_id]);
  useEffect(() => { void loadRows(); }, [loadRows, account.balance_cop]);

  const value = Number(amount);
  const needsRef = method === 'bre_b' || method === 'transfer';
  const problem = account.balance_cop <= 0 ? 'Este cliente no tiene saldo por cobrar.'
    : amount.trim() === '' || !(value > 0) ? 'Escribe el valor del abono.'
    : value > account.balance_cop ? `El abono no puede ser mayor al saldo (${formatCurrency(account.balance_cop)}).`
    : needsRef && reference.trim() === '' ? 'Escribe la referencia de la transferencia.'
    : null;

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (problem || busy) return;
    setBusy(true);
    setError(null);
    const failure = await registerCreditPayment({ customerId: account.customer_id, amount: value, method, reference, note });
    setBusy(false);
    if (failure) { setError(failure); return; }
    setAmount(''); setReference(''); setNote('');
    await onChanged();
    await loadRows();
  };

  return (
    <section className="credit-card credit-statement">
      <div className="credit-statement-head">
        <div><p className="eyebrow">Estado de cuenta</p><h2>{account.name}</h2></div>
        <div className="credit-actions"><strong className="credit-owed">Saldo {formatCurrency(account.balance_cop)}</strong><button className="outline-button" type="button" onClick={onEdit}>Editar cliente</button></div>
      </div>
      {error && <p className="auth-feedback error" role="alert">{error}</p>}

      <form className="credit-payment" onSubmit={(e: React.FormEvent<HTMLFormElement>) => void submit(e)}>
        <h3>Registrar abono</h3>
        <div className="credit-payment-grid">
          <label>Valor (COP)<NumberInput value={amount} onChange={setAmount} placeholder="50000" /></label>
          <label>Método
            <select value={method} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setMethod(e.target.value as CreditMethod)}>
              {(Object.keys(creditMethodLabels) as CreditMethod[]).map((m: CreditMethod) => <option key={m} value={m}>{creditMethodLabels[m]}</option>)}
            </select>
          </label>
          {needsRef && <label>Referencia<input value={reference} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setReference(e.target.value)} placeholder="Número del banco" /></label>}
          <label>Nota <span className="muted">(opcional)</span><input value={note} maxLength={200} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNote(e.target.value)} /></label>
        </div>
        <FormProblem message={problem} />
        <div className="credit-actions"><button className="primary-button" type="submit" disabled={Boolean(problem) || busy}>{busy ? 'Guardando…' : 'Registrar abono'}</button></div>
      </form>

      <div className="credit-payment">
        <h3>Cargar un pedido a esta cuenta</h3>
        <p className="muted">Pedidos ya enviados a cocina que todavía no se han cobrado. Al cargarlos suman al saldo de {account.name}.</p>
        {creditable.length === 0 && <p className="muted">No hay pedidos pendientes de cobro para cargar.</p>}
        <ul className="credit-rows">
          {creditable.map((o: CreditableOrder) => (
            <li key={o.order_id}>
              <div>
                <strong>Pedido #{o.order_number} · {o.table_name ?? (o.order_type === 'takeaway' ? 'Para llevar' : o.guest_name ?? 'Sin mesa')}</strong>
                <small>{dateLabel(o.created_at)} · {o.status === 'completed' ? 'entregado' : 'en cocina'}</small>
                <small>{itemsLabel(o.items)}</small>
              </div>
              <div className="credit-actions">
                <b>{formatCurrency(o.total_cop)}</b>
                <button className="primary-button" type="button" disabled={busy} onClick={() => void chargeOrder(o.order_id)}>Cargar a {account.name}</button>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <h3>Movimientos</h3>
      {rows.length === 0 && !error && <p className="muted">Todavía no hay movimientos.</p>}
      <ul className="credit-rows">
        {rows.map((r: CreditStatementRow) => (
          <li key={r.entry_id} className={r.kind}>
            <div>
              <strong>{r.kind === 'charge' ? `Consumo · pedido #${r.order_number}${r.table_name ? ` · ${r.table_name}` : ''}` : `Abono · ${r.method ? creditMethodLabels[r.method] : ''}`}</strong>
              <small>{dateLabel(r.created_at)} · {r.recorded_by_name}{r.reference ? ` · ref. ${r.reference}` : ''}</small>
              {r.kind === 'charge' && r.items.length > 0 && <small>{itemsLabel(r.items)}</small>}
              {r.note && <small>Nota: {r.note}</small>}
            </div>
            <b>{r.kind === 'charge' ? '+' : '−'}{formatCurrency(r.amount_cop)}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}
