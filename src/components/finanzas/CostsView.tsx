import { useEffect, useMemo, useState } from 'react';
import '@/components/finanzas/finance.css';
import '@/components/finanzas/costs.css';
import { formatCurrency } from '@/lib/format';
import { fetchManagement, type ManagementReport } from '@/lib/finance';
import { currentBreakdown, defaultPricingRules, fetchProductCosts, ingredientShare, suggestPrice, type PricingRules, type ProductCost } from '@/lib/productCosts';

const RULES_KEY = 'nexora.pricingRules';
const loadRules = (): PricingRules => {
  try {
    const saved = JSON.parse(window.localStorage.getItem(RULES_KEY) ?? 'null') as Partial<PricingRules> | null;
    return saved ? { ...defaultPricingRules, ...saved } : defaultPricingRules;
  } catch { return defaultPricingRules; }
};
const bogotaToday = (): string => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
const monthName = (iso: string): string => new Date(`${iso.slice(0, 7)}-15T12:00:00`).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });
const pct = (value: number): string => `${value.toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`;

type Sort = 'categoria' | 'costo_alto' | 'margen_bajo';

/** Costo de insumos de cada producto de la carta. Solo propietario. */
export function CostsView() {
  const [rows, setRows] = useState<ProductCost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('categoria');
  const [rules, setRules] = useState<PricingRules>(loadRules);
  const setRule = (key: 'opexPct' | 'profitPct' | 'taxPct', raw: string): void => {
    const value = Math.min(Math.max(Number(raw.replace(',', '.')) || 0, 0), 99);
    setRules((current: PricingRules) => ({ ...current, [key]: value }));
  };
  useEffect(() => { try { window.localStorage.setItem(RULES_KEY, JSON.stringify(rules)); } catch { /* sin almacenamiento: se usan los valores de esta sesión */ } }, [rules]);
  const share = ingredientShare(rules);

  // Gastos operativos reales: (gastos operativos + nómina) ÷ ventas, con los datos del reporte gerencial.
  const [realFrom, setRealFrom] = useState('2026-08-01');
  const [realTo, setRealTo] = useState(bogotaToday);
  const [real, setReal] = useState<ManagementReport | null>(null);
  const [realBusy, setRealBusy] = useState(false);
  const [realError, setRealError] = useState<string | null>(null);
  const calculateReal = async (): Promise<void> => {
    setRealBusy(true); setRealError(null);
    const result = await fetchManagement(realFrom, realTo);
    setRealBusy(false);
    if (result.error || !result.data) { setRealError(result.error ?? 'No hay datos para ese rango.'); return; }
    setReal(result.data);
  };
  const realTotals = real ? real.by_month.reduce((acc, m) => ({ sales: acc.sales + Number(m.sales), cogs: acc.cogs + Number(m.cogs), opex: acc.opex + Number(m.opex), payroll: acc.payroll + Number(m.payroll) }), { sales: 0, cogs: 0, opex: 0, payroll: 0 }) : null;
  const realOpexPct = realTotals && realTotals.sales > 0 ? ((realTotals.opex + realTotals.payroll) / realTotals.sales) * 100 : null;
  const realCogsPct = realTotals && realTotals.sales > 0 ? (realTotals.cogs / realTotals.sales) * 100 : null;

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
      <section className="panel costs-rules" style={{ padding: 16, marginBottom: 12 }}>
        <h2>Precio sugerido</h2>
        <p className="muted">Precio base = costo de insumos ÷ parte de la venta para insumos. Luego se suma el impoconsumo sobre ese precio base.</p>
        <div className="fin-controls">
          <label>Gastos operativos (% de la venta)<input inputMode="decimal" value={rules.opexPct} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setRule('opexPct', event.target.value)} /></label>
          <label>Ganancia neta que quieres (%)<input inputMode="decimal" value={rules.profitPct} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setRule('profitPct', event.target.value)} /></label>
          <label>Impoconsumo (%)<input inputMode="decimal" value={rules.taxPct} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setRule('taxPct', event.target.value)} /></label>
          <label className="combo-check"><input type="checkbox" checked={rules.roundTo100} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setRules({ ...rules, roundTo100: event.target.checked })} /> Redondear hacia arriba a $100</label>
        </div>
        <div className="costs-real">
          <h3>Calcular los gastos con mis datos reales</h3>
          <p className="muted">Gastos operativos reales = (gastos operativos + nómina) ÷ ventas, según el reporte gerencial. No incluye costo de insumos ni inversión (adecuaciones y activos fijos).</p>
          <div className="fin-controls">
            <label>Desde<input type="date" value={realFrom} max={realTo} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setRealFrom(event.target.value)} /></label>
            <label>Hasta<input type="date" value={realTo} min={realFrom} max={bogotaToday()} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setRealTo(event.target.value)} /></label>
            <button type="button" className="outline-button" disabled={realBusy || realFrom === '' || realTo === '' || realFrom > realTo} onClick={() => void calculateReal()}>{realBusy ? 'Calculando...' : 'Calcular'}</button>
          </div>
          {realError && <p className="auth-feedback error" role="alert">{realError}</p>}
          {real && realTotals && (realOpexPct === null
            ? <p className="muted">No hay ventas en ese rango.</p>
            : (
              <>
                <div className="fin-cards">
                  <div className="fin-card"><span>Ventas</span><strong>{formatCurrency(Math.round(realTotals.sales))}</strong></div>
                  <div className="fin-card"><span>Gastos operativos</span><strong>{formatCurrency(Math.round(realTotals.opex))}</strong></div>
                  <div className="fin-card"><span>Nómina</span><strong>{formatCurrency(Math.round(realTotals.payroll))}</strong></div>
                  <div className="fin-card"><span>Gastos reales / ventas</span><strong>{pct(realOpexPct)}</strong><small>costo de insumos hoy: {pct(realCogsPct ?? 0)}</small></div>
                </div>
                <table className="costs-table">
                  <thead><tr><th>Mes</th><th className="num">Ventas</th><th className="num">Gastos op.</th><th className="num">Nómina</th><th className="num">Gastos %</th></tr></thead>
                  <tbody>{real.by_month.map((m) => (
                    <tr key={m.month}><td>{monthName(m.month)}</td><td className="num">{formatCurrency(Math.round(Number(m.sales)))}</td><td className="num">{formatCurrency(Math.round(Number(m.opex)))}</td><td className="num">{formatCurrency(Math.round(Number(m.payroll)))}</td><td className="num">{Number(m.sales) > 0 ? pct(((Number(m.opex) + Number(m.payroll)) / Number(m.sales)) * 100) : '—'}</td></tr>
                  ))}</tbody>
                </table>
                <button type="button" className="primary-button" onClick={() => setRule('opexPct', String(Math.round(realOpexPct * 10) / 10))}>Usar {pct(realOpexPct)} como gastos operativos</button>
                <p className="fin-note">Si todavía no cargaste arriendo y servicios en la app, o hay meses a medias, el porcentaje real sale más bajo de lo que es. Revisa que los meses estén completos.</p>
              </>
            ))}
        </div>
        {share === null
          ? <p className="auth-feedback error" role="alert">Gastos + ganancia deben sumar menos de 100 %: así no queda nada para los insumos.</p>
          : <p className="fin-note">Reparto del precio base: insumos <b>{pct(share)}</b> · gastos <b>{pct(rules.opexPct)}</b> · ganancia <b>{pct(rules.profitPct)}</b>. Ejemplo: insumos de $4.800 → base $16.000 + impoconsumo $1.280 = <b>$17.280</b>.</p>}
      </section>
      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {loading && <p className="muted">Cargando costos...</p>}
      {!loading && !error && (
        <>
          {(withoutRecipe > 0 || incomplete > 0) && <p className="fin-note">{withoutRecipe > 0 ? `${withoutRecipe} producto(s) sin receta (costo 0). ` : ''}{incomplete > 0 ? `${incomplete} producto(s) con insumos sin costo cargado: su costo real es mayor.` : ''}</p>}
          <section className="panel costs-panel">
            <table className="costs-table">
              <thead><tr><th>Producto</th><th>Categoría</th><th className="num">Precio</th><th className="num">Costo</th><th className="num">Ganancia</th><th className="num">Costo %</th><th className="num">Precio base</th><th className="num">Impoconsumo</th><th className="num">Precio sugerido</th><th className="num">Frente al actual</th><th>Reparto hoy (insumos · gastos · ganancia)</th><th>Avisos</th></tr></thead>
              <tbody>
                {shown.map((row: ProductCost) => {
                  const notes = [row.lines === 0 ? 'Sin receta: no descuenta inventario' : row.missing ? `Sin costo cargado: ${row.missing}` : '', row.has_options ? 'No incluye las opciones a escoger' : ''].filter(Boolean).join(' · ');
                  const tone = row.cost_pct === null ? '' : row.cost_pct > 40 ? 'bad' : row.cost_pct > 30 ? 'warn' : '';
                  const suggestion = suggestPrice(row.cost_cop, rules);
                  const diff = suggestion ? suggestion.final - row.price_cop : null;
                  const now = row.cost_cop > 0 ? currentBreakdown(row.price_cop, row.cost_cop, rules) : null;
                  return (
                    <tr key={row.product_id}>
                      <td className="name"><strong>{row.name}</strong>{row.is_combo && <small>Combo</small>}</td>
                      <td className="cat">{row.category}</td>
                      <td className="num" data-label="Precio">{formatCurrency(row.price_cop)}</td>
                      <td className="num" data-label="Costo">{formatCurrency(Math.round(row.cost_cop))}</td>
                      <td className="num" data-label="Ganancia">{formatCurrency(Math.round(row.margin_cop))}</td>
                      <td className="num" data-label="Costo %">{row.cost_pct === null || row.cost_cop === 0 ? '—' : <span className={`costs-pill ${tone}`}>{row.cost_pct.toLocaleString('es-CO')} %</span>}</td>
                      <td className="num" data-label="Precio base">{suggestion ? formatCurrency(suggestion.base) : '—'}</td>
                      <td className="num" data-label="Impoconsumo">{suggestion ? formatCurrency(suggestion.tax) : '—'}</td>
                      <td className="num" data-label="Precio sugerido"><strong>{suggestion ? formatCurrency(suggestion.final) : '—'}</strong></td>
                      <td className="num" data-label="Frente al actual">{diff === null ? '—' : <span className={`costs-pill ${diff > 0 ? 'warn' : ''}`}>{diff > 0 ? '+' : ''}{formatCurrency(diff)}</span>}</td>
                      <td data-label="Reparto hoy">{now ? <span className={now.profitPct < rules.profitPct ? 'costs-pill warn' : ''}>{pct(now.ingredientsPct)} · {pct(now.opexPct)} · {pct(now.profitPct)}</span> : '—'}</td>
                      <td className="notes">{notes}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          <p className="fin-note">El costo no incluye mano de obra ni gastos fijos. El precio sugerido y el reparto usan los porcentajes de arriba (se guardan en este navegador); "Frente al actual" es cuánto subiría (+) o bajaría el precio de la carta. En el reparto de hoy, los gastos se asumen en el porcentaje que escribiste y la ganancia es lo que sobra. Si un insumo no tiene costo, aparece en "Avisos" y el costo real es mayor.</p>
        </>
      )}
    </div>
  );
}
