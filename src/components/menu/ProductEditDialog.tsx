import { useEffect, useState } from 'react';
import { Save, Trash2, X } from 'lucide-react';
import { NumberInput } from '@/components/NumberInput';
import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';
import '@/components/salon/account.css';
import '@/components/inventory/inventory.css';

export type EditableProduct = { id: string; name: string; description: string; price: number; category: string };

/** Editar un producto de la carta o quitarlo. Solo propietario y gerente. */
export function ProductEditDialog({ product, onClose, onSaved }: { product: EditableProduct; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(product.name);
  const [category, setCategory] = useState(product.category);
  const [price, setPrice] = useState(String(product.price));
  const [description, setDescription] = useState(product.description ?? '');
  const [available, setAvailable] = useState(true);
  const [categories, setCategories] = useState<string[]>([]);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void supabase.from('nexora_categories').select('name').eq('is_active', true).order('sort_order').then(({ data }) => setCategories((data ?? []).map((row: { name: string }) => row.name)));
    void supabase.from('nexora_products').select('is_available').eq('id', product.id).maybeSingle().then(({ data }) => { if (data) setAvailable(Boolean((data as { is_available: boolean }).is_available)); });
  }, [product.id]);

  const send = async (active: boolean): Promise<void> => {
    setError(null);
    if (!name.trim()) { setError('Escribe el nombre del producto.'); return; }
    if (!category) { setError('Escoge la categoría de la lista.'); return; }
    if (price.trim() === '' || !(Number(price) >= 0)) { setError('Escribe el precio de venta.'); return; }
    setBusy(true);
    const { error: rpcError } = await supabase.rpc('update_nexora_product', {
      product_id_input: product.id, name_input: name.trim(), category_input: category, price_input: Math.round(Number(price)),
      description_input: description.trim(), available_input: available, active_input: active,
    });
    setBusy(false);
    if (rpcError) {
      setError(/PGRST202|Could not find the function/i.test(rpcError.message) ? 'Falta aplicar una actualización de la base de datos (archivo 76, editar carta).'
        : /Ya existe|Escribe|Escoge|Solo el propietario|demasiado/i.test(rpcError.message) ? rpcError.message : userFacingError(rpcError));
      return;
    }
    onSaved();
    onClose();
  };

  return (
    <div className="account-modal-layer" role="dialog" aria-modal="true" aria-label={`Editar ${product.name}`}>
      <div className="account-modal">
        <header className="account-header">
          <div><p className="eyebrow">Carta</p><h2>Editar producto</h2></div>
          <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose}><X size={18} /></button>
        </header>
        <form className="inventory-form" onSubmit={(event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); void send(true); }}>
          <label>Nombre
            <input value={name} maxLength={120} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)} />
          </label>
          <label>Categoría
            <select value={category} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setCategory(e.target.value)}>
              {!categories.includes(category) && <option value={category}>{category}</option>}
              {categories.map((c: string) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label>Precio de venta (COP)<NumberInput value={price} onChange={setPrice} /></label>
          <label>Descripción (opcional)
            <input value={description} maxLength={200} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDescription(e.target.value)} />
          </label>
          <label className="inline-check"><input type="checkbox" checked={available} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setAvailable(e.target.checked)} /> Disponible para vender</label>
          {error && <p className="auth-feedback error" role="alert">{error}</p>}
          <button className="primary-button full-width" type="submit" disabled={busy}><Save size={16} /> Guardar cambios</button>
          {confirmRemove ? (
            <div className="inventory-preview">
              <span>¿Quitar «{product.name}» de la carta? Las ventas ya hechas no se pierden.</span>
              <button className="outline-button" type="button" disabled={busy} onClick={() => void send(false)}><Trash2 size={15} /> Sí, quitar de la carta</button>
              <button className="outline-button" type="button" onClick={() => setConfirmRemove(false)}>No</button>
            </div>
          ) : (
            <button className="outline-button" type="button" disabled={busy} onClick={() => setConfirmRemove(true)}><Trash2 size={15} /> Quitar de la carta</button>
          )}
        </form>
      </div>
    </div>
  );
}
