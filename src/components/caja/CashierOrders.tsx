import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Landmark, Banknote, CreditCard, RefreshCw, UserRound, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatCurrency } from '@/lib/format';
import { changeSaleDate } from '@/lib/finance';
import { fetchCreditCustomersBasic, type CreditCustomerBasic } from '@/lib/credit';
import '@/components/salon/account.css';
import '@/components/comidas/staff-meals.css';
import { PaymentPlanDialog } from '@/components/payments/PaymentPlanDialog';
import { approveOrderSplitPayment, type PaymentRowInput } from '@/lib/payments';
import { EditPendingOrderDialog } from '@/components/caja/EditPendingOrderDialog';
import { CouponField } from '@/components/coupons/CouponField';
import { OrderCustomerBox } from '@/components/loyalty/OrderCustomerBox';
import { applyCoupon, removeCoupon } from '@/lib/coupons';
import './cashier-orders.css';

type PaymentMethod = 'cash' | 'bre_b' | 'card';

type PendingOrder = {
  id: string;
  order_number: number;
  total_cop: number;
  subtotal_cop?: number | null;
  discount_cop?: number | null;
  coupon_code?: string | null;
  guest_name: string | null;
  guest_phone: string | null;
  created_at: string;
  nexora_order_items: { id: string; product_name: string; quantity: number; unit_price_cop: number }[];
};

const methodOptions: { value: PaymentMethod; label: string; icon: React.ReactNode }[] = [
  { value: 'cash', label: 'Efectivo', icon: <Banknote size={15} /> },
  { value: 'bre_b', label: 'Bre-B', icon: <Landmark size={15} /> },
  { value: 'card', label: 'Tarjeta', icon: <CreditCard size={15} /> },
];

const approvalErrorMessage = (raw: string): string => {
  if (/inventario suficiente|ya fue aprobado|caja/i.test(raw)) return raw;
  return 'No pudimos aprobar el pago. Revisa la caja e inténtalo de nuevo.';
};

export function CashierOrders({ isManager = false, readOnly = false, canCredit = true }: { isManager?: boolean; readOnly?: boolean; canCredit?: boolean }) {
  const [orders, setOrders] = useState<PendingOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [customers, setCustomers] = useState<CreditCustomerBasic[]>([]);

  useEffect(() => { void fetchCreditCustomersBasic().then((r) => setCustomers(r.customers)); }, []);

  const loadOrders = useCallback(async (): Promise<void> => {
    setLoading(true);
    setLoadError(null);
    const query = (columns: string) => supabase.from('nexora_orders').select(columns).eq('status', 'pending_payment').order('created_at');
    // Si todavia no se aplico el SQL de cupones, se cargan los pedidos igual sin esas columnas.
    let result = await query('id, order_number, total_cop, subtotal_cop, discount_cop, coupon_code, guest_name, guest_phone, created_at, nexora_order_items(id, product_name, quantity, unit_price_cop)');
    if (result.error) result = await query('id, order_number, total_cop, guest_name, guest_phone, created_at, nexora_order_items(id, product_name, quantity, unit_price_cop)');
    const { data, error } = result;
    setLoading(false);
    if (error) {
      setLoadError('No pudimos cargar los pedidos pendientes de pago.');
      return;
    }
    setOrders((data ?? []) as unknown as PendingOrder[]);
  }, []);

  useEffect(() => { void loadOrders(); }, [loadOrders]);

  return (
    <div className="page-wrap">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Operación · Dinero</p>
          <h1>Caja</h1>
          <p className="muted">Aprueba los pagos de los pedidos. Al aprobar, el pedido pasa a cocina y se descuenta el inventario.</p>
        </div>
        <button className="outline-button" type="button" onClick={() => void loadOrders()}><RefreshCw size={15} /> Actualizar</button>
      </div>
      {loadError && <p className="auth-feedback error" role="alert">{loadError}</p>}
      {loading ? (
        <p className="kitchen-empty">Cargando pedidos...</p>
      ) : orders.length === 0 ? (
        <div className="cashier-empty"><CheckCircle2 size={28} /><strong>No hay pagos pendientes</strong><span>Los pedidos de clientes aparecerán aquí para aprobar el cobro.</span></div>
      ) : (
        <section className="cashier-list">
          {orders.map((order: PendingOrder) => <PendingOrderCard key={order.id} order={order} customers={canCredit ? customers : []} isManager={isManager} readOnly={readOnly} onApproved={loadOrders} />)}
        </section>
      )}
    </div>
  );
}

