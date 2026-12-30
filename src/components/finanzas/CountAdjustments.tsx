import { useEffect, useState } from 'react';
import { formatCurrency } from '@/lib/format';
import { fetchCountAdjustments, type CountAdjustmentsReport } from '@/lib/countAdjustments';

const dayText = (iso: string): string => new Date(`${iso}T12:00:00`).toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
const dateTime = (iso: string): string => new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' });
const qty = (value: number): string => Number(value).toLocaleString('es-CO', { maximumFractionDigits: 3 });
const money = (value: number): string => formatCurrency(Number(value));

/** Ajustes por conteo: lo que faltó (pérdida) y lo que sobró en el inventario, valorado en plata. */
export function CountAdjustments({ from, to }: { from: string; to: string }) {
  const [report, setReport] = useState<CountAdjustmentsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchCountAdjustments(from, to).then((result) => { if (cancelled) return; setReport(result.report); setError(result.error); setLoading(false); });
    return () => { cancelled = true; };
  }, [from, to]);

  if (loading) return <p className="muted">Cargando ajustes por conteo...</p>;
  if (error) return <p className="auth-feedback error" role="alert">{error}</p>;
  if (!report || (report.short_count + report.over_count === 0 && report.waste_cop === 0)) return <p className="kitchen-empty">No hay ajustes por conteo en estas fechas.</p>;

  const lossTotal = Number(report.short_cop) + Number(report.waste_cop);
  return (
    <>
      <div className="fin-cards">
        <div className="fin-card negative"><span>Faltante por conteo (pérdida)</span><strong>{money(report.short_cop)}</strong><small>{report.short_count} ajustes en negativo</small></div>
        <div className="fin-card"><span>Sobrante por conteo</span><strong>{money(report.over_cop)}</strong><small>{report.over_count} ajustes en positivo</small></div>
        <div className={`fin-card ${Number(report.net_cop) < 0 ? 'negative' : ''}`}><span>Neto de ajustes</span><strong>{money(report.net_cop)}</strong><small>sobrante menos faltante</small></div>
        <div className="fin-card negative"><span>Pérdida total del inventario</span><strong>{money(lossTotal)}</strong><small>faltante por conteo + mermas ({money(report.waste_cop)})</small></div>
      </div>
      {report.items_without_cost > 0 && <p className="muted">{report.items_without_cost} insumo(s) con ajustes no tienen costo guardado: se valoran en $0 hasta que registres una compra.</p>}
      <p className="muted">El valor es cantidad × costo del insumo. Un faltante recurrente suele ser porciones mal pesadas, desperdicio sin registrar o recetas que consumen menos de lo real.</p>

      <section className="panel fin-scroll">
        <h2>Por insumo</h2>
        <table className="fin-table">
          <thead><tr><th>Insumo</th><th className="num">Ajustes</th><th className="num">Faltó</th><th className="num">Sobró</th><th className="num">Pérdida $</th><th className="num">Sobrante $</th><th className="num">Neto $</th></tr></thead>
          <tbody>{report.by_item.map((item) => (
            <tr key={`${item.name}-${item.unit}`}>
              <td>{item.name}</td><td className="num">{item.adjustments}</td>
              <td className="num">{Number(item.short_qty) > 0 ? `${qty(item.short_qty)} ${item.unit}` : '—'}</td>
              <td className="num">{Number(item.over_qty) > 0 ? `${qty(item.over_qty)} ${item.unit}` : '—'}</td>
              <td className="num" style={{ color: Number(item.short_cop) > 0 ? '#b3321b' : undefined }}>{money(item.short_cop)}</td>
              <td className="num">{money(item.over_cop)}</td>
              <td className="num"><strong>{money(item.net_cop)}</strong></td>
            </tr>))}</tbody>
        </table>
      </section>

      <section className="panel fin-scroll">
        <h2>Día a día</h2>
        <table className="fin-table">
          <thead><tr><th>Día</th><th className="num">Ajustes</th><th className="num">Pérdida $</th><th className="num">Sobrante $</th><th className="num">Neto $</th></tr></thead>
          <tbody>{report.by_day.map((day) => (
            <tr key={day.day}><td>{dayText(day.day)}</td><td className="num">{day.adjustments}</td><td className="num">{money(day.short_cop)}</td><td className="num">{money(day.over_cop)}</td><td className="num"><strong>{money(day.net_cop)}</strong></td></tr>))}</tbody>
        </table>
      </section>

      <section className="panel fin-scroll">
        <h2>Quién hizo el conteo</h2>
        <table className="fin-table">
          <thead><tr><th>Persona</th><th className="num">Ajustes</th><th className="num">Pérdida $</th><th className="num">Sobrante $</th><th className="num">Neto $</th></tr></thead>
          <tbody>{report.by_person.map((person) => (
            <tr key={person.name}><td>{person.name}</td><td className="num">{person.adjustments}</td><td className="num">{money(person.short_cop)}</td><td className="num">{money(person.over_cop)}</td><td className="num"><strong>{money(person.net_cop)}</strong></td></tr>))}</tbody>
        </table>
      </section>

      <section className="panel fin-scroll">
        <h2>Detalle de cada ajuste</h2>
        <table className="fin-table">
          <thead><tr><th>Fecha</th><th>Insumo</th><th className="num">Cantidad</th><th className="num">Valor</th><th>Nota</th><th>Hizo</th></tr></thead>
          <tbody>{report.detail.map((row, index) => (
            <tr key={`${row.created_at}-${index}`}>
              <td>{dateTime(row.created_at)}</td><td>{row.name}</td>
              <td className="num" style={{ color: Number(row.quantity) < 0 ? '#b3321b' : undefined }}>{Number(row.quantity) > 0 ? '+' : ''}{qty(row.quantity)} {row.unit}</td>
              <td className="num">{money(row.value_cop)}</td><td>{row.note ?? '—'}</td><td>{row.by_name}</td>
            </tr>))}</tbody>
        </table>
      </section>
    </>
  );
}
