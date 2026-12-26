import { Fragment, useEffect, useMemo, useState } from 'react';
import { formatCurrency } from '@/lib/format';
import { orderTypeLabels } from '@/lib/finance';
import { differenceLabel, fetchCashClosings, fetchCashShiftDetail, methodLabels, type CashClosing, type CashShiftPayment } from '@/lib/cashClosings';

const dayText = (iso: string): string => new Date(iso).toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Bogota' });
const timeText = (iso: string | null): string => (iso ? new Date(iso).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota' }) : '—');
const diffColor = (difference: number | null): string | undefined => (difference === null || difference === 0 ? undefined : difference < 0 ? '#b3321b' : '#8a6a00');

/** Trazabilidad de los cierres de caja: cada turno con quién abrió y cerró, lo que se vendió por medio de pago, lo esperado, lo contado y los cobros uno por uno. */
export function CashClosings({ from, to }: { from: string; to: string }) {
  const [closings, setClosings] = useState<CashClosing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, CashShiftPayment[]>>({});
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setOpenId(null);
    void fetchCashClosings(from, to).then((result) => { if (cancelled) return; setClosings(result.closings); setError(result.error); setLoading(false); });
    return () => { cancelled = true; };
  }, [from, to]);

  const toggle = async (shiftId: string): Promise<void> => {
    if (openId === shiftId) { setOpenId(null); return; }
    setOpenId(shiftId); setDetailError(null);
    if (details[shiftId]) return;
    const result = await fetchCashShiftDetail(shiftId);
    if (result.error) { setDetailError(result.error); return; }
    setDetails((current) => ({ ...current, [shiftId]: result.payments }));
  };

  const totals = useMemo(() => {
    const closed = closings.filter((c) => c.status === 'closed');
    return {
      count: closings.length,
      sales: closings.reduce((sum, c) => sum + Number(c.cash_sales_cop) + Number(c.card_sales_cop) + Number(c.bre_b_paid_cop), 0),
      net: closed.reduce((sum, c) => sum + Number(c.difference_cop ?? 0), 0),
      short: closed.filter((c) => (c.difference_cop ?? 0) < 0).length,
      over: closed.filter((c) => (c.difference_cop ?? 0) > 0).length,
    };
  }, [closings]);

  if (loading) return <p className="muted">Cargando cierres de caja...</p>;
  if (error) return <p className="auth-feedback error" role="alert">{error}</p>;
  if (closings.length === 0) return <p className="kitchen-empty">No hay turnos de caja en estas fechas.</p>;

  return (
    <>
      <div className="fin-cards">
        <div className="fin-card"><span>Turnos de caja</span><strong>{totals.count}</strong><small>{totals.short} con faltante · {totals.over} con sobrante</small></div>
        <div className="fin-card"><span>Cobrado en los turnos</span><strong>{formatCurrency(totals.sales)}</strong><small>efectivo + tarjeta + Bre-B confirmado</small></div>
        <div className={`fin-card ${totals.net < 0 ? 'negative' : ''}`}><span>Diferencia acumulada</span><strong>{formatCurrency(totals.net)}</strong><small>contado menos esperado, turnos cerrados</small></div>
      </div>
      <section className="panel fin-scroll">
        <h2>Cierres de caja día a día</h2>
        <table className="fin-table">
          <thead><tr><th>Día</th><th>Turno</th><th>Abrió / cerró</th><th className="num">Fondo</th><th className="num">Efectivo</th><th className="num">Tarjeta</th><th className="num">Bre-B</th><th className="num">Esperado</th><th className="num">Contado</th><th className="num">Diferencia</th><th className="num">Cuentas</th></tr></thead>
          <tbody>
            {closings.map((c) => (
              <Fragment key={c.shift_id}>
                <tr onClick={() => void toggle(c.shift_id)} style={{ cursor: 'pointer' }} aria-expanded={openId === c.shift_id}>
                  <td>{dayText(c.opened_at)}</td>
                  <td>{timeText(c.opened_at)} → {c.status === 'open' ? <strong>abierta</strong> : timeText(c.closed_at)}</td>
                  <td>{c.opened_by_name}{c.status === 'closed' && c.closed_by_name && c.closed_by_name !== c.opened_by_name ? ` / ${c.closed_by_name}` : ''}</td>
                  <td className="num">{formatCurrency(c.opening_cash_cop)}</td>
                  <td className="num">{formatCurrency(Number(c.cash_sales_cop))}</td>
                  <td className="num">{formatCurrency(Number(c.card_sales_cop))}</td>
                  <td className="num">{formatCurrency(Number(c.bre_b_paid_cop))}{Number(c.bre_b_pending_cop) > 0 ? ` (+${formatCurrency(Number(c.bre_b_pending_cop))} sin confirmar)` : ''}</td>
                  <td className="num">{formatCurrency(c.expected_cash_cop)}</td>
                  <td className="num">{c.counted_cash_cop === null ? '—' : formatCurrency(c.counted_cash_cop)}</td>
                  <td className="num" style={{ color: diffColor(c.difference_cop), fontWeight: 700 }}>{c.difference_cop === null ? 'Sin cerrar' : `${differenceLabel(c.difference_cop)}${c.difference_cop === 0 ? '' : ` ${formatCurrency(Math.abs(c.difference_cop))}`}`}</td>
                  <td className="num">{Number(c.orders_count)} ({Number(c.payments_count)} cobros)</td>
                </tr>
                {openId === c.shift_id && (
                  <tr><td colSpan={11} style={{ background: '#f8faf7' }}>
                    {detailError && <p className="auth-feedback error" role="alert">{detailError}</p>}
                    {!details[c.shift_id] && !detailError && <p className="muted">Cargando cobros...</p>}
                    {details[c.shift_id] && details[c.shift_id].length === 0 && <p className="muted">Este turno no tuvo cobros.</p>}
                    {details[c.shift_id] && details[c.shift_id].length > 0 && (
                      <table className="fin-table">
                        <thead><tr><th>Hora</th><th>Cuenta</th><th>Tipo</th><th className="num">Total cuenta</th><th>Cupón</th><th>Medio</th><th>Referencia</th><th>Cobró</th><th className="num">Valor</th></tr></thead>
                        <tbody>
                          {details[c.shift_id].map((p) => (
                            <tr key={p.payment_id}>
                              <td>{timeText(p.paid_at)}</td><td>#{p.order_number}</td><td>{orderTypeLabels[p.order_type] ?? p.order_type}</td>
                              <td className="num">{formatCurrency(p.order_total_cop)}</td>
                              <td>{p.coupon_code ? `${p.coupon_code} (−${formatCurrency(p.discount_cop)})` : '—'}</td>
                              <td>{methodLabels[p.method] ?? p.method}{p.status === 'pending' ? ' (sin confirmar)' : ''}</td>
                              <td>{p.reference ?? '—'}</td><td>{p.recorded_by_name}</td><td className="num">{formatCurrency(p.amount_cop)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </section>
      <p className="fin-note">Toca un turno para ver los cobros uno por uno. El efectivo esperado es el fondo inicial más lo cobrado en efectivo; la diferencia es lo contado menos lo esperado. Tarjeta y Bre-B no entran en el efectivo.</p>
    </>
  );
}