const nowBogotaLocal = (): string => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 16);

function PendingOrderCard({ order, customers, isManager, readOnly, onApproved }: { order: PendingOrder; customers: CreditCustomerBasic[]; isManager: boolean; readOnly: boolean; onApproved: () => Promise<void> }) {
  const [saleDate, setSaleDate] = useState('');
  const [approvedWithError, setApprovedWithError] = useState(false);
  const [creditCustomer, setCreditCustomer] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [reason, setReason] = useState('');

  const hasCoupon = !!order.coupon_code;
  const applyOrderCoupon = async (code: string): Promise<string | null> => {
    const result = await applyCoupon(order.id, code);
    if (result.error) return result.error;
    await onApproved();
    return null;
  };
  const removeOrderCoupon = async (): Promise<string | null> => {
    const failure = await removeCoupon(order.id);
    if (failure) return failure;
    await onApproved();
    return null;
  };

  const reject = async (): Promise<void> => {
    setError(null);
    if (reason.trim().length < 3) {
      setError('Escribe el motivo del rechazo.');
      return;
    }
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('reject_nexora_order', { order_id_input: order.id, reason_input: reason.trim() });
    setBusy(false);
    if (rpcError) {
      setError(/motivo|pagos registrados|pendiente de pago|permiso|Solo caja/i.test(rpcError.message) ? rpcError.message : 'No pudimos rechazar el pedido. Actualiza la lista e inténtalo de nuevo.');
      return;
    }
    await onApproved();
  };

  const approveOnCredit = async (): Promise<void> => {
    setError(null);
    if (!creditCustomer) { setError('Escoge el cliente al que se carga este pedido.'); return; }
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('approve_nexora_order_on_credit', { order_id_input: order.id, customer_id_input: creditCustomer, note_input: null });
    setBusy(false);
    if (rpcError) {
      setError(/Falta aplicar|PGRST202|Could not find/i.test(rpcError.message) ? 'Falta aplicar una actualización de la base de datos (archivo 39).' : approvalErrorMessage(rpcError.message));
      return;
    }
    await onApproved();
  };

  const approve = async (): Promise<void> => {
    setError(null);
    const cleanReference = reference.trim();
    setBusy(true);
    const { data, error: rpcError } = await supabase.rpc('approve_nexora_order_payment', {
      order_id_input: order.id,
      method_input: method,
      reference_input: method === 'bre_b' && cleanReference ? cleanReference : null,
    });
    if (rpcError) {
      setBusy(false);
      setError(approvalErrorMessage(rpcError.message));
      return;
    }
    if (isManager && saleDate) {
      const row = (Array.isArray(data) ? data[0] : data) as { payment_id?: string } | null;
      const failure = row?.payment_id ? await changeSaleDate(row.payment_id, saleDate, 'Fecha indicada al aprobar en Caja') : 'No se encontró el pago aprobado.';
      if (failure) {
        setBusy(false);
        setApprovedWithError(true);
        setError(`El pago quedó aprobado, pero no se pudo cambiar la fecha: ${failure} Puedes cambiarla desde Ventas.`);
        return;
      }
    }
    setBusy(false);
    await onApproved();
  };

  const approveSplit = async (rows: PaymentRowInput[]): Promise<string | null> => {
    const result = await approveOrderSplitPayment(order.id, rows);
    if (result.error) return result.error;
    if (isManager && saleDate) {
      const failure = result.paymentId ? await changeSaleDate(result.paymentId, saleDate, 'Fecha indicada al aprobar en Caja') : 'No se encontró el pago aprobado.';
      if (failure) {
        setSplitOpen(false);
        setApprovedWithError(true);
        setError(`El pago quedó aprobado, pero no se pudo cambiar la fecha: ${failure} Puedes cambiarla desde Ventas.`);
        return null;
      }
    }
    setSplitOpen(false);
    await onApproved();
    return null;
  };

  return (
    <article className="cashier-card">
      <header className="cashier-card-top">
        <div>
          <strong>Pedido #{order.order_number}</strong>
          <span className="cashier-guest"><UserRound size={13} /> {order.guest_name ?? 'Cliente'}{order.guest_phone ? ` · ${order.guest_phone}` : ''}</span>
        </div>
        <strong className="cashier-total">{formatCurrency(order.total_cop)}</strong>
      </header>
      {hasCoupon && <p className="account-discount" style={{ margin: 0, fontSize: '.8rem' }}>Subtotal {formatCurrency(order.subtotal_cop ?? order.total_cop + (order.discount_cop ?? 0))} · cupón {order.coupon_code}: −{formatCurrency(order.discount_cop ?? 0)}</p>}
      <OrderCustomerBox orderId={order.id} name={order.guest_name ?? ''} phone={order.guest_phone ?? ''} disabled={readOnly} />
      {isManager && !readOnly && (
        <button className="outline-button" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setEditing(true)}>Editar pedido</button>
      )}
      {editing && <EditPendingOrderDialog orderId={order.id} orderNumber={order.order_number} items={order.nexora_order_items} onClose={() => setEditing(false)} onSaved={onApproved} />}
      <ul className="cashier-items">
        {order.nexora_order_items.map((item: { product_name: string; quantity: number }, index: number) => (
          <li key={index}><b>{item.quantity}×</b> {item.product_name}</li>
        ))}
      </ul>
      {readOnly ? <p className="muted">Pendiente de cobro en caja.</p> : (<>
      <CouponField
        applied={hasCoupon ? { code: order.coupon_code ?? '', discount: order.discount_cop ?? 0 } : null}
        onApply={applyOrderCoupon}
        onRemove={removeOrderCoupon}
      />
      <div className="cashier-methods" role="radiogroup" aria-label="Medio de pago">
        {methodOptions.map((option) => (
          <button key={option.value} type="button" role="radio" aria-checked={method === option.value} className={method === option.value ? 'selected' : ''} onClick={() => setMethod(option.value)}>
            {option.icon} {option.label}
          </button>
        ))}
      </div>
      {method === 'bre_b' && (
        <label className="cashier-reference">
          Referencia Bre-B (opcional)
          <input value={reference} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setReference(event.target.value)} placeholder="Número de referencia de la transferencia" />
        </label>
      )}
      {isManager && (
        <label className="cashier-reference">
          Fecha de la venta (opcional, si se registró otro día)
          <input type="datetime-local" value={saleDate} max={nowBogotaLocal()} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setSaleDate(event.target.value)} />
        </label>
      )}
      {customers.length > 0 && (
        <label className="cashier-reference">
          O cargar a la cuenta de un cliente (sin cobrar ahora)
          <span style={{ display: 'flex', gap: 8 }}>
            <select value={creditCustomer} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setCreditCustomer(event.target.value)} style={{ flex: 1 }}>
              <option value="">Escoger cliente...</option>
              {customers.map((c) => <option key={c.customer_id} value={c.customer_id}>{c.name}</option>)}
            </select>
            <button className="outline-button" type="button" disabled={busy || !creditCustomer} onClick={() => void approveOnCredit()}>Aprobar a cuenta</button>
          </span>
        </label>
      )}
      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {approvedWithError ? (
        <div className="cashier-card-actions"><button className="primary-button" type="button" onClick={() => void onApproved()}>Entendido</button></div>
      ) : rejecting ? (
        <div className="cashier-reject">
          <label className="cashier-reference">
            Motivo del rechazo
            <input value={reason} maxLength={200} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setReason(event.target.value)} placeholder="Ej: el cliente se fue sin pagar" />
          </label>
          <div className="cashier-reject-actions">
            <button className="outline-button" type="button" disabled={busy} onClick={() => { setRejecting(false); setReason(''); setError(null); }}>Volver</button>
            <button className="outline-button danger" type="button" disabled={busy} onClick={() => void reject()}><XCircle size={16} /> {busy ? 'Rechazando...' : 'Confirmar rechazo'}</button>
          </div>
        </div>
      ) : (
        <div className="cashier-card-actions">
          <button className="outline-button" type="button" disabled={busy} onClick={() => { setRejecting(true); setError(null); }}><XCircle size={16} /> Rechazar</button>
          <button className="outline-button" type="button" disabled={busy} onClick={() => setSplitOpen(true)}>Dividir el pago</button>
          <button className="primary-button" type="button" disabled={busy} onClick={() => void approve()}>
            <CheckCircle2 size={16} /> {busy ? 'Aprobando...' : 'Aprobar pago'}
          </button>
        </div>
      )}
      </>)}
      {splitOpen && (
        <PaymentPlanDialog
          mode="approve"
          title={`Dividir el pago del pedido #${order.order_number}`}
          lines={order.nexora_order_items.map((i) => ({ id: i.id, name: i.product_name, quantity: i.quantity, unitPrice: i.unit_price_cop, covered: 0 }))}
          balance={order.total_cop}
          onSubmit={approveSplit}
          onClose={() => setSplitOpen(false)}
          allowProducts={!hasCoupon}
        />
      )}
    </article>
  );
}
