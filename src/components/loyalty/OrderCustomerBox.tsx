import { useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { isValidPhone, setOrderCustomer, formatPhone } from '@/lib/customers';
import { CustomerFields, emptyCustomer, type CustomerInput } from '@/components/loyalty/CustomerFields';

/** Salón y Caja: ver o poner el nombre y el WhatsApp de un pedido que ya existe. */
export function OrderCustomerBox({ orderId, name, phone, disabled = false, onSaved }: { orderId: string; name?: string | null; phone?: string | null; disabled?: boolean; onSaved?: () => void }) {
  const [saved, setSaved] = useState<{ name: string; phone: string } | null>(name !== undefined || phone !== undefined ? { name: name ?? '', phone: phone ?? '' } : null);
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState<CustomerInput>(emptyCustomer);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Si no nos dieron el cliente (cuenta de mesa), lo leemos del pedido.
  useEffect(() => {
    if (saved) return;
    let active = true;
    void supabase.from('nexora_orders').select('guest_name, guest_phone').eq('id', orderId).maybeSingle().then(({ data }) => {
      if (active) setSaved({ name: (data?.guest_name as string | null) ?? '', phone: (data?.guest_phone as string | null) ?? '' });
    });
    return () => { active = false; };
  }, [orderId, saved]);

  const startEdit = (): void => { setInput({ name: saved?.name ?? '', phone: saved?.phone ?? '', consent: false }); setError(null); setEditing(true); };
  const save = async (): Promise<void> => {
    if (!isValidPhone(input.phone)) { setError('Escribe el WhatsApp completo del cliente.'); return; }
    setBusy(true); setError(null);
    const result = await setOrderCustomer(orderId, input.name, input.phone, input.consent ? true : null);
    setBusy(false);
    if (result.error || !result.card) { setError(result.error ?? 'No se pudo guardar el cliente.'); return; }
    setSaved({ name: result.card.name === 'Cliente' ? input.name : result.card.name, phone: result.card.phone });
    setNotice(result.card.is_new ? 'Cliente guardado. Se creó su tarjeta de lealtad.' : `Cliente guardado. Lleva ${result.card.stamps} sello${result.card.stamps === 1 ? '' : 's'}.`);
    setEditing(false);
    onSaved?.();
  };

  if (editing) {
    return (
      <div style={{ display: 'grid', gap: 8 }}>
        <CustomerFields value={input} onChange={setInput} disabled={busy} />
        {error && <p className="auth-feedback error" role="alert">{error}</p>}
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="primary-button" type="button" disabled={busy} onClick={() => void save()}>{busy ? 'Guardando...' : 'Guardar cliente'}</button>
          <button className="outline-button" type="button" disabled={busy} onClick={() => setEditing(false)}>Cancelar</button>
        </div>
      </div>
    );
  }
  return (
    <div className="order-customer-saved">
      <span><MessageCircle size={14} /> {saved?.phone ? <>{saved.name || 'Cliente'} · {formatPhone(saved.phone)}</> : 'Sin WhatsApp del cliente'}</span>
      {!disabled && <button className="outline-button" type="button" onClick={startEdit}>{saved?.phone ? 'Cambiar' : 'Agregar WhatsApp'}</button>}
      {notice && <small>{notice}</small>}
    </div>
  );
}
