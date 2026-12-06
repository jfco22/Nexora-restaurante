import { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatCurrency } from '@/lib/format';

export type EditableItem = { id: string; product_name: string; quantity: number; unit_price_cop: number };
type Product = { id: string; name: string; price_cop: number };

const friendly = (message: string): string =>
  /PGRST202|Could not find the function/i.test(message) ? 'Falta aplicar una actualización de la base de datos (archivo 71, editar pedido).'
  : /pendientes de cobro|vacío|válidas|no existe|Solo el propietario/i.test(message) ? message : 'No pudimos guardar los cambios. Actualiza la lista e inténtalo de nuevo.';

/** Editar un pedido pendiente de cobro: cambiar cantidades, quitar o agregar productos. Solo propietario y gerente. */
export function EditPendingOrderDialog({ orderId, orderNumber, items, onClose, onSaved }: { orderId: string; orderNumber: number; items: EditableItem[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const [quantities, setQuantities] = useState<Record<string, number>>(() => Object.fromEntries(items.map((i: EditableItem) => [i.id, i.quantity])));
  const [added, setAdded] = useState<Record<string, number>>({});
  const [products, setProducts] = useState<Product[]>([]);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void supabase.from('nexora_products').select('id, name, price_cop').eq('is_active', true).order('name').then(({ data }) => setProducts((data ?? []) as Product[]));
  }, []);

  const productById = useMemo(() => new Map(products.map((p: Product) => [p.id, p])), [products]);
  const total = items.reduce((s: number, i: EditableItem) => s + i.unit_price_cop * (quantities[i.id] ?? 0), 0)
    + Object.entries(added).reduce((s: number, [id, q]: [string, number]) => s + (productById.get(id)?.price_cop ?? 0) * q, 0);
  const lines = items.filter((i: EditableItem) => (quantities[i.id] ?? 0) > 0).length + Object.values(added).filter((q: number) => q > 0).length;
  const dirty = items.some((i: EditableItem) => quantities[i.id] !== i.quantity) || Object.values(added).some((q: number) => q > 0);

  const bump = (id: string, delta: number): void => setQuantities((q: Record<string, number>) => ({ ...q, [id]: Math.max(0, Math.min(100, (q[id] ?? 0) + delta)) }));
  const bumpAdded = (id: string, delta: number): void => setAdded((a: Record<string, number>) => ({ ...a, [id]: Math.max(0, Math.min(100, (a[id] ?? 0) + delta)) }));

  const save = async (): Promise<void> => {
    setBusy(true); setError(null);
    const changes = {
      update: items.filter((i: EditableItem) => quantities[i.id] !== i.quantity).map((i: EditableItem) => ({ item_id: i.id, quantity: quantities[i.id] ?? 0 })),
      add: Object.entries(added).filter(([, q]: [string, number]) => q > 0).map(([product_id, quantity]: [string, number]) => ({ product_id, quantity, choices: [] })),
    };
    const { error: rpcError } = await supabase.rpc('edit_nexora_pending_order', { order_id_input: orderId, changes });
    setBusy(false);
    if (rpcError) { setError(friendly(rpcError.message)); return; }
    await onSaved();
    onClose();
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
            {Object.entries(added).map(([id, q]: [string, number]) => (
              <li key={id}>
                <span>{productById.get(id)?.name ?? 'Producto'} <small className="muted">· nuevo</small></span>
                <span className="meal-qty">
                  <button type="button" aria-label="Quitar uno" onClick={() => bumpAdded(id, -1)} disabled={q === 0}><Minus size={14} /></button>
                  <b>{q}</b>
                  <button type="button" aria-label="Agregar uno" onClick={() => bumpAdded(id, 1)}><Plus size={14} /></button>
                </span>
              </li>
            ))}
          </ul>
          <label>
            Agregar un producto
            <select value={pick} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => { const id = e.target.value; setPick(''); if (id) setAdded((a: Record<string, number>) => ({ ...a, [id]: (a[id] ?? 0) + 1 })); }}>
              <option value="">Escoger producto...</option>
              {products.map((p: Product) => <option key={p.id} value={p.id}>{p.name} · {formatCurrency(p.price_cop)}</option>)}
            </select>
          </label>
          <div className="inventory-preview"><span>Total nuevo</span><strong>{formatCurrency(total)}</strong></div>
        </div>
        {lines === 0 && <p className="auth-feedback error" role="alert">El pedido no puede quedar vacío. Si no va, recházalo.</p>}
        {error && <p className="auth-feedback error" role="alert">{error}</p>}
        <div className="inventory-form-footer">
          <button className="primary-button full-width" type="button" disabled={busy || !dirty || lines === 0} onClick={() => void save()}>{busy ? 'Guardando...' : 'Guardar cambios'}</button>
        </div>
      </div>
    </div>
  );
}
