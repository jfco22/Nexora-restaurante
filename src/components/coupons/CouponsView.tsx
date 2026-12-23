import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Power, RefreshCw, Ticket, Trash2, X } from 'lucide-react';
import { NumberInput } from '@/components/NumberInput';
import { formatCurrency } from '@/lib/format';
import { couponStateLabels, deleteCoupon, describeCouponValue, fetchCoupons, formatDay, saveCoupon, type Coupon, type CouponInput, type CouponKind } from '@/lib/coupons';
import './coupons.css';

const bogotaToday = (): string => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
const emptyForm = (): { id: string | null; code: string; description: string; kind: CouponKind; value: string; starts_on: string; expires_on: string; max_uses: string; min_order: string; is_active: boolean } =>
  ({ id: null, code: '', description: '', kind: 'percent', value: '', starts_on: '', expires_on: '', max_uses: '', min_order: '', is_active: true });

/** Administración de cupones de descuento (propietario y gerente). */
export function CouponsView() {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(emptyForm());
  const editing = form.id !== null;

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    const result = await fetchCoupons();
    setLoading(false);
    setError(result.error);
    if (!result.error) setCoupons(result.coupons);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (task: () => Promise<string | null>, success: string): Promise<boolean> => {
    setBusy(true); setNotice(null); setError(null);
    const failure = await task();
    setBusy(false);
    if (failure) { setError(failure); return false; }
    setNotice(success);
    await load();
    return true;
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const value = Number(form.value);
    if (!Number.isFinite(value) || value < 1) { setError('Escribe el valor del descuento.'); return; }
    if (form.kind === 'percent' && value > 100) { setError('El porcentaje no puede pasar de 100.'); return; }
    if (form.expires_on === '') { setError('Escribe la fecha de vencimiento.'); return; }
    const input: CouponInput = {
      id: form.id, code: form.code.trim().toUpperCase(), description: form.description.trim(), kind: form.kind, value,
      starts_on: form.starts_on || null, expires_on: form.expires_on, max_uses: form.max_uses.trim() === '' ? null : Number(form.max_uses),
      min_order_cop: form.min_order.trim() === '' ? 0 : Number(form.min_order), is_active: form.is_active,
    };
    if (await run(() => saveCoupon(input), editing ? 'Cupón actualizado.' : 'Cupón creado. Ya se puede usar en Pedidos, Salón y Caja.')) setForm(emptyForm());
  };

  const edit = (c: Coupon): void => {
    setNotice(null); setError(null);
    setForm({ id: c.id, code: c.code, description: c.description ?? '', kind: c.kind, value: String(c.value), starts_on: c.starts_on ?? '', expires_on: c.expires_on,
      max_uses: c.max_uses === null ? '' : String(c.max_uses), min_order: c.min_order_cop === 0 ? '' : String(c.min_order_cop), is_active: c.is_active });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const toggle = (c: Coupon): Promise<boolean> => run(() => saveCoupon({ id: c.id, code: c.code, description: c.description ?? '', kind: c.kind, value: c.value, starts_on: c.starts_on,
    expires_on: c.expires_on, max_uses: c.max_uses, min_order_cop: c.min_order_cop, is_active: !c.is_active }), c.is_active ? 'Cupón desactivado.' : 'Cupón activado.');

  const remove = (c: Coupon): void => {
    if (!window.confirm(`¿Borrar el cupón ${c.code}? Esto no se puede deshacer.`)) return;
    void run(() => deleteCoupon(c.id), 'Cupón borrado.');
  };

  return (
    <div className="page-wrap coupons-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Relaciones · Descuentos</p>
          <h1>Cupones de descuento</h1>
          <p className="muted">Crea códigos con porcentaje o valor fijo y fecha de vencimiento. El personal los escribe en el pedido antes de pagar (Pedidos, Salón o Caja).</p>
        </div>
        <button className="outline-button" type="button" onClick={() => void load()}><RefreshCw size={15} /> Actualizar</button>
      </div>

      <form className="coupon-box" onSubmit={(event: React.FormEvent<HTMLFormElement>) => void submit(event)}>
        <h2>{editing ? `Editar cupón ${form.code}` : 'Nuevo cupón'}</h2>
        <div className="coupon-grid">
          <label>Código<input value={form.code} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/\s/g, '') })} placeholder="Ej: TAITA10" maxLength={20} required /></label>
          <label>Tipo de descuento
            <select value={form.kind} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setForm({ ...form, kind: e.target.value as CouponKind })}>
              <option value="percent">Porcentaje (%)</option>
              <option value="fixed">Valor fijo ($)</option>
            </select>
          </label>
          <label>{form.kind === 'percent' ? 'Porcentaje (1 a 100)' : 'Valor del descuento ($)'}<NumberInput value={form.value} onChange={(raw: string) => setForm({ ...form, value: raw })} hideEmptyError /></label>
          <label>Vence el (último día válido)<input type="date" value={form.expires_on} min={editing ? undefined : bogotaToday()} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, expires_on: e.target.value })} required /></label>
          <label>Empieza el <span className="muted">(opcional)</span><input type="date" value={form.starts_on} max={form.expires_on || undefined} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, starts_on: e.target.value })} /></label>
          <label>Usos máximos <span className="muted">(vacío = ilimitado)</span><NumberInput value={form.max_uses} onChange={(raw: string) => setForm({ ...form, max_uses: raw })} hideEmptyError /></label>
          <label>Pedido mínimo ($) <span className="muted">(opcional)</span><NumberInput value={form.min_order} onChange={(raw: string) => setForm({ ...form, min_order: raw })} hideEmptyError /></label>
          <label>Descripción <span className="muted">(opcional)</span><input value={form.description} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, description: e.target.value })} placeholder="Ej: Promo de lanzamiento" maxLength={80} /></label>
        </div>
        <div className="coupon-form-actions">
          <button className="primary-button" type="submit" disabled={busy}><Plus size={16} /> {editing ? 'Guardar cambios' : 'Crear cupón'}</button>
          {editing && <button className="outline-button" type="button" onClick={() => { setForm(emptyForm()); setError(null); }}><X size={15} /> Cancelar edición</button>}
        </div>
      </form>

      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {notice && <p className="auth-feedback success" role="status">{notice}</p>}

      {loading ? <p className="kitchen-empty">Cargando cupones...</p> : coupons.length === 0 ? (
        <p className="kitchen-empty">Aún no hay cupones. Crea el primero arriba.</p>
      ) : (
        <ul className="coupon-list">
          {coupons.map((c: Coupon) => (
            <li key={c.id} className={`coupon-card${c.state === 'active' ? '' : ' off'}`}>
              <header>
                <div><span className="coupon-code"><Ticket size={16} /> {c.code}</span><div className="coupon-value">{describeCouponValue(c.kind, c.value)}</div></div>
                <span className={`coupon-badge ${c.state}`}>{couponStateLabels[c.state]}</span>
              </header>
              {c.description && <p className="muted" style={{ margin: 0 }}>{c.description}</p>}
              <ul className="coupon-meta">
                <li>Vence el {formatDay(c.expires_on)}{c.starts_on ? ` · empieza el ${formatDay(c.starts_on)}` : ''}</li>
                <li>Usos: {c.uses}{c.max_uses !== null ? ` de ${c.max_uses}` : ' (ilimitado)'} · descontado {formatCurrency(c.discount_total_cop)}</li>
                {c.min_order_cop > 0 && <li>Pedido mínimo: {formatCurrency(c.min_order_cop)}</li>}
              </ul>
              <div className="coupon-actions">
                <button className="outline-button" type="button" disabled={busy} onClick={() => edit(c)}><Pencil size={14} /> Editar</button>
                <button className="outline-button" type="button" disabled={busy} onClick={() => void toggle(c)}><Power size={14} /> {c.is_active ? 'Desactivar' : 'Activar'}</button>
                <button className="outline-button danger" type="button" disabled={busy} onClick={() => remove(c)}><Trash2 size={14} /> Borrar</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
