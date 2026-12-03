import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Minus, Plus, Utensils, X } from 'lucide-react';
import { formatCurrency } from '@/lib/format';
import { approveStaffMeal, createStaffMeal, fetchMealProducts, fetchStaffMeals, rejectStaffMeal, type MealProduct, type StaffMeal } from '@/lib/staffMeals';
import './staff-meals.css';

const bogotaDay = (offsetDays = 0): string => new Date(Date.now() - 5 * 3600 * 1000 + offsetDays * 86400000).toISOString().slice(0, 10);
const when = (iso: string): string => new Date(iso).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });
const statusLabel = { pending: 'Por aprobar', approved: 'Aprobada', rejected: 'Rechazada' } as const;

/** Comida del equipo: la arma un administrador, otro administrador la aprueba, se descuenta del inventario y queda como gasto al costo. */
export function StaffMealsView() {
  const [products, setProducts] = useState<MealProduct[]>([]);
  const [meals, setMeals] = useState<StaffMeal[]>([]);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async (): Promise<void> => {
    const result = await fetchStaffMeals(bogotaDay(-60), bogotaDay(1));
    if (result.error) setError(result.error); else setMeals(result.meals);
  }, []);

  useEffect(() => { void fetchMealProducts().then(setProducts); void load(); }, [load]);

  const shown = useMemo(() => products.filter((p: MealProduct) => p.name.toLowerCase().includes(search.trim().toLowerCase())), [products, search]);
  const cartLines = useMemo(() => Object.entries(cart).filter(([, qty]: [string, number]) => qty > 0), [cart]);
  const change = (id: string, delta: number): void => setCart((c: Record<string, number>) => ({ ...c, [id]: Math.max(0, Math.min(50, (c[id] ?? 0) + delta)) }));

  const run = async (task: () => Promise<string | null>, success: string): Promise<boolean> => {
    setBusy(true); setError(null); setNotice(null);
    const failure = await task();
    setBusy(false);
    if (failure) { setError(failure); return false; }
    setNotice(success);
    await load();
    return true;
  };

  const submit = async (): Promise<void> => {
    const ok = await run(() => createStaffMeal(cartLines.map(([product_id, quantity]: [string, number]) => ({ product_id, quantity })), note.trim()), 'Solicitud creada. Queda por aprobar abajo.');
    if (ok) { setCart({}); setNote(''); }
  };

  const pending = meals.filter((m: StaffMeal) => m.status === 'pending');
  const history = meals.filter((m: StaffMeal) => m.status !== 'pending');
  const monthStart = bogotaDay().slice(0, 7);
  const monthTotal = meals.filter((m: StaffMeal) => m.status === 'approved' && m.requested_at.slice(0, 7) >= monthStart).reduce((sum: number, m: StaffMeal) => sum + (m.cost_cop ?? 0), 0);

  return (
    <div className="page-wrap staff-meals">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Equipo · Comida del personal</p>
          <h1>Comida del equipo</h1>
          <p className="muted">No es una venta: al aprobarla sale de inventario y queda como gasto al costo, en la categoría «Comida al personal». Solo propietario y gerente pueden pedirla y aprobarla.</p>
        </div>
        <div className="fin-card"><span>Gastado este mes</span><strong>{formatCurrency(monthTotal)}</strong></div>
      </div>

      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {notice && <p className="auth-feedback success" role="status">{notice}</p>}

      <section className="meal-box">
        <h2>Nueva comida del equipo</h2>
        <input value={search} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)} placeholder="Buscar producto" aria-label="Buscar producto" />
        <ul className="meal-products">
          {shown.map((p: MealProduct) => (
            <li key={p.id}>
              <span>{p.name}</span>
              <span className="meal-qty">
                <button type="button" aria-label={`Quitar ${p.name}`} onClick={() => change(p.id, -1)} disabled={!cart[p.id]}><Minus size={14} /></button>
                <b>{cart[p.id] ?? 0}</b>
                <button type="button" aria-label={`Agregar ${p.name}`} onClick={() => change(p.id, 1)}><Plus size={14} /></button>
              </span>
            </li>
          ))}
        </ul>
        <label>Nota (opcional)<input value={note} maxLength={120} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNote(e.target.value)} placeholder="Ej: almuerzo del equipo de cocina" /></label>
        <button className="primary-button" type="button" disabled={busy || cartLines.length === 0} onClick={() => void submit()}><Utensils size={16} /> Enviar a aprobación ({cartLines.reduce((s: number, [, q]: [string, number]) => s + q, 0)})</button>
      </section>

      <section className="meal-box">
        <h2>Por aprobar {pending.length > 0 && <span className="meal-count">{pending.length}</span>}</h2>
        {pending.length === 0 ? <p className="muted">No hay solicitudes pendientes.</p> : pending.map((m: StaffMeal) => (
          <article key={m.meal_id} className="meal-card">
            <header><strong>{(m.items ?? []).map((i) => `${i.quantity}x ${i.name}`).join(', ')}</strong><small>{when(m.requested_at)} · pidió {m.requested_by_name}{m.note ? ` · ${m.note}` : ''}</small></header>
            <p className="muted">Costo estimado: <b>{formatCurrency(m.cost_cop ?? 0)}</b> (a precio de inventario, sin precio de venta)</p>
            {rejecting === m.meal_id ? (
              <div className="meal-actions">
                <input value={reason} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setReason(e.target.value)} placeholder="Motivo (opcional)" aria-label="Motivo" />
                <button className="outline-button" type="button" onClick={() => setRejecting(null)}>Cancelar</button>
                <button className="primary-button" type="button" disabled={busy} onClick={() => void run(() => rejectStaffMeal(m.meal_id, reason.trim()), 'Solicitud rechazada.').then(() => { setRejecting(null); setReason(''); })}>Rechazar</button>
              </div>
            ) : (
              <div className="meal-actions">
                <button className="primary-button" type="button" disabled={busy} onClick={() => void run(() => approveStaffMeal(m.meal_id), 'Aprobada: pasó a cocina, se descontó del inventario y quedó el gasto.')}><Check size={16} /> Aprobar</button>
                <button className="outline-button" type="button" disabled={busy} onClick={() => { setRejecting(m.meal_id); setReason(''); }}><X size={16} /> Rechazar</button>
              </div>
            )}
          </article>
        ))}
      </section>

      <section className="meal-box">
        <h2>Historial (últimos 60 días)</h2>
        {history.length === 0 ? <p className="muted">Aún no hay comidas del equipo registradas.</p> : (
          <ul className="meal-history">
            {history.map((m: StaffMeal) => (
              <li key={m.meal_id}>
                <div><strong>{(m.items ?? []).map((i) => `${i.quantity}x ${i.name}`).join(', ')}</strong>
                  <small>{when(m.requested_at)} · pidió {m.requested_by_name}{m.decided_by_name ? ` · ${statusLabel[m.status].toLowerCase()} por ${m.decided_by_name}` : ''}{m.order_number ? ` · pedido #${m.order_number}` : ''}{m.reject_reason ? ` · motivo: ${m.reject_reason}` : ''}</small></div>
                <span className={`meal-status ${m.status}`}>{statusLabel[m.status]}{m.status === 'approved' ? ` · ${formatCurrency(m.cost_cop ?? 0)}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
