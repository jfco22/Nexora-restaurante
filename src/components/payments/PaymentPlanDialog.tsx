import { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { NumberInput } from '@/components/NumberInput';
import { formatCurrency } from '@/lib/format';
import { paymentMethodLabels, type PaymentMethod } from '@/lib/tableAccount';
import type { PaymentRowInput } from '@/lib/payments';
import '@/components/salon/account.css';
import './payment-plan.css';

export type PlanLine = {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  /** Unidades que ya pagó una cuenta separada anterior. */
  covered: number;
};

/**
 * 'send': escoger cómo se paga ANTES de enviar a cocina (los pagos son opcionales y pueden ser parciales).
 * 'pay': cobrar el saldo de una cuenta que ya está en cocina o entregada (uno o varios pagos a la vez).
 * 'approve': Caja aprueba un pedido de la carta; los pagos deben sumar el total exacto.
 */
export type PlanMode = 'send' | 'pay' | 'approve';

type Props = {
  mode: PlanMode;
  title: string;
  lines: PlanLine[];
  /** Lo que falta por cobrar (en 'send' y 'approve' es el total del pedido). */
  balance: number;
  onSubmit: (rows: PaymentRowInput[]) => Promise<string | null>;
  onClose: () => void;
  /** Falso cuando el pedido tiene cupón: el descuento cubre todo el pedido, así que solo se paga por valor. */
  allowProducts?: boolean;
};

const methods: PaymentMethod[] = ['cash', 'bre_b', 'card'];

export function PaymentPlanDialog({ mode, title, lines, balance, onSubmit, onClose, allowProducts = true }: Props) {
  const [rows, setRows] = useState<PaymentRowInput[]>([]);
  const [kind, setKind] = useState<'valor' | 'productos'>('valor');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [units, setUnits] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const assigned = rows.reduce((sum: number, row: PaymentRowInput) => sum + row.amount, 0);
  const remaining = balance - assigned;
  const unitsTaken = (lineId: string): number => rows.reduce((sum: number, row: PaymentRowInput) => sum + row.items.filter((i) => i.item_id === lineId).reduce((s: number, i) => s + i.quantity, 0), 0);
  const available = (line: PlanLine): number => Math.max(line.quantity - line.covered - unitsTaken(line.id), 0);

  const draftItems = useMemo(() => lines.filter((line: PlanLine) => (units[line.id] ?? 0) > 0).map((line: PlanLine) => ({ item_id: line.id, quantity: units[line.id] })), [lines, units]);
  const draftProductsAmount = lines.reduce((sum: number, line: PlanLine) => sum + (units[line.id] ?? 0) * line.unitPrice, 0);
  const draftAmount = kind === 'valor' ? Number(amount) || 0 : draftProductsAmount;
  const needsReference = method === 'bre_b' && mode !== 'approve';

  const draftProblem = ((): string | null => {
    if (draftAmount <= 0) return kind === 'valor' ? 'Escribe el valor de este pago.' : 'Escoge al menos un producto para esta cuenta.';
    if (draftAmount > remaining) return `Este pago (${formatCurrency(draftAmount)}) supera lo que falta (${formatCurrency(Math.max(remaining, 0))}).`;
    if (needsReference && reference.trim() === '') return 'Escribe la referencia de la transferencia Bre-B.';
    return null;
  })();

  const addRow = (): void => {
    if (draftProblem) { setError(draftProblem); return; }
    setError(null);
    setRows([...rows, { method, amount: draftAmount, reference: reference.trim(), items: kind === 'productos' ? draftItems : [] }]);
    setAmount(''); setReference(''); setUnits({});
  };

  const settleAll = (): void => setAmount(String(Math.max(remaining, 0)));

  const canSubmit = !busy && (mode === 'send' || rows.length > 0) && (mode !== 'approve' || remaining === 0);
  const submitLabel = mode === 'send'
    ? (rows.length > 0 ? 'Enviar a cocina y registrar pagos' : 'Enviar a cocina sin cobrar')
    : mode === 'approve' ? 'Aprobar pedido con estos pagos' : 'Registrar pagos';

  const submit = async (): Promise<void> => {
    setBusy(true); setError(null);
    const failure = await onSubmit(rows);
    setBusy(false);
    if (failure) setError(failure); else onClose();
  };

  const describe = (row: PaymentRowInput): string =>
    row.items.length > 0
      ? row.items.map((i) => `${i.quantity}× ${lines.find((l: PlanLine) => l.id === i.item_id)?.name ?? 'producto'}`).join(', ')
      : 'Por valor';

  return (
    <div className="account-modal-layer" role="dialog" aria-modal="true" aria-label={title}>
      <div className="payplan">
        <header className="account-header">
          <div>
            <p className="eyebrow">Cobro</p>
            <h2>{title}</h2>
          </div>
          <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose}><X size={17} /></button>
        </header>
        <div className="payplan-body">
          <div className="payplan-summary">
            <div><span>Por cobrar</span><strong>{formatCurrency(balance)}</strong></div>
            <div><span>Asignado</span><strong>{formatCurrency(assigned)}</strong></div>
            <div className={`left${remaining === 0 ? ' zero' : ''}`}><span>Falta asignar</span><strong>{formatCurrency(Math.max(remaining, 0))}</strong></div>
          </div>
          {mode === 'send' && <p className="muted">Puedes dejar el pago listo desde ahora (opcional). Lo que no asignes se cobra después.</p>}
          {mode === 'approve' && <p className="muted">Los pagos deben sumar exactamente el total del pedido.</p>}

          {rows.length > 0 && (
            <ul className="payplan-rows">
              {rows.map((row: PaymentRowInput, index: number) => (
                <li key={index}>
                  <span><strong>{paymentMethodLabels[row.method]} · {formatCurrency(row.amount)}</strong><small>{describe(row)}{row.reference ? ` · Ref. ${row.reference}` : ''}</small></span>
                  <button className="icon-button small" type="button" aria-label="Quitar este pago" onClick={() => setRows(rows.filter((_, i: number) => i !== index))}><X size={13} /></button>
                </li>
              ))}
            </ul>
          )}

          {remaining > 0 && (
            <div className="payplan-add">
              <div className="payplan-kind" role="group" aria-label="Cómo se divide">
                <button type="button" className={kind === 'valor' ? 'selected' : ''} aria-pressed={kind === 'valor'} onClick={() => setKind('valor')}>Por valor</button>
                {allowProducts && <button type="button" className={kind === 'productos' ? 'selected' : ''} aria-pressed={kind === 'productos'} onClick={() => setKind('productos')}>Cuenta separada (por productos)</button>}
              </div>
              <div className="payplan-methods" role="group" aria-label="Medio de pago">
                {methods.map((m: PaymentMethod) => (
                  <button key={m} type="button" className={method === m ? 'selected' : ''} aria-pressed={method === m} onClick={() => setMethod(m)}>{paymentMethodLabels[m]}</button>
                ))}
              </div>
              {kind === 'valor' ? (
                <label>Valor de este pago
                  <NumberInput value={amount} onChange={setAmount} placeholder={String(Math.max(remaining, 0))} />
                  <button className="outline-button" type="button" onClick={settleAll}>Lo que falta ({formatCurrency(Math.max(remaining, 0))})</button>
                </label>
              ) : (
                <div className="payplan-lines">
                  {lines.map((line: PlanLine) => {
                    const left = available(line);
                    const chosen = units[line.id] ?? 0;
                    return (
                      <div key={line.id} className="payplan-line">
                        <span><strong>{line.name}</strong><small>{formatCurrency(line.unitPrice)} c/u · quedan {left} de {line.quantity}</small></span>
                        <span className="payplan-step">
                          <button type="button" aria-label={`Quitar una unidad de ${line.name}`} disabled={chosen <= 0} onClick={() => setUnits({ ...units, [line.id]: chosen - 1 })}>−</button>
                          <b>{chosen}</b>
                          <button type="button" aria-label={`Agregar una unidad de ${line.name}`} disabled={chosen >= left} onClick={() => setUnits({ ...units, [line.id]: chosen + 1 })}>+</button>
                        </span>
                      </div>
                    );
                  })}
                  <strong>Esta cuenta: {formatCurrency(draftProductsAmount)}</strong>
                </div>
              )}
              {method === 'bre_b' && (
                <label>Referencia de la transferencia{mode === 'approve' ? ' (opcional)' : ''}
                  <input value={reference} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setReference(e.target.value)} placeholder="Ej. 4839201" />
                </label>
              )}
              <button className="outline-button" type="button" onClick={addRow}><Plus size={14} /> Agregar este pago</button>
            </div>
          )}
          {error && <p className="auth-feedback error" role="alert">{error}</p>}
        </div>
        <footer className="payplan-footer">
          {mode === 'approve' && remaining !== 0 && <small className="form-problem-inline">Faltan {formatCurrency(Math.max(remaining, 0))} por asignar para poder aprobar.</small>}
          <button className="primary-button full-width" type="button" disabled={!canSubmit} onClick={() => void submit()}>{busy ? 'Guardando...' : submitLabel}</button>
        </footer>
      </div>
    </div>
  );
}
