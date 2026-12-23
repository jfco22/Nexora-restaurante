import { useState } from 'react';
import { Ticket, X } from 'lucide-react';
import { formatCurrency } from '@/lib/format';
import './coupons.css';

export type AppliedCoupon = { code: string; discount: number };

type Props = {
  /** Cupón que ya tiene el pedido (o el que se está revisando en la Carta). */
  applied: AppliedCoupon | null;
  /** Desactiva el campo (por ejemplo, si el pedido ya tiene pagos). */
  disabled?: boolean;
  disabledReason?: string;
  onApply: (code: string) => Promise<string | null>;
  onRemove: () => Promise<string | null>;
};

/** El mismo campo "Código de cupón" en Pedidos, Salón y Caja. */
export function CouponField({ applied, disabled = false, disabledReason, onApply, onRemove }: Props) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = async (): Promise<void> => {
    if (code.trim() === '') { setError('Escribe el código del cupón.'); return; }
    setBusy(true); setError(null);
    const failure = await onApply(code);
    setBusy(false);
    if (failure) setError(failure); else setCode('');
  };
  const remove = async (): Promise<void> => {
    setBusy(true); setError(null);
    const failure = await onRemove();
    setBusy(false);
    if (failure) setError(failure);
  };

  return (
    <div className="coupon-field">
      {applied ? (
        <div className="coupon-applied">
          <span><Ticket size={15} /> Cupón <strong>{applied.code}</strong>: −{formatCurrency(applied.discount)}</span>
          {!disabled && <button className="icon-button small" type="button" aria-label="Quitar el cupón" disabled={busy} onClick={() => void remove()}><X size={13} /></button>}
        </div>
      ) : disabled ? (
        disabledReason ? <small className="muted">{disabledReason}</small> : null
      ) : (
        <form className="coupon-form" onSubmit={(event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); void apply(); }}>
          <label>Código de cupón <span className="muted">(opcional)</span>
            <span className="coupon-form-row">
              <input value={code} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setCode(event.target.value.toUpperCase())} placeholder="Ej: TAITA10" autoCapitalize="characters" maxLength={20} />
              <button className="outline-button" type="submit" disabled={busy}>{busy ? 'Revisando...' : 'Aplicar'}</button>
            </span>
          </label>
        </form>
      )}
      {error && <p className="auth-feedback error" role="alert">{error}</p>}
    </div>
  );
}
