import { NumberInput } from '@/components/NumberInput';
import { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import '@/components/salon/account.css';
import {
  fetchItemRecipeUsage,
  formatQuantity,
  movementLabels,
  registerInventoryMovement,
  type InventoryItem,
  type MovementKind,
} from '@/lib/inventory';
import { formatCurrency } from '@/lib/format';
import { FormProblem } from '@/components/FormProblem';
import { parseDecimalText } from '@/lib/formProblems';

import { buyUnitsForItem, type BuyUnit } from '@/lib/units';
import { CategoryFields } from '@/components/inventory/CategoryFields';
import { setItemCategory } from '@/lib/accounting';
const round4 = (value: number): number => Math.round(value * 10000) / 10000;
/** Fecha de hoy en Colombia como AAAA-MM-DD (para el selector de fecha de la compra). */
const todayInBogota = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const kindOptions: { value: MovementKind; hint: string }[] = [
  { value: 'purchase', hint: 'Suma al stock y actualiza el costo unitario.' },
  { value: 'waste', hint: 'Resta lo que se dañó, caducó o se botó.' },
  { value: 'adjustment', hint: 'Corrige el stock después de contar. Usa un valor negativo para restar.' },
];

type MovementDialogProps = {
  item: InventoryItem;
  onRegistered: () => Promise<void>;
  onClose: () => void;
};

export function MovementDialog({ item, onRegistered, onClose }: MovementDialogProps) {
  const [kind, setKind] = useState<MovementKind>('purchase');
  const [quantity, setQuantity] = useState('');
  // El costo empieza vacío en cada registro: cada compra puede tener un valor distinto.
  const [unitCost, setUnitCost] = useState('');
  const [recipeUses, setRecipeUses] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    void fetchItemRecipeUsage(item.id).then((count) => { if (active) setRecipeUses(count); });
    return () => { active = false; };
  }, [item.id]);
  const [note, setNote] = useState('');
  const today = todayInBogota();
  const [purchaseDate, setPurchaseDate] = useState(today);
  const [categoryCode, setCategoryCode] = useState(item.accounting_category_code ? String(item.accounting_category_code) : '');
  const [charges, setCharges] = useState(item.charges_to_product ?? false);
  const buyUnits = buyUnitsForItem(item);
  const [buyUnitId, setBuyUnitId] = useState(buyUnits[0]?.id ?? '');
  const [kilos, setKilos] = useState('');
  const [total, setTotal] = useState('');
  const [perKilo, setPerKilo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buyUnit = buyUnits.find((u: BuyUnit) => u.id === buyUnitId) ?? buyUnits[0];
  const factor = buyUnit ? buyUnit.factor : null;
  const weightMode = buyUnit !== undefined && kind === 'purchase';
  const kilosNumber = parseDecimalText(kilos);
  const totalNumber = parseDecimalText(total);
  // Calculado desde kilos y valor: cantidad en la unidad del insumo y costo por esa unidad (ej. por gramo)
  const weightQuantity = weightMode && kilosNumber > 0 && factor !== null ? round4(kilosNumber * factor) : NaN;
  const weightCost = weightMode && Number.isFinite(weightQuantity) && weightQuantity > 0 && totalNumber >= 0 ? round4(totalNumber / weightQuantity) : NaN;

  const changeKilos = (raw: string): void => {
    setKilos(raw);
    const k = parseDecimalText(raw);
    const pk = parseDecimalText(perKilo);
    if (k > 0 && Number.isFinite(pk)) setTotal(String(Math.round(k * pk)));
    else if (k > 0 && Number.isFinite(totalNumber)) setPerKilo(String(round4(totalNumber / k)));
  };
  const changeTotal = (raw: string): void => {
    setTotal(raw);
    const t = parseDecimalText(raw);
    setPerKilo(kilosNumber > 0 && Number.isFinite(t) ? String(round4(t / kilosNumber)) : '');
  };
  const changePerKilo = (raw: string): void => {
    setPerKilo(raw);
    const pk = parseDecimalText(raw);
    setTotal(kilosNumber > 0 && Number.isFinite(pk) ? String(Math.round(kilosNumber * pk)) : '');
  };

  // Acepta coma o punto como decimal (1,5 o 1.5)
  const parsedQuantity = weightMode ? weightQuantity : Number(quantity.trim().replace(',', '.'));
  const quantityValid = (weightMode || quantity.trim() !== '') && Number.isFinite(parsedQuantity) && parsedQuantity !== 0 && Math.abs(parsedQuantity) <= 1000000
    && (kind === 'adjustment' || parsedQuantity > 0);
  // El costo por unidad admite decimales (ej. $26,8 por gramo); se guarda con 4 decimales
  const parsedCost = weightMode ? weightCost : round4(Number(unitCost.trim().replace(',', '.')));
  const costValid = kind !== 'purchase' || ((weightMode || unitCost.trim() !== '') && Number.isFinite(parsedCost) && parsedCost >= 0);
  const problem = weightMode
    ? (kilos.trim() === '' ? `Escribe cuántas ${buyUnit?.plural.toLowerCase() ?? 'unidades'} compraste.` : !(kilosNumber > 0) ? `La cantidad debe ser un número mayor que 0 (ej. 2,5).` : total.trim() === '' ? `Escribe el valor total pagado o el valor por ${buyUnit?.singular ?? 'unidad'}.` : !Number.isFinite(totalNumber) || totalNumber < 0 ? 'El valor debe ser un número igual o mayor que 0.' : null)
    : quantity.trim() === '' ? null
    : !Number.isFinite(parsedQuantity) || parsedQuantity === 0 ? 'La cantidad no es válida.'
    : kind !== 'adjustment' && parsedQuantity < 0 ? 'La cantidad debe ser mayor que cero (para restar usa Conteo/Ajuste).'
    : Math.abs(parsedQuantity) > 1000000 ? 'La cantidad es demasiado grande.'
    : !costValid ? 'Escribe el costo por unidad (un número, puede ser 0).'
    : null;
  const dateValid = kind !== 'purchase' || (purchaseDate !== '' && purchaseDate <= today);
  const canSubmit = quantityValid && costValid && dateValid && !busy;

  const effect = quantityValid
    ? kind === 'waste' ? -parsedQuantity : parsedQuantity
    : 0;
  const stockAfter = item.current_stock + effect;
  const hint = kindOptions.find((option) => option.value === kind)?.hint ?? '';

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    const failure = await registerInventoryMovement(
      item.id,
      kind,
      parsedQuantity,
      kind === 'purchase' ? parsedCost : null,
      note.trim() || null,
      kind === 'purchase' && purchaseDate && purchaseDate < today ? purchaseDate : null,
    );
    if (failure) {
      setError(failure);
      setBusy(false);
      return;
    }
    // Si cambió la categoría contable del insumo en este formulario, se guarda en el insumo.
    if (kind === 'purchase' && categoryCode !== (item.accounting_category_code ? String(item.accounting_category_code) : '')) {
      await setItemCategory(item.id, categoryCode === '' ? null : Number(categoryCode), categoryCode === '' ? null : charges);
    }
    await onRegistered();
  };

  return (
    <div className="account-modal-layer" role="dialog" aria-modal="true" aria-label={`Registrar movimiento de ${item.name}`}>
      <form className="account-modal inventory-modal" onSubmit={(event: React.FormEvent<HTMLFormElement>) => void submit(event)}>
        <header className="account-header">
          <div>
            <p className="eyebrow">Registrar</p>
            <h2>{item.name}</h2>
          </div>
          <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose}><X size={17} /></button>
        </header>

        <div className="inventory-form">
          <div className="payment-methods" role="group" aria-label="Tipo de movimiento">
            {kindOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={kind === option.value}
                className={kind === option.value ? 'selected' : ''}
                onClick={() => setKind(option.value)}
              >
                <span>{movementLabels[option.value]}</span>
              </button>
            ))}
          </div>
          <p className="payment-hint">{hint}</p>
          {recipeUses === 0 && (
            <p className="similar-unit-warning" role="alert"><AlertTriangle size={14} /> «{item.name}» no está en ninguna receta ni cocina, así que no se descuenta cuando vendes. Créale una receta en la pestaña Recetas para que el inventario baje solo.</p>
          )}

          {weightMode ? (
            <>
              <div className="inventory-form-row">
                <label>
                  Unidad de compra
                  <select value={buyUnit?.id} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => { setBuyUnitId(event.target.value); setKilos(''); setTotal(''); setPerKilo(''); }}>
                    {buyUnits.map((u: BuyUnit) => <option key={u.id} value={u.id}>{u.plural}</option>)}
                  </select>
                </label>
                <label>
                  {buyUnit?.plural} compradas
                  <NumberInput value={kilos} onChange={changeKilos} decimals />
                </label>
                <label>
                  Valor total pagado
                  <NumberInput value={total} onChange={changeTotal} />
                </label>
                <label>
                  Valor por {buyUnit?.singular}
                  <NumberInput value={perKilo} onChange={changePerKilo} decimals />
                </label>
              </div>
              {Number.isFinite(weightQuantity) && Number.isFinite(weightCost) && (
                <p className="payment-hint">
                  {kilosNumber.toLocaleString('es-CO', { maximumFractionDigits: 3 })} {buyUnit?.plural.toLowerCase()} = se guardan <strong>{formatQuantity(weightQuantity, item.unit)}</strong> en el inventario, a <strong>${weightCost.toLocaleString('es-CO', { maximumFractionDigits: 4 })} por {item.unit}</strong>.
                </p>
              )}
            </>
          ) : (
          <div className="inventory-form-row">
            <label>
              Cantidad ({item.unit})
              <NumberInput value={quantity} onChange={setQuantity} decimals negative={kind === 'adjustment'} />
            </label>
            {kind === 'purchase' && (
              <label>
                Costo por {item.unit}
                <NumberInput value={unitCost} onChange={setUnitCost} decimals />
                {item.unit_cost_cop > 0 && <small>Último costo: ${item.unit_cost_cop.toLocaleString('es-CO', { maximumFractionDigits: 4 })} por {item.unit}</small>}
              </label>
            )}
          </div>
          )}

          {kind === 'purchase' && <CategoryFields code={categoryCode} onCodeChange={setCategoryCode} charges={charges} onChargesChange={setCharges} label="Categoría contable de este insumo" />}

          {kind === 'purchase' && (
            <label>
              Fecha de la compra
              <input type="date" value={purchaseDate} max={today} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setPurchaseDate(event.target.value)} />
              <small>{purchaseDate < today ? 'La compra queda registrada en esa fecha. El costo del insumo solo cambia si es la compra más reciente.' : 'Hoy. Cámbiala si la compra fue otro día.'}</small>
            </label>
          )}

          <label>
            Nota (opcional)
            <input value={note} maxLength={200} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setNote(event.target.value)} placeholder="Ej. Proveedor del martes" />
          </label>

          <div className="inventory-preview">
            <span>Stock actual {formatQuantity(item.current_stock, item.unit)}</span>
            <strong>Quedará en {formatQuantity(stockAfter, item.unit)}</strong>
            {kind === 'purchase' && quantityValid && costValid && (
              <small>Costo de esta compra {formatCurrency(Math.round(parsedQuantity * parsedCost))}{item.unit !== 'unidad' && parsedCost > 0 ? ` · $${parsedCost.toLocaleString('es-CO', { maximumFractionDigits: 4 })} por ${item.unit}` : ''}</small>
            )}
          </div>
        </div>

        <FormProblem message={problem} />
        {error && <p className="auth-feedback error" role="alert">{error}</p>}

        <div className="inventory-form-footer">
          <button className="primary-button full-width" type="submit" disabled={!canSubmit}>
            {busy ? 'Guardando...' : kind === 'purchase' ? 'Guardar compra' : kind === 'waste' ? 'Guardar merma' : 'Guardar conteo'}
          </button>
        </div>
      </form>
    </div>
  );
}
