import { useEffect, useMemo, useState } from 'react';
import '@/components/finanzas/finance.css';
import '@/components/finanzas/hourly.css';
import { formatCurrency } from '@/lib/format';
import { fetchSalesByHour, shiftDate, type SalesByHour } from '@/lib/finance';
import { todayBogota } from '@/lib/workTime';

type Metric = 'ventas' | 'pedidos' | 'unidades';
type Preset = 'hoy' | 'ayer' | '7' | '30' | 'mes' | 'otro';

const DAY_NAMES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
/** Lunes = 0 ... domingo = 6 a partir de una fecha AAAA-MM-DD. */
const weekday = (ymd: string): number => (new Date(`${ymd}T12:00:00Z`).getUTCDay() + 6) % 7;
const hourLabel = (h: number): string => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? ' a. m.' : ' p. m.'}`;
const short = (value: number, metric: Metric): string => (metric === 'ventas' ? (value >= 1000 ? `${Math.round(value / 1000)}k` : String(value)) : String(value));
const fmt = (value: number, metric: Metric): string => (metric === 'ventas' ? formatCurrency(value) : value.toLocaleString('es-CO'));

/** Ventas por hora con gráficas: barras por hora, mapa de calor día × hora y productos más vendidos. */
export function HourlyView() {
  const today = todayBogota();
  const [preset, setPreset] = useState<Preset>('7');
  const [from, setFrom] = useState(shiftDate(today, -6));
  const [to, setTo] = useState(today);
  const [data, setData] = useState<SalesByHour>({ hours: [], products: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [metric, setMetric] = useState<Metric>('ventas');
  const [weekdayFilter, setWeekdayFilter] = useState<number | null>(null);
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [selectedHour, setSelectedHour] = useState<number | null>(null);

  const choose = (next: Preset) => {
    setPreset(next);
    if (next === 'hoy') { setFrom(today); setTo(today); }
    if (next === 'ayer') { setFrom(shiftDate(today, -1)); setTo(shiftDate(today, -1)); }
    if (next === '7') { setFrom(shiftDate(today, -6)); setTo(today); }
    if (next === '30') { setFrom(shiftDate(today, -29)); setTo(today); }
    if (next === 'mes') { setFrom(`${today.slice(0, 7)}-01`); setTo(today); }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchSalesByHour(from, to).then(({ data: result, error: failure }) => {
      if (cancelled) return;
      setData(result); setError(failure); setLoading(false); setSelectedHour(null);
    });
    return () => { cancelled = true; };
  }, [from, to]);

  const productFilterOn = category !== '' || search.trim() !== '';
  /** Con filtro de producto o categoría no se pueden contar pedidos (un pedido tiene varios productos). */
  const effectiveMetric: Metric = productFilterOn && metric === 'pedidos' ? 'ventas' : metric;
  const categories = useMemo(() => [...new Set(data.products.map((row) => row.category).filter(Boolean))].sort(), [data.products]);

  /** hora -> valor y día de la semana × hora -> valor, según el filtro y la métrica. */
  const { byHour, grid, total, orders, units, firstH, lastH } = useMemo(() => {
    const term = search.trim().toLowerCase();
    const byHourMap = new Map<number, number>();
    const gridMap = new Map<string, number>();
    let totalValue = 0; let ordersCount = 0; let unitsCount = 0;
    const add = (d: string, h: number, value: number) => {
      const dow = weekday(d);
      if (weekdayFilter !== null && dow !== weekdayFilter) return;
      byHourMap.set(h, (byHourMap.get(h) ?? 0) + value);
      gridMap.set(`${dow}-${h}`, (gridMap.get(`${dow}-${h}`) ?? 0) + value);
    };
    if (!productFilterOn && effectiveMetric !== 'unidades') {
      for (const row of data.hours) {
        const dow = weekday(row.d);
        if (weekdayFilter !== null && dow !== weekdayFilter) continue;
        const value = effectiveMetric === 'ventas' ? row.amount : row.orders;
        add(row.d, row.h, value);
        totalValue += row.amount; ordersCount += row.orders;
      }
      for (const row of data.products) { if (weekdayFilter === null || weekday(row.d) === weekdayFilter) unitsCount += row.units; }
    } else {
      for (const row of data.products) {
        if (category && row.category !== category) continue;
        if (term && !row.name.toLowerCase().includes(term)) continue;
        const dow = weekday(row.d);
        if (weekdayFilter !== null && dow !== weekdayFilter) continue;
        add(row.d, row.h, effectiveMetric === 'unidades' ? row.units : row.revenue);
        totalValue += row.revenue; unitsCount += row.units;
      }
      if (!productFilterOn) { for (const row of data.hours) { if (weekdayFilter === null || weekday(row.d) === weekdayFilter) ordersCount += row.orders; } }
    }
    const hoursWithData = [...byHourMap.keys()];
    const lo = Math.min(8, ...(hoursWithData.length ? hoursWithData : [8]));
    const hi = Math.max(20, ...(hoursWithData.length ? hoursWithData : [20]));
    return { byHour: byHourMap, grid: gridMap, total: totalValue, orders: ordersCount, units: unitsCount, firstH: lo, lastH: hi };
  }, [data, weekdayFilter, category, search, productFilterOn, effectiveMetric]);

  const hours = useMemo(() => Array.from({ length: lastH - firstH + 1 }, (_, index) => firstH + index), [firstH, lastH]);
  const maxBar = Math.max(1, ...hours.map((h) => byHour.get(h) ?? 0));
  const maxCell = Math.max(1, ...[...grid.values()]);
  const peak = hours.reduce<number | null>((best, h) => ((byHour.get(h) ?? 0) > (best === null ? 0 : byHour.get(best) ?? 0) ? h : best), null);

  const topProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    const map = new Map<string, { name: string; category: string; units: number; revenue: number }>();
    for (const row of data.products) {
      if (selectedHour !== null && row.h !== selectedHour) continue;
      if (category && row.category !== category) continue;
      if (term && !row.name.toLowerCase().includes(term)) continue;
      if (weekdayFilter !== null && weekday(row.d) !== weekdayFilter) continue;
      const current = map.get(row.name) ?? { name: row.name, category: row.category, units: 0, revenue: 0 };
      current.units += row.units; current.revenue += row.revenue;
      map.set(row.name, current);
    }
    return [...map.values()].sort((a, b) => (effectiveMetric === 'unidades' ? b.units - a.units : b.revenue - a.revenue)).slice(0, 15);
  }, [data.products, selectedHour, category, search, weekdayFilter, effectiveMetric]);
  const maxTop = Math.max(1, ...topProducts.map((row) => (effectiveMetric === 'unidades' ? row.units : row.revenue)));

  const metricLabel = effectiveMetric === 'ventas' ? 'Ventas ($)' : effectiveMetric === 'pedidos' ? 'Pedidos' : 'Unidades vendidas';
  const empty = !loading && !error && total === 0 && units === 0 && orders === 0;

  return (
    <div className="page-wrap">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Administración</p>
          <h1>Ventas por hora</h1>
          <p className="muted">A qué horas vendes más y qué se vende en cada una. Cuenta pagos recibidos, en hora de Bogotá.</p>
        </div>
      </div>

      <div className="fin-controls">
        {([['hoy', 'Hoy'], ['ayer', 'Ayer'], ['7', '7 días'], ['30', '30 días'], ['mes', 'Este mes']] as [Preset, string][]).map(([key, label]) => (
          <button key={key} type="button" className={`chip ${preset === key ? 'active' : ''}`} onClick={() => choose(key)}>{label}</button>
        ))}
        <input type="date" aria-label="Desde" value={from} max={to} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { setPreset('otro'); setFrom(event.target.value); }} />
        <input type="date" aria-label="Hasta" value={to} min={from} max={today} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { setPreset('otro'); setTo(event.target.value); }} />
      </div>

      <div className="hourly-filters">
        <div className="hourly-seg" role="group" aria-label="Qué medir">
          {([['ventas', 'Ventas $'], ['pedidos', 'Pedidos'], ['unidades', 'Unidades']] as [Metric, string][]).map(([key, label]) => (
            <button key={key} type="button" className={effectiveMetric === key ? 'on' : ''} disabled={key === 'pedidos' && productFilterOn} onClick={() => setMetric(key)}>{label}</button>
          ))}
        </div>
        <select aria-label="Día de la semana" value={weekdayFilter === null ? '' : String(weekdayFilter)} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setWeekdayFilter(event.target.value === '' ? null : Number(event.target.value))}>
          <option value="">Todos los días</option>
          {DAY_NAMES.map((name, index) => <option key={name} value={index}>{name}</option>)}
        </select>
        <select aria-label="Categoría" value={category} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setCategory(event.target.value)}>
          <option value="">Todas las categorías</option>
          {categories.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <input className="hourly-search" placeholder="Buscar producto" aria-label="Buscar producto" value={search} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)} />
      </div>

      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {loading && <p className="muted">Cargando ventas...</p>}
      {empty && <p className="muted">No hay ventas con estos filtros en el período.</p>}

      {!loading && !error && !empty && (
        <>
          <div className="fin-cards">
            <div className="fin-card"><span>{productFilterOn ? 'Vendido (filtro)' : 'Ventas'}</span><strong>{formatCurrency(total)}</strong><small>{units.toLocaleString('es-CO')} unidades{productFilterOn ? '' : ` · ${orders} pedidos`}</small></div>
            <div className="fin-card"><span>Hora más fuerte</span><strong>{peak === null ? '—' : hourLabel(peak)}</strong><small>{peak === null ? '' : fmt(byHour.get(peak) ?? 0, effectiveMetric)}</small></div>
            {!productFilterOn && orders > 0 && <div className="fin-card"><span>Ticket promedio</span><strong>{formatCurrency(Math.round(total / orders))}</strong><small>por pedido</small></div>}
          </div>

          <section className="panel hourly-panel">
            <h2>{metricLabel} por hora</h2>
            <p className="fin-note">Toca una barra para ver los productos de esa hora{selectedHour !== null ? ` (ahora: ${hourLabel(selectedHour)}) · ` : ''}{selectedHour !== null && <button type="button" className="hourly-link" onClick={() => setSelectedHour(null)}>ver todas</button>}</p>
            <div className="hourly-bars" role="img" aria-label={`${metricLabel} por hora`}>
              {hours.map((h) => {
                const value = byHour.get(h) ?? 0;
                return (
                  <button key={h} type="button" className={`hourly-bar ${selectedHour === h ? 'sel' : ''} ${h === peak ? 'peak' : ''}`} title={`${hourLabel(h)}: ${fmt(value, effectiveMetric)}`} onClick={() => setSelectedHour(selectedHour === h ? null : h)}>
                    <span className="hourly-bar-value">{value > 0 ? short(value, effectiveMetric) : ''}</span>
                    <span className="hourly-bar-fill" style={{ height: `${Math.max(value > 0 ? 3 : 0, (value / maxBar) * 100)}%` }} />
                    <span className="hourly-bar-label">{h}</span>
                  </button>
                );
              })}
            </div>
            <p className="fin-note">Eje: hora del día (24 h).</p>
          </section>

          <section className="panel hourly-panel">
            <h2>Mapa de calor: día × hora</h2>
            <div className="hourly-heat-scroll">
              <div className="hourly-heat" style={{ gridTemplateColumns: `44px repeat(${hours.length}, minmax(34px, 1fr))` }}>
                <span />
                {hours.map((h) => <span key={`h${h}`} className="hourly-heat-head">{h}</span>)}
                {DAY_NAMES.map((name, dow) => (
                  <HeatRow key={name} name={name} dow={dow} hours={hours} grid={grid} max={maxCell} metric={effectiveMetric} />
                ))}
              </div>
            </div>
            <p className="fin-note">Más oscuro = más {effectiveMetric === 'ventas' ? 'ventas' : effectiveMetric === 'pedidos' ? 'pedidos' : 'unidades'}. Útil para decidir turnos y cuándo preparar más.</p>
          </section>

          <section className="panel hourly-panel">
            <h2>Productos más vendidos {selectedHour !== null ? `a las ${hourLabel(selectedHour)}` : 'en todo el período'}</h2>
            {topProducts.length === 0 ? <p className="muted">Sin productos para este filtro.</p> : (
              <ul className="hourly-top">
                {topProducts.map((row) => {
                  const value = effectiveMetric === 'unidades' ? row.units : row.revenue;
                  return (
                    <li key={row.name}>
                      <div className="hourly-top-line"><strong>{row.name}</strong><span>{row.units} u · {formatCurrency(row.revenue)}</span></div>
                      <div className="hourly-top-track"><div style={{ width: `${(value / maxTop) * 100}%` }} /></div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function HeatRow({ name, dow, hours, grid, max, metric }: { name: string; dow: number; hours: number[]; grid: Map<string, number>; max: number; metric: Metric }) {
  return (
    <>
      <span className="hourly-heat-day">{name}</span>
      {hours.map((h) => {
        const value = grid.get(`${dow}-${h}`) ?? 0;
        const level = value === 0 ? 0 : 0.15 + 0.85 * (value / max);
        return <span key={`${dow}-${h}`} className="hourly-heat-cell" title={`${name} ${hourLabel(h)}: ${fmt(value, metric)}`} style={{ background: value === 0 ? undefined : `rgba(217, 89, 59, ${level.toFixed(2)})`, color: level > 0.55 ? '#fff' : '#5a3a30' }}>{value > 0 ? short(value, metric) : ''}</span>;
      })}
    </>
  );
}
