import { useEffect, useState } from 'react';
import { Users, CheckCircle2, Minus, Plus, Trash2, Wallet, X } from 'lucide-react';
import '@/components/salon/account.css';
import { AccountProductPicker } from '@/components/salon/AccountProductPicker';
import { PaymentPlanDialog, type PlanLine } from '@/components/payments/PaymentPlanDialog';
import { registerPaymentsBatch, sendToKitchenWithPayments, type PaymentRowInput } from '@/lib/payments';
import { CreditChargeDialog } from '@/components/salon/CreditChargeDialog';
import { cancelCreditRequest, fetchCreditCustomersBasic, requestCreditCharge, type CreditCustomerBasic } from '@/lib/credit';
import { formatCurrency } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { CouponField } from '@/components/coupons/CouponField';
import { OrderCustomerBox } from '@/components/loyalty/OrderCustomerBox';
import { applyCoupon, removeCoupon } from '@/lib/coupons';
import { fetchOpenTableAccount, paymentMethodLabels, userFacingError, type AccountPayment, type TableAccount } from '@/lib/tableAccount';

const accountStatusLabels: Record<string, string> = {
  draft: 'Borrador sin enviar',
  submitted: 'Enviada a cocina',
  accepted: 'En preparación',
  ready: 'Lista para entregar',
  completed: 'Entregada',
};

type TableAccountPanelProps = {
  tableId: string;
  tableName: string;
  onClose: () => void;
  onChanged: () => void;
  /** Cajero, mesero, gerente o propietario pueden pedir el cargo a un cliente. */
  canCharge?: boolean;
  isManager?: boolean;
};

