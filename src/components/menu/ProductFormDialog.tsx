import { useEffect, useMemo, useState } from 'react';
import { Save, X } from 'lucide-react';
import { NumberInput } from '@/components/NumberInput';
import { FormProblem } from '@/components/FormProblem';
import { fetchProductFormOptions, saveProduct, type FormOption } from '@/lib/productForm';
import '@/components/salon/account.css';
import '@/components/inventory/inventory.css';

/** Crear un producto de la carta (propietario y gerente). La categoría se escoge o se escribe nueva. */
export function ProductFormDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [options, setOptions] = useState<FormOption[]>([]);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [price, setPrice] = useState('');
  const [description, setDescription] = useState('');
  const [itemId, setItemId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetchProductFormOptions().then((result) => { setOptions(result.options); setError(result.error); });
  }, []);

  const categories = useMemo(() => options.filter((o: FormOption) => o.kind === 'categoria'), [options]);
  const items = useMemo(() => options.filter((o: FormOption) => o.kind === 'insumo'), [options]);
  const unit = items.find((i: FormOption) => i.id === itemId)?.unit ?? '';

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    if (!name.trim()) { setError('Escribe el nombre del producto.'); return; }
    if (!category.trim()) { setError('Escoge o escribe la categoría.'); return; }
    if (price.trim() === '') { setError('Escribe el precio de venta.'); return; }
    if (itemId && !(Number(quantity) > 0)) { setError('Escribe cuánto insumo gasta cada venta.'); return; }
    setBusy(true);
    const failure = await saveProduct({ name, category, price: Math.round(Number(price)), description, itemId: itemId || null, quantity: itemId ? Number(quantity) : null });
    setBusy(false);
    if (failure) { setError(failure); return; }
    onSaved();
    onClose();
  };

  return (
    <div className="account-modal-layer" role="dialog" aria-modal="true" aria-label="Nuevo producto">
      <div className="account-modal">
        <header className="account-header">
          <div><p className="eyebrow">Carta</p><h2>Nuevo producto</h2></div>
          <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose}><X size={18} /></button>
        </header>
        <form className="inventory-form" onSubmit={(event: React.FormEvent<HTMLFormElement>) => void submit(event)}>
          <label>Nombre
            <input value={name} maxLength={120} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)} placeholder="Arepa" />
          </label>
          <label>Categoría (escoge una o escribe una nueva)
            <input list="product-form-categories" value={category} maxLength={80} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCategory(e.target.value)} placeholder="Onces" />
            <datalist id="product-form-categories">{categories.map((c: FormOption) => <option key={c.id} value={c.name} />)}</datalist>
          </label>
          <label>Precio de venta (COP)
            <NumberInput value={price} onChange={setPrice} aria-label="Precio de venta" />
          </label>
          <label>Descripción (opcional)
            <input value={description} maxLength={300} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDescription(e.target.value)} />
          </label>
          <label>Insumo de inventario que descuenta (opcional)
            <select value={itemId} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setItemId(e.target.value)}>
              <option value="">Sin insumo (la receta se agrega después)</option>
              {items.map((i: FormOption) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
            </select>
          </label>
          {itemId && (
            <label>Cuánto gasta cada venta ({unit})
              <NumberInput value={quantity} onChange={setQuantity} decimals aria-label="Cantidad de insumo por venta" />
            </label>
          )}
          <FormProblem message={error} />
          <button className="primary-button" type="submit" disabled={busy}><Save size={16} /> {busy ? 'Guardando…' : 'Crear producto'}</button>
        </form>
      </div>
    </div>
  );
}
