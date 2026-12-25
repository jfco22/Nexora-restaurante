import { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, Download, MessageCircle, RefreshCw } from 'lucide-react';
import { fetchPromoAudience, formatPhone, promoCsv, promoWhatsappLink, setPromoConsent, type PromoContact } from '@/lib/customers';
import { formatCurrency } from '@/lib/format';

type Segment = 'todos' | 'frecuentes' | 'inactivos' | 'cafe';
const segments: [Segment, string][] = [['todos', 'Todos'], ['frecuentes', 'Frecuentes (3 pedidos o más)'], ['inactivos', 'Hace 30 días que no vienen'], ['cafe', 'Con café por canjear']];
const defaultMessage = 'Hola {nombre}, en El Taita tenemos una promoción para ti 🎉 Te esperamos en Iza.';

/** Lista de clientes con WhatsApp para enviar promociones: filtros, copiar teléfonos, descargar CSV y mensaje por cliente. */
export function PromoAudience() {
  const [segment, setSegment] = useState<Segment>('todos');
  const [onlyConsent, setOnlyConsent] = useState(true);
  const [contacts, setContacts] = useState<PromoContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [template, setTemplate] = useState(defaultMessage);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    const result = await fetchPromoAudience({
      onlyConsent, minOrders: segment === 'frecuentes' ? 3 : 0, inactiveDays: segment === 'inactivos' ? 30 : null, withFreeCoffee: segment === 'cafe',
    });
    setLoading(false);
    setError(result.error);
    if (!result.error) setContacts(result.contacts);
  }, [segment, onlyConsent]);
  useEffect(() => { void load(); }, [load]);

  const withoutConsent = useMemo(() => contacts.filter((c) => !c.accepts_promos).length, [contacts]);

  const copyPhones = async (): Promise<void> => {
    const text = contacts.map((c) => `57${c.phone}`).join('\n');
    try { await navigator.clipboard.writeText(text); setNotice(`${contacts.length} teléfonos copiados.`); } catch { setNotice('No se pudo copiar. Usa "Descargar CSV".'); }
  };
  const download = (): void => {
    const blob = new Blob([promoCsv(contacts)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `clientes-promociones-${new Date().toISOString().slice(0, 10)}.csv`; link.click();
    URL.revokeObjectURL(url);
  };
  const toggleConsent = async (contact: PromoContact): Promise<void> => {
    const failure = await setPromoConsent(contact.card_id, !contact.accepts_promos);
    if (failure) { setError(failure); return; }
    await load();
  };

  return (
    <section className="loyalty-card-box" style={{ display: 'grid', gap: 14 }}>
      <div>
        <h2>Clientes para promociones</h2>
        <p className="muted">Todos los pedidos con WhatsApp quedan aquí. Por defecto solo ves a quienes aceptaron recibir promociones.</p>
      </div>
      <div className="fin-controls">
        {segments.map(([key, label]) => <button key={key} type="button" className={`chip ${segment === key ? 'active' : ''}`} onClick={() => setSegment(key)}>{label}</button>)}
      </div>
      <label className="inline-check"><input type="checkbox" checked={onlyConsent} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOnlyConsent(e.target.checked)} /> Solo clientes que aceptaron promociones</label>
      <label style={{ display: 'grid', gap: 4, fontSize: '.8rem', fontWeight: 600 }}>
        Mensaje (usa {'{nombre}'} para el primer nombre del cliente)
        <textarea rows={3} value={template} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setTemplate(e.target.value)} style={{ padding: 10, border: '1px solid #d9e0da', borderRadius: 10, font: 'inherit' }} />
      </label>

      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {notice && <p className="auth-feedback success" role="status">{notice}</p>}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <strong>{loading ? 'Cargando...' : `${contacts.length} cliente${contacts.length === 1 ? '' : 's'}`}</strong>
        <button className="outline-button" type="button" disabled={contacts.length === 0} onClick={() => void copyPhones()}><Copy size={15} /> Copiar teléfonos</button>
        <button className="outline-button" type="button" disabled={contacts.length === 0} onClick={download}><Download size={15} /> Descargar CSV</button>
        <button className="outline-button" type="button" onClick={() => void load()}><RefreshCw size={15} /> Actualizar</button>
      </div>
      {!onlyConsent && withoutConsent > 0 && <p className="fin-note">{withoutConsent} de estos clientes no han aceptado promociones. Envíales promociones solo si lo permitieron: es lo que pide la ley de protección de datos (Ley 1581).</p>}
      <p className="fin-note">WhatsApp no deja enviar a todos de una vez desde esta pantalla. Descarga el CSV y súbelo como lista de difusión en WhatsApp Business, o toca el botón de WhatsApp de cada cliente (abre el mensaje listo).</p>

      {contacts.length === 0 && !loading ? <p className="kitchen-empty">No hay clientes con estos filtros todavía. Los pedidos con WhatsApp aparecerán aquí.</p> : (
        <div className="fin-scroll">
          <table className="fin-table">
            <thead><tr><th>Cliente</th><th>WhatsApp</th><th className="num">Pedidos</th><th>Último pedido</th><th className="num">Comprado</th><th>Promos</th><th></th></tr></thead>
            <tbody>
              {contacts.map((c) => (
                <tr key={c.card_id}>
                  <td>{c.name}{c.free_coffees > 0 ? ` · ☕ ${c.free_coffees}` : ''}</td>
                  <td>{formatPhone(c.phone)}</td>
                  <td className="num">{c.orders_count}</td>
                  <td>{c.last_order_at ? c.last_order_at.slice(0, 10) : '—'}</td>
                  <td className="num">{formatCurrency(Number(c.spent_cop))}</td>
                  <td><button className="chip" type="button" onClick={() => void toggleConsent(c)}>{c.accepts_promos ? 'Sí acepta' : 'No ha aceptado'}</button></td>
                  <td><a className="outline-button" href={promoWhatsappLink(c, template)} target="_blank" rel="noreferrer"><MessageCircle size={15} /> WhatsApp</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
