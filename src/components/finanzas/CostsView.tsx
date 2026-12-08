import { useEffect, useMemo, useState } from 'react';
import '@/components/finanzas/finance.css';
import '@/components/finanzas/costs.css';
import { formatCurrency } from '@/lib/format';
import { fetchProductCosts, type ProductCost } from '@/lib/productCosts';

type Sort = 'categoria' | 'costo_alto' | 'margen_bajo';

/** Costo de insumos de cada producto de la carta. Solo propietario. */
export function CostsView() {
  const [rows, setRows] = useState<ProductCost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('categoria');

  useEffect(() => {
    void fetchProductCosts().then(({ data, error: failure }) => { setRows(data); setError(failure); setLoading(false); });
  }, []);

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = rows.filter((row: ProductCost) => term === '' || row.name.toLowerCase().includes(term) || row.category.toLowerCase().includes(term));
    if (sort === 'costo_alto') return [...filtered].sort((a: ProductCost, b: ProductCost) => (b.cost_pct ?? -1) - (a.cost_pct ?? -1));
    if (sort === 'margen_bajo') return [...filtered].sort((a: ProductCost, b: ProductCost) => a.margin_cop - b.margin_cop);
    return filtered;
  }, [rows, search, sort]);

  const withoutRecipe = rows.filter((row: ProductCost) => row.lines === 0).length;
  const incomplete = rows.filter((row: ProductCost) => row.lines > 0 && row.missing).length;

  return (
    <div className="page-wrap">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Administración · solo propietario</p>
          <h1>Costos por producto</h1>
          <p className="muted">Cuánto cuestan los insumos de cada producto, según su receta y el costo actual de cada insumo.</p>
        </div>
      </div>
      <div className="fin-controls">
        <input className="costs-search" aria-label="Buscar producto" placeholder="Buscar producto o categoría" value={search} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)} />
        <button type="button" className={`chip ${sort === 'categoria' ? 'active' : ''}`} onClick={() => setSort('categoria')}>Por categoría</button>
        <button type="button" className={`chip ${sort === 'costo_alto' ? 'active' : ''}`} onClick={() => setSort('costo_alto')}>Costo más alto (%)</button>
        <button type="button" className={`chip ${sort === 'margen_bajo' ? 'active' : ''}`} onClick={() => setSort('margen_bajo')}>Menos ganancia</button>
      </div>
      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {loading && <p className="muted">Cargando costos...</p>}
      {!loading && !error && (
        <>
          {(withoutRecipe > 0 || incomplete > 0) && <p className="fin-note">{withoutRecipe > 0 ? `${withoutRecipe} producto(s) sin receta (costo 0). ` : ''}{incomplete > 0 ? `${incomplete} producto(s) con insumos sin costo cargado: su costo real es mayor.` : ''}</p>}
          <section className="panel costs-panel">
            <table className="costs-table">
              <thead><tr><th>Producto</th><th>Categoría</th><th className="num">Precio</th><th className="num">Costo</th><th className="num">Ganancia</th><th className="num">Costo %</th><th>Avisos</th></tr></thead>
              <tbody>
                {shown.map((row: ProductCost) => {
                  const notes = [row.lines === 0 ? 'Sin receta: no descuenta inventario' : row.missing ? `Sin costo cargado: ${row.missing}` : '', row.has_options ? 'No incluye las opciones a escoger' : ''].filter(Boolean).join(' · ');
                  const tone = row.cost_pct === null ? '' : row.cost_pct > 40 ? 'bad' : row.cost_pct > 30 ? 'warn' : '';
                  return (
                    <tr key={row.product_id}>
                      <td className="name"><strong>{row.name}</strong>{row.is_combo && <small>Combo</small>}</td>
                      <td className="cat">{row.category}</td>
                      <td className="num" data-label="Precio">{formatCurrency(row.price_cop)}</td>
                      <td className="num" data-label="Costo">{formatCurrency(Math.round(row.cost_cop))}</td>
                      <td className="num" data-label="Ganancia">{formatCurrency(Math.round(row.margin_cop))}</td>
                      <td className="num" data-label="Costo %">{row.cost_pct === null || row.cost_cop === 0 ? '—' : <span className={`costs-pill ${tone}`}>{row.cost_pct.toLocaleString('es-CO')} %</span>}</td>
                      <td className="notes">{notes}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          <p className="fin-note">El costo no incluye mano de obra ni gastos fijos. Si un insumo no tiene costo, aparece en "Avisos" y el costo real es mayor.</p>
        </>
      )}
    </div>
  );
}
