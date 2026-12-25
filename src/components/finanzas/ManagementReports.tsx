import { useEffect, useMemo, useState } from 'react';
import { formatCurrency } from '@/lib/format';
import { fetchAccountingCategories, type AccountingCategory } from '@/lib/accounting';
import { fetchManagement, monthLabel, orderTypeLabels, type ManagementReport } from '@/lib/finance';

type Section = 'resultados' | 'meses' | 'categorias' | 'ventas';
const sections: [Section, string][] = [['resultados', 'Estado de resultados'], ['meses', 'Mes a mes'], ['categorias', 'Categorías contables'], ['ventas', 'Ventas']];
const weekdays = ['', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const pct = (part: number, whole: number): string => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '—');
const money = (value: number): string => formatCurrency(Math.round(value));
const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

/** Reportes gerenciales: estado de resultados, mes a mes, categorías contables (como la hoja RESUMEN del Excel) y ventas. */
export function ManagementReports({ from, to }: { from: string; to: string }) {
  const [section, setSection] = useState<Section>('resultados');
  const [report, setReport] = useState<ManagementReport | null>(null);
  const [categories, setCategories] = useState<AccountingCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void Promise.all([fetchManagement(from, to), fetchAccountingCategories()]).then(([result, cats]) => {
      if (cancelled) return;
      setReport(result.data);
      setError(result.error);
      setCategories(cats);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [from, to]);

  const t = useMemo(() => {
    const months = report?.by_month ?? [];
    const sales = sum(months.map((m) => Number(m.sales)));
    const cogs = sum(months.map((m) => Number(m.cogs)));
    const opex = sum(months.map((m) => Number(m.opex)));
    const payroll = sum(months.map((m) => Number(m.payroll)));
    const invest = sum(months.map((m) => Number(m.invest)));
    const orders = sum(months.map((m) => Number(m.orders)));
    const gross = sales - cogs;
    const operating = gross - opex - payroll;
    const fixed = opex + payroll;
    const breakEven = gross > 0 && sales > 0 ? fixed / (gross / sales) : null;
    return { sales, cogs, opex, payroll, invest, orders, gross, operating, fixed, breakEven };
  }, [report]);

  const accountTotal = (code: number): number => Number(report?.by_account.find((a) => a.code === code)?.total ?? 0);
  const accountName = (code: number): string => (code === 0 ? 'Sin categoría contable' : categories.find((c) => c.code === code)?.name ?? `Categoría ${code}`);
  const rows = (...codes: number[]) => codes.map((code) => ({ code, total: accountTotal(code) })).filter((row) => row.total !== 0);

  if (loading) return <p className="muted">Cargando reportes gerenciales...</p>;
  if (error || !report) {
    return <p className="auth-feedback error" role="alert">{error ?? 'No se pudo cargar el reporte.'} Si dice que no existe la función, falta correr el SQL 191.</p>;
  }

  return (
    <>
      <div className="fin-controls">
        {sections.map(([key, label]) => (
          <button key={key} className={`chip ${section === key ? 'active' : ''}`} type="button" onClick={() => setSection(key)}>{label}</button>
        ))}
      </div>

      {section === 'resultados' && (
        <>
          <div className="fin-cards">
            <div className="fin-card"><span>Ventas</span><strong>{money(t.sales)}</strong><small>{t.orders} pedidos</small></div>
            <div className="fin-card"><span>Utilidad bruta</span><strong>{money(t.gross)}</strong><small>margen {pct(t.gross, t.sales)}</small></div>
            <div className={`fin-card ${t.operating < 0 ? 'negative' : 'positive'}`}><span>Utilidad operativa</span><strong>{money(t.operating)}</strong><small>margen {pct(t.operating, t.sales)}</small></div>
            <div className="fin-card"><span>Punto de equilibrio</span><strong>{t.breakEven === null ? '—' : money(t.breakEven)}</strong><small>ventas para cubrir gastos y nómina</small></div>
          </div>
          <section className="panel">
            <h2>Estado de resultados</h2>
            <table className="fin-table"><tbody>
              <tr><td><strong>Ventas</strong></td><td className="num"><strong>{money(t.sales)}</strong></td><td className="num">100%</td></tr>
              <tr><td>(−) Costo de ventas (materia prima y empaques comprados)</td><td className="num">{money(t.cogs)}</td><td className="num">{pct(t.cogs, t.sales)}</td></tr>
              <tr><td><strong>= Utilidad bruta</strong></td><td className="num"><strong>{money(t.gross)}</strong></td><td className="num">{pct(t.gross, t.sales)}</td></tr>
              {rows(3, 4, 5, 6, 0).map((row) => (
                <tr key={row.code}><td style={{ paddingLeft: 18 }}>(−) {accountName(row.code)}</td><td className="num">{money(row.total)}</td><td className="num">{pct(row.total, t.sales)}</td></tr>
              ))}
              <tr><td style={{ paddingLeft: 18 }}>(−) Nómina (horas pagadas)</td><td className="num">{money(t.payroll)}</td><td className="num">{pct(t.payroll, t.sales)}</td></tr>
              <tr><td><strong>= Utilidad operativa</strong></td><td className="num"><strong>{money(t.operating)}</strong></td><td className="num">{pct(t.operating, t.sales)}</td></tr>
              {rows(7, 8).map((row) => (
                <tr key={row.code}><td style={{ paddingLeft: 18 }}>(−) Inversión: {accountName(row.code)}</td><td className="num">{money(row.total)}</td><td className="num">{pct(row.total, t.sales)}</td></tr>
              ))}
              <tr><td><strong>= Resultado después de inversión</strong></td><td className="num"><strong>{money(t.operating - t.invest)}</strong></td><td className="num">{pct(t.operating - t.invest, t.sales)}</td></tr>
            </tbody></table>
          </section>
          <p className="fin-note">El costo de ventas es lo que compraste en el período (no lo que consumiste), igual que en tu Excel. La inversión en adecuaciones y activos fijos se muestra aparte porque no es un gasto del mes; los activos fijos (categoría 8) se pueden recuperar al terminar el proyecto. Arriendo y servicios aparecen aquí solo si están registrados como gastos.</p>
        </>
      )}

      {section === 'meses' && (
        <section className="panel fin-scroll">
          <h2>Mes a mes</h2>
          <table className="fin-table">
            <thead><tr><th>Mes</th><th className="num">Ventas</th><th className="num">Costo de ventas</th><th className="num">Gastos operativos</th><th className="num">Nómina</th><th className="num">Utilidad operativa</th><th className="num">Inversión</th><th className="num">Resultado</th></tr></thead>
            <tbody>
              {report.by_month.map((m) => {
                const operating = Number(m.sales) - Number(m.cogs) - Number(m.opex) - Number(m.payroll);
                return (
                  <tr key={m.month}>
                    <td>{monthLabel(m.month.slice(0, 7))}</td><td className="num">{money(Number(m.sales))}</td><td className="num">{money(Number(m.cogs))}</td>
                    <td className="num">{money(Number(m.opex))}</td><td className="num">{money(Number(m.payroll))}</td>
                    <td className="num" style={{ color: operating < 0 ? '#b3321b' : undefined }}>{money(operating)}</td>
                    <td className="num">{money(Number(m.invest))}</td>
                    <td className="num" style={{ color: operating - Number(m.invest) < 0 ? '#b3321b' : undefined }}>{money(operating - Number(m.invest))}</td>
                  </tr>
                );
              })}
              <tr><td><strong>Total</strong></td><td className="num"><strong>{money(t.sales)}</strong></td><td className="num"><strong>{money(t.cogs)}</strong></td><td className="num"><strong>{money(t.opex)}</strong></td><td className="num"><strong>{money(t.payroll)}</strong></td><td className="num"><strong>{money(t.operating)}</strong></td><td className="num"><strong>{money(t.invest)}</strong></td><td className="num"><strong>{money(t.operating - t.invest)}</strong></td></tr>
            </tbody>
          </table>
        </section>
      )}

      {section === 'categorias' && (
        <>
          <section className="panel fin-scroll">
            <h2>Desglose contable por categoría</h2>
            <table className="fin-table">
              <thead><tr><th>Categoría</th><th>¿Carga al producto?</th><th className="num">Registros</th><th className="num">Total</th><th className="num">% del total</th></tr></thead>
              <tbody>
                {(() => {
                  const all = report.by_account;
                  const grand = sum(all.map((a) => Number(a.total)));
                  return (
                    <>
                      {all.map((a) => (
                        <tr key={a.code}>
                          <td>{accountName(a.code)}</td>
                          <td>{a.code === 0 ? '—' : categories.find((c) => c.code === a.code)?.charges_to_product ? 'Sí' : 'No'}</td>
                          <td className="num">{a.records}</td><td className="num">{money(Number(a.total))}</td><td className="num">{pct(Number(a.total), grand)}</td>
                        </tr>
                      ))}
                      <tr><td><strong>Total compras y gastos</strong></td><td></td><td className="num"><strong>{sum(all.map((a) => a.records))}</strong></td><td className="num"><strong>{money(grand)}</strong></td><td className="num">100%</td></tr>
                    </>
                  );
                })()}
              </tbody>
            </table>
          </section>
          <section className="panel">
            <h2>Resumen ejecutivo para costeo</h2>
            {(() => {
              const direct = accountTotal(1) + accountTotal(2);
              const operating = accountTotal(3) + accountTotal(4) + accountTotal(5) + accountTotal(6) + accountTotal(0);
              const invest = accountTotal(7) + accountTotal(8);
              const grand = direct + operating + invest;
              return (
                <table className="fin-table"><tbody>
                  <tr><td>A. Costo directo cargable al producto (categorías 1 y 2)</td><td className="num">{money(direct)}</td><td className="num">{pct(direct, grand)}</td></tr>
                  <tr><td>B. Gastos operativos del período (categorías 3 a 6 y sin categoría)</td><td className="num">{money(operating)}</td><td className="num">{pct(operating, grand)}</td></tr>
                  <tr><td>C. Inversión en adecuaciones (7) y activos fijos (8)</td><td className="num">{money(invest)}</td><td className="num">{pct(invest, grand)}</td></tr>
                  <tr><td style={{ paddingLeft: 18 }}>De la cual recuperable al finalizar (activos fijos, categoría 8)</td><td className="num">{money(accountTotal(8))}</td><td className="num">{pct(accountTotal(8), invest)}</td></tr>
                  <tr><td>Compras de consumo (A) vs. no consumo (B + C)</td><td className="num">{money(direct)} / {money(operating + invest)}</td><td className="num">{pct(direct, grand)} / {pct(operating + invest, grand)}</td></tr>
                </tbody></table>
              );
            })()}
          </section>
        </>
      )}

      {section === 'ventas' && (
        <>
          <div className="fin-cards">
            <div className="fin-card"><span>Ventas</span><strong>{money(t.sales)}</strong><small>{report.days_with_sales} días con ventas</small></div>
            <div className="fin-card"><span>Ticket promedio</span><strong>{t.orders > 0 ? money(t.sales / t.orders) : '—'}</strong><small>por pedido</small></div>
            <div className="fin-card"><span>Venta promedio por día</span><strong>{report.days_with_sales > 0 ? money(t.sales / report.days_with_sales) : '—'}</strong><small>días con ventas</small></div>
            <div className="fin-card"><span>Descuentos con cupones</span><strong>{money(Number(report.discounts_total))}</strong><small>ya descontados de las ventas</small></div>
          </div>
          <div className="fin-split">
            <section className="panel">
              <h2>Por tipo de pedido</h2>
              {report.by_order_type.length === 0 ? <p className="muted">Sin ventas en el período.</p> : (
                <table className="fin-table"><tbody>
                  {report.by_order_type.map((o) => (
                    <tr key={o.order_type}><td>{orderTypeLabels[o.order_type] ?? o.order_type}</td><td className="num">{o.orders} pedidos</td><td className="num">{money(Number(o.total))}</td><td className="num">{pct(Number(o.total), t.sales)}</td></tr>
                  ))}
                </tbody></table>
              )}
            </section>
            <section className="panel">
              <h2>Por día de la semana</h2>
              {report.by_weekday.length === 0 ? <p className="muted">Sin ventas en el período.</p> : (
                <table className="fin-table">
                  <thead><tr><th>Día</th><th className="num">Total</th><th className="num">Promedio por día</th></tr></thead>
                  <tbody>
                    {report.by_weekday.map((d) => (
                      <tr key={d.dow}><td>{weekdays[d.dow]}</td><td className="num">{money(Number(d.total))}</td><td className="num">{money(Number(d.total) / Math.max(1, d.days))}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>
        </>
      )}
    </>
  );
}
