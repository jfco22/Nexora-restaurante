import { useEffect, useState } from 'react';
import { Coffee, MessageCircle } from 'lucide-react';
import { fetchLoyaltyCards, LOYALTY_GOAL } from '@/lib/loyalty';
import { isValidPhone, phoneDigits } from '@/lib/customers';
import './customer-fields.css';

export type CustomerInput = { name: string; phone: string; consent: boolean };
export const emptyCustomer: CustomerInput = { name: '', phone: '', consent: false };

type Props = {
  value: CustomerInput;
  onChange: (next: CustomerInput) => void;
  /** Personal: muestra si el celular ya tiene tarjeta de lealtad. En el menú público no se consulta. */
  lookup?: boolean;
  disabled?: boolean;
};

/** El mismo bloque "WhatsApp del cliente" en Pedidos, Salón y Caja: nombre, WhatsApp y permiso para promociones. */
export function CustomerFields({ value, onChange, lookup = true, disabled = false }: Props) {
  const [hint, setHint] = useState<string | null>(null);
  const digits = phoneDigits(value.phone);
  const valid = isValidPhone(value.phone);

  useEffect(() => {
    if (!lookup || !valid) { setHint(null); return; }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetchLoyaltyCards(digits).then((result) => {
        if (cancelled || result.error) return;
        const card = result.cards.find((c) => c.phone === digits);
        setHint(card ? `Ya tiene tarjeta: ${card.name} · ${card.stamps}/${LOYALTY_GOAL} sellos${card.free_coffees > 0 ? ` · ${card.free_coffees} café por canjear` : ''}` : 'Cliente nuevo: se crea su tarjeta de lealtad al guardar.');
      });
    }, 350);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [digits, valid, lookup]);

  return (
    <div className="customer-fields">
      <p className="customer-title"><MessageCircle size={15} /> Cliente (para su tarjeta de lealtad)</p>
      <div className="customer-row">
        <label>Nombre<input value={value.name} disabled={disabled} maxLength={80} placeholder="Nombre del cliente" onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, name: e.target.value })} /></label>
        <label>WhatsApp<input value={value.phone} disabled={disabled} inputMode="tel" autoComplete="off" placeholder="300 123 4567" onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, phone: e.target.value })} /></label>
      </div>
      {value.phone.trim() !== '' && !valid && <small className="customer-warn">Escribe el celular completo (10 números).</small>}
      {hint && <small className="customer-hint"><Coffee size={13} /> {hint}</small>}
      <label className="customer-consent">
        <input type="checkbox" checked={value.consent} disabled={disabled || !valid} onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, consent: e.target.checked })} />
        El cliente acepta recibir promociones por WhatsApp
      </label>
    </div>
  );
}
