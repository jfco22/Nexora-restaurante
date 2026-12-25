import { useEffect, useState } from 'react';
import { fetchAccountingCategories, type AccountingCategory } from '@/lib/accounting';

type Props = {
  /** Código de la categoría escogida ('' = sin categoría). */
  code: string;
  onCodeChange: (code: string) => void;
  /** Si se muestra la casilla "carga al costo del producto" (solo insumos). */
  charges?: boolean;
  onChargesChange?: (charges: boolean) => void;
  label?: string;
};

/** Categoría contable (una de las 7) y, para insumos, si carga al costo del producto. Se oculta si la tabla de categorías aún no existe. */
export function CategoryFields({ code, onCodeChange, charges, onChargesChange, label = 'Categoría contable' }: Props) {
  const [categories, setCategories] = useState<AccountingCategory[]>([]);
  useEffect(() => { void fetchAccountingCategories().then(setCategories); }, []);
  if (categories.length === 0) return null;
  const change = (value: string): void => {
    onCodeChange(value);
    const picked = categories.find((c: AccountingCategory) => String(c.code) === value);
    if (picked && onChargesChange) onChargesChange(picked.charges_to_product);
  };
  return (
    <>
      <label>{label}
        <select value={code} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => change(event.target.value)}>
          <option value="">Sin categoría</option>
          {categories.map((c: AccountingCategory) => <option key={c.code} value={String(c.code)}>{c.name}</option>)}
        </select>
      </label>
      {onChargesChange && (
        <label className="inline-check">
          <input type="checkbox" checked={charges ?? false} disabled={code === ''} onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChargesChange(event.target.checked)} /> Carga al costo del producto (receta)
        </label>
      )}
    </>
  );
}
