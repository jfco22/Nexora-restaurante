import { useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatCurrency } from '@/lib/format';
import { AccountProductPicker } from '@/components/salon/AccountProductPicker';

export type EditableItem = { id: string; product_name: string; quantity: number; unit_price_cop: number };

const friendly = (message: string): string =>
  /PGRST202|Could not find the function/i.test(message) ? 'Falta aplicar una actualización de la base de datos (archivo 71, editar pedido).'
  : /pendientes de cobro|vacío|válidas|no existe|Solo el propietario/i.test(message) ? message : 'No pudimos guardar los cambios. Actualiza la lista e inténtalo de nuevo.';

/** Editar un pedido pendiente de cobro: cambiar cantidades, quitar o agregar productos. Solo propietario y gerente. */
export function EditPendingOrderDialog({ orderId, orderNumber, items, onClose, onSaved }: { orderId: string; orderNumber: number; items: EditableItem[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const [quantities, setQuantities] = useState<Record<string, number>>(() => Object.fromEntries(items.map((i: EditableItem) => [i.id, i.quantity])));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const total = items.reduce((s: number, i: EditableItem) => s + i.unit_price_cop * (quantities[i.id] ?? 0), 0);
  const lines = items.filter((i: EditableItem) => (quantities[i.id] ?? 0) > 0).length;
  const dirty = items.some((i: EditableItem) => quantities[i.id] !== i.quantity);

  const bump = (id: string, delta: number): void => setQuantities((q: Record<string, number>) => ({ ...q, [id]: Math.max(0, Math.min(100, (q[id] ?? 0) + delta)) }));

  /** Guarda los cambios de cantidades y, si vienen, los productos nuevos (escogidos con el mismo selector de Pedidos y Salón). */
  const save = async (newItems: { product_id: string; quantity: number; choices?: string[] }[] = []): Promise<string | null> => {
    setBusy(true); setError(null);
    const changes = {
      update: items.filter((i: EditableItem) => quantities[i.id] !== i.quantity).map((i: EditableItem) => ({ item_id: i.id, quantity: quantities[i.id] ?? 0 })),
      add: newItems.map((n) => ({ product_id: n.product_id, quantity: n.quantity, choices: n.choices ?? [] })),
    };
    const { error: rpcError } = await supabase.rpc('edit_nexora_pending_order', { order_id_input: orderId, changes });
    setBusy(false);
    if (rpcError) { const message = friendly(rpcError.message); setError(message); return message; }
    await onSaved();
    onClose();
    return null;
  };

  return (
    <div className="account-modal-layer" role="dialog" aria-modal="true" aria-label={`Editar pedido ${orderNumber}`}>
      <div className="account-modal inventory-modal">
        <header className="account-header">
          <div><p className="eyebrow">Editar</p><h2>Pedido #{orderNumber}</h2></div>
          <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose}><X size={17} /></button>
        </header>
        <div className="inventory-form">
          <ul className="meal-products" style={{ maxHeight: 'none' }}>
            {items.map((i: EditableItem) => (
              <li key={i.id}>
                <span>{i.product_name} <small className="muted">· {formatCurrency(i.unit_price_cop)}</small></span>
                <span className="meal-qty">
                  <button type="button" aria-label={`Quitar uno de ${i.product_name}`} onClick={() => bump(i.id, -1)} disabled={(quantities[i.id] ?? 0) === 0}><Minus size={14} /></button>
                  <b>{quantities[i.id] ?? 0}</b>
                  <button type="button" aria-label={`Agregar uno de ${i.product_name}`} onClick={() => bump(i.id, 1)}><Plus size={14} /></button>
                </span>
              </li>
            ))}
          </ul>
          <button className="outline-button" type="button" disabled={busy} onClick={() => setPickerOpen(true)}><Plus size={14} /> Agregar productos</button>
          <div className="inventory-preview"><span>Total nuevo</span><strong>{formatCurrency(total)}</strong></div>
        </div>
        {lines === 0 && <p className="auth-feedback error" role="alert">El pedido no puede quedar vacío. Si no va, recházalo.</p>}
        {error && <p className="auth-feedback error" role="alert">{error}</p>}
        <div className="inventory-form-footer">
          <button className="primary-button full-width" type="button" disabled={busy || !dirty || lines === 0} onClick={() => void save()}>{busy ? 'Guardando...' : 'Guardar cambios'}</button>
        </div>
      </div>
      {pickerOpen && <AccountProductPicker onAddItems={(newItems) => save(newItems)} onClose={() => setPickerOpen(false)} />}
    </div>
  );
}