export function TableAccountPanel({ tableId, tableName, onClose, onChanged, canCharge: canChargeToCustomer = false, isManager = false }: TableAccountPanelProps) {
  const [account, setAccount] = useState<TableAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [sendPayOpen, setSendPayOpen] = useState(false);
  const [creditOpen, setCreditOpen] = useState(false);
  const [creditName, setCreditName] = useState<string | null>(null);
  const [creditCustomers, setCreditCustomers] = useState<CreditCustomerBasic[]>([]);
  const [sendCustomerId, setSendCustomerId] = useState('');

  useEffect(() => {
    if (!canChargeToCustomer) return;
    void fetchCreditCustomersBasic().then((result) => setCreditCustomers(result.customers));
  }, [canChargeToCustomer]);

  const loadAccount = async (): Promise<void> => {
    const result = await fetchOpenTableAccount(tableId);
    setLoadError(result.error);
    setAccount(result.account);
    setLoading(false);
  };

  useEffect(() => { void loadAccount(); }, [tableId]);

  const creditCustomerId = account?.credit_customer_id ?? null;
  useEffect(() => {
    if (!creditCustomerId) { setCreditName(null); return; }
    void fetchCreditCustomersBasic().then((result) => setCreditName(result.customers.find((c) => c.customer_id === creditCustomerId)?.name ?? null));
  }, [creditCustomerId]);

  const runAction = async (rpcName: string, params: Record<string, unknown>, successMessage: string | null): Promise<string | null> => {
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.rpc(rpcName, params);
    setBusy(false);
    if (error) {
      const text = userFacingError(error);
      setMessage(text);
      return text;
    }
    setMessage(successMessage);
    onChanged();
    await loadAccount();
    return null;
  };

  const registeredTotal = account?.payments.reduce((sum: number, payment: AccountPayment) => sum + payment.amount_cop, 0) ?? 0;
  const balance = (account?.total_cop ?? 0) - registeredTotal;
  const hasPending = account?.payments.some((payment: AccountPayment) => payment.status === 'pending') ?? false;
  const isDraft = account?.status === 'draft';
  const canCharge = !!account && !isDraft && account.lines.length > 0 && balance > 0;
  const onCredit = account?.credit_status === 'approved';
  const creditPending = account?.credit_status === 'pending';
  const canClose = !!account && account.status === 'completed' && (balance === 0 || onCredit) && !hasPending && !creditPending;
  const hasCoupon = !!account && account.coupon_code !== null;
  const canEditCoupon = !!account && account.lines.length > 0 && account.payments.length === 0 && account.credit_status === null;
  const applyAccountCoupon = async (code: string): Promise<string | null> => {
    if (!account) return 'La cuenta ya no está disponible.';
    const result = await applyCoupon(account.id, code);
    if (result.error) return result.error;
    setMessage('Cupón aplicado.');
    onChanged();
    await loadAccount();
    return null;
  };
  const removeAccountCoupon = async (): Promise<string | null> => {
    if (!account) return 'La cuenta ya no está disponible.';
    const failure = await removeCoupon(account.id);
    if (failure) return failure;
    setMessage('Cupón quitado.');
    onChanged();
    await loadAccount();
    return null;
  };
  const canOfferCredit = canChargeToCustomer && !!account && !isDraft && account.lines.length > 0 && account.payments.length === 0 && account.credit_status === null;

  const addItems = (items: { product_id: string; quantity: number; choices?: string[] }[]): Promise<string | null> => {
    if (!account) return Promise.resolve('La cuenta ya no está disponible.');
    return runAction('add_nexora_table_order_items', { order_id_input: account.id, items }, 'Productos agregados a la cuenta.');
  };

  const planLines = (): PlanLine[] => (account?.lines ?? []).map((line) => ({
    id: line.id, name: line.product_name, quantity: line.quantity, unitPrice: line.unit_price_cop,
    covered: (account?.payments ?? []).reduce((sum: number, payment: AccountPayment) => sum + (payment.nexora_payment_items ?? []).filter((i) => i.order_item_id === line.id).reduce((s: number, i) => s + i.quantity, 0), 0),
  }));

  const registerRows = async (rows: PaymentRowInput[]): Promise<string | null> => {
    if (!account) return 'La cuenta ya no está disponible.';
    const failure = await registerPaymentsBatch(account.id, rows);
    if (failure) return failure;
    setMessage(rows.length === 1 ? 'Pago registrado.' : 'Pagos registrados.');
    onChanged();
    await loadAccount();
    return null;
  };

  const sendWithPayments = async (rows: PaymentRowInput[]): Promise<string | null> => {
    if (!account) return 'La cuenta ya no está disponible.';
    const failure = await sendToKitchenWithPayments(account.id, rows);
    if (failure) return failure;
    setMessage(rows.length > 0 ? 'Cuenta enviada a cocina y pagos registrados.' : 'Cuenta enviada a cocina.');
    onChanged();
    await loadAccount();
    return null;
  };

  const confirmPayment = (paymentId: string, reference: string): Promise<string | null> =>
    runAction('confirm_nexora_bre_b_payment', { payment_id_input: paymentId, reference_input: reference }, 'Pago Bre-B confirmado.');

  const sendToKitchen = (): void => {
    if (!account) return;
    if (sendCustomerId) {
      const customerName = creditCustomers.find((c: CreditCustomerBasic) => c.customer_id === sendCustomerId)?.name ?? 'el cliente';
      void runAction('send_nexora_order_to_kitchen_on_credit', { order_id_input: account.id, customer_id_input: sendCustomerId, note_input: null },
        isManager ? `Cuenta enviada a cocina y cargada a ${customerName}.` : `Cuenta enviada a cocina a nombre de ${customerName}. Un propietario o gerente debe autorizar el cargo.`);
      setSendCustomerId('');
      return;
    }
    void runAction('advance_nexora_order_status', { order_id_input: account.id }, 'Cuenta enviada a cocina.');
  };

  const removeLine = (lineId: string): void => {
    void runAction('remove_nexora_order_item', { item_id_input: lineId }, null);
  };

  const cancelAccount = async (): Promise<void> => {
    if (!account) return;
    const error = await runAction('cancel_nexora_table_order', { order_id_input: account.id }, null);
    if (!error) onClose();
  };

  const chargeToCustomer = async (customerId: string, note: string): Promise<string | null> => {
    if (!account) return 'La cuenta ya no está disponible.';
    const result = await requestCreditCharge(account.id, customerId, note);
    if (result.error) return result.error;
    setMessage(result.status === 'approved' ? 'Cuenta cargada al cliente.' : 'Solicitud enviada. Un propietario o gerente debe autorizarla.');
    onChanged();
    await loadAccount();
    return null;
  };

  const cancelCredit = async (): Promise<void> => {
    if (!account) return;
    setBusy(true);
    const failure = await cancelCreditRequest(account.id);
    setBusy(false);
    setMessage(failure ?? 'Solicitud cancelada.');
    onChanged();
    await loadAccount();
  };

  const closeAccount = async (): Promise<void> => {
    if (!account) return;
    const error = await runAction('close_nexora_table_order', { order_id_input: account.id }, null);
    if (!error) onClose();
  };

  const waitingHint = (): string | null => {
    if (!account || isDraft || canClose) return null;
    if (creditPending) return 'Esperando que un propietario o gerente autorice el cargo al cliente.';
    if (onCredit) return 'Cargada a la cuenta del cliente. Se podrá cerrar cuando cocina marque la entrega.';
    if (hasPending) return 'Confirma la referencia de los pagos Bre-B pendientes para poder cerrar la cuenta.';
    if (balance === 0) return 'La cuenta se podrá cerrar cuando cocina marque la entrega.';
    return null;
  };

  return (
    <div className="account-layer">
      <button className="account-backdrop" type="button" aria-label="Cerrar panel de cuenta" onClick={onClose} />
      <aside className="account-drawer" role="dialog" aria-modal="true" aria-label={`Cuenta de ${tableName}`}>
        <header className="account-header">
          <div>
            <p className="eyebrow">Cuenta de mesa</p>
            <h2>{tableName}</h2>
            {account && <p className="muted">Pedido #{account.order_number} · {accountStatusLabels[account.status] ?? account.status}</p>}
          </div>
          <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose}><X size={17} /></button>
        </header>

        <div className="account-body">
          {loading && <p className="account-empty">Cargando cuenta...</p>}
          {!loading && loadError && <p className="auth-feedback error" role="alert">{loadError}</p>}
          {!loading && !loadError && !account && <p className="account-empty">Esta mesa no tiene una cuenta abierta.</p>}

          {account && (
            <>
              <section className="account-section">
                <h3>Consumo</h3>
                {account.lines.length === 0 ? (
                  <p className="account-empty">Agrega productos para empezar la cuenta.</p>
                ) : (
                  <ul className="account-lines">
                    {account.lines.map((line) => (
                      <li key={line.id}>
                        <div>
                          <strong>{line.product_name}</strong>
                          <span>{line.quantity} × {formatCurrency(line.unit_price_cop)}</span>
                        </div>
                        <div className="account-line-end">
                          <b>{formatCurrency(line.line_total_cop)}</b>
                          {isDraft && (
                            <button className="icon-button small" type="button" aria-label={`Quitar ${line.product_name}`} disabled={busy} onClick={() => removeLine(line.id)}>
                              <Minus size={13} />
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {account.lines.length > 0 && (
                <section className="account-section"><OrderCustomerBox orderId={account.id} /></section>
              )}

              {account.lines.length > 0 && (hasCoupon || canEditCoupon) && (
                <section className="account-section">
                  <CouponField
                    applied={hasCoupon ? { code: account.coupon_code ?? '', discount: account.discount_cop } : null}
                    disabled={!canEditCoupon}
                    disabledReason="El cupón se aplica antes de registrar pagos o cargar la cuenta a un cliente."
                    onApply={applyAccountCoupon}
                    onRemove={removeAccountCoupon}
                  />
                </section>
              )}

              <section className="account-totals">
                {hasCoupon && <div className="account-discount"><span>Subtotal</span><strong>{formatCurrency(account.subtotal_cop ?? account.total_cop + account.discount_cop)}</strong></div>}
                {hasCoupon && <div className="account-discount"><span>Descuento ({account.coupon_code})</span><strong>−{formatCurrency(account.discount_cop)}</strong></div>}
                <div><span>Total</span><strong>{formatCurrency(account.total_cop)}</strong></div>
                <div><span>Pagado</span><strong>{formatCurrency(registeredTotal - pendingTotal(account.payments))}</strong></div>
                <div className="account-balance"><span>Saldo por cobrar</span><strong>{formatCurrency(Math.max(balance, 0))}</strong></div>
              </section>

              {account.payments.length > 0 && (
                <section className="account-section">
                  <h3>Pagos</h3>
                  <ul className="account-payments">
                    {account.payments.map((payment) => (
                      <AccountPaymentRow key={payment.id} payment={payment} disabled={busy} onConfirm={confirmPayment} />
                    ))}
                  </ul>
                </section>
              )}

              {(onCredit || creditPending) && <p className="account-hint">{onCredit ? 'Cargada a' : 'Cargo pendiente a'}: <strong>{creditName ?? 'cliente con cuenta'}</strong></p>}
              {waitingHint() && <p className="account-hint">{waitingHint()}</p>}
            </>
          )}
        </div>

        {message && <p className="account-message" role="status">{message}</p>}

        {account && (
          <footer className="account-footer">
            {isDraft && (
              <>
                <button className="outline-button" type="button" disabled={busy} onClick={() => setPickerOpen(true)}><Plus size={15} /> Agregar productos</button>
                {canChargeToCustomer && creditCustomers.length > 0 && (
                  <label className="account-credit-pick">
                    A nombre de un cliente con cuenta <span className="muted">(opcional)</span>
                    <select value={sendCustomerId} disabled={busy} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setSendCustomerId(e.target.value)}>
                      <option value="">Se paga normal en caja</option>
                      {creditCustomers.map((c: CreditCustomerBasic) => <option key={c.customer_id} value={c.customer_id}>{c.name}</option>)}
                    </select>
                  </label>
                )}
                <button className="primary-button" type="button" disabled={busy || account.lines.length === 0} onClick={sendToKitchen}>{sendCustomerId ? 'Enviar a cocina y cargar al cliente' : 'Enviar a cocina'}</button>
                {!sendCustomerId && (
                  <button className="outline-button" type="button" disabled={busy || account.lines.length === 0} onClick={() => setSendPayOpen(true)}><Wallet size={15} /> Escoger cómo se paga y enviar</button>
                )}
                {account.lines.length === 0 && <small className="form-problem-inline">Agrega al menos un producto con "Agregar productos" para poder enviar a cocina.</small>}
                {account.payments.length === 0 && (
                  <button className="account-danger-button" type="button" disabled={busy} onClick={() => void cancelAccount()}><Trash2 size={14} /> Cancelar cuenta</button>
                )}
              </>
            )}
            {canCharge && !creditPending && !onCredit && (
              <button className="primary-button" type="button" disabled={busy} onClick={() => setPaymentOpen(true)}><Wallet size={15} /> Cobrar</button>
            )}
            {canOfferCredit && (
              <button className="outline-button" type="button" disabled={busy} onClick={() => setCreditOpen(true)}><Users size={15} /> Cargar a cliente</button>
            )}
            {creditPending && (
              <button className="outline-button" type="button" disabled={busy} onClick={() => void cancelCredit()}>Cancelar solicitud</button>
            )}
            {canClose && (
              <button className="primary-button" type="button" disabled={busy} onClick={() => void closeAccount()}><CheckCircle2 size={15} /> Cerrar cuenta</button>
            )}
          </footer>
        )}

        {pickerOpen && <AccountProductPicker onAddItems={addItems} onClose={() => setPickerOpen(false)} />}
        {creditOpen && <CreditChargeDialog total={account?.total_cop ?? 0} isManager={isManager} onConfirm={chargeToCustomer} onClose={() => setCreditOpen(false)} />}
        {paymentOpen && <PaymentPlanDialog mode="pay" title="Cobrar cuenta" lines={planLines()} balance={Math.max(balance, 0)} onSubmit={registerRows} onClose={() => setPaymentOpen(false)} allowProducts={!hasCoupon} />}
        {sendPayOpen && account && <PaymentPlanDialog mode="send" title="Enviar a cocina y cobrar" lines={planLines()} balance={account.total_cop} onSubmit={sendWithPayments} onClose={() => setSendPayOpen(false)} allowProducts={!hasCoupon} />}
      </aside>
    </div>
  );
}

function pendingTotal(payments: AccountPayment[]): number {
  return payments.reduce((sum: number, payment: AccountPayment) => (payment.status === 'pending' ? sum + payment.amount_cop : sum), 0);
}

type AccountPaymentRowProps = {
  payment: AccountPayment;
  disabled: boolean;
  onConfirm: (paymentId: string, reference: string) => Promise<string | null>;
};

function AccountPaymentRow({ payment, disabled, onConfirm }: AccountPaymentRowProps) {
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    const result = await onConfirm(payment.id, reference.trim());
    if (result) setError(result);
    else setReference('');
  };

  return (
    <li className="account-payment">
      <div className="account-payment-top">
        <div>
          <strong>{paymentMethodLabels[payment.method]}</strong>
          {payment.status === 'paid' && payment.reference && <span>Ref. {payment.reference}</span>}
        </div>
        <b>{formatCurrency(payment.amount_cop)}</b>
      </div>
      {payment.status === 'pending' ? (
        <form className="account-confirm" onSubmit={(event: React.FormEvent<HTMLFormElement>) => void submit(event)}>
          <input
            value={reference}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => setReference(event.target.value)}
            placeholder="Referencia del banco"
            aria-label="Referencia del banco para confirmar el pago Bre-B"
          />
          <button className="outline-button" type="submit" disabled={disabled || !reference.trim()}>Confirmar</button>
          {!reference.trim() && <small className="form-problem-inline">Escribe la referencia exacta del banco para confirmar el pago.</small>}
          {error && <p className="auth-feedback error" role="alert">{error}</p>}
        </form>
      ) : (
        <span className="account-paid-tag"><CheckCircle2 size={13} /> Pagado</span>
      )}
    </li>
  );
}
