import { useCallback, useEffect, useState } from 'react';
import { Coffee, Copy, MessageCircle, Plus, RefreshCw, Search } from 'lucide-react';
import { LOYALTY_GOAL, addLoyaltyStamp, createLoyaltyCard, fetchLoyaltyCards, loyaltyLink, loyaltyWhatsappLink, redeemLoyaltyCoffee, type LoyaltyCard } from '@/lib/loyalty';
import { PromoAudience } from '@/components/loyalty/PromoAudience';
import '@/components/finanzas/finance.css';
import './loyalty.css';

/** Pantalla del personal: crear tarjetas, sumar sellos y canjear cafés. */
export function LoyaltyView() {
  const [cards, setCards] = useState<LoyaltyCard[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'tarjetas' | 'promos'>('tarjetas');
  const [orderNumbers, setOrderNumbers] = useState<Record<string, string>>({});

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    const result = await fetchLoyaltyCards(search);
    setLoading(false);
    setError(result.error);
    if (!result.error) setCards(result.cards);
  }, [search]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 250);
    return () => window.clearTimeout(timer);
  }, [load]);

  const run = async (task: () => Promise<string | null>, success: string): Promise<boolean> => {
    setBusy(true); setNotice(null); setError(null);
    const failure = await task();
    setBusy(false);
    if (failure) { setError(failure); return false; }
    setNotice(success);
    await load();
    return true;
  };

  const create = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (await run(() => createLoyaltyCard(name, phone), 'Tarjeta creada. Envíale el enlace por WhatsApp.')) { setName(''); setPhone(''); }
  };

  const stamp = async (card: LoyaltyCard): Promise<void> => {
    const raw = (orderNumbers[card.card_id] ?? '').replace(/\D/g, '');
    const ok = await run(() => addLoyaltyStamp(card.card_id, raw ? Number(raw) : null), `Sello sumado a ${card.name}.`);
    if (ok) setOrderNumbers((current) => ({ ...current, [card.card_id]: '' }));
  };

  const copy = async (card: LoyaltyCard): Promise<void> => {
    try { await navigator.clipboard.writeText(loyaltyLink(card.token)); setNotice('Enlace copiado.'); } catch { setNotice(loyaltyLink(card.token)); }
  };

  return (
    <div className="page-wrap loyalty-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Relaciones · Lealtad</p>
          <h1>Tarjeta de lealtad</h1>
          <p className="muted">Cada {LOYALTY_GOAL} pedidos, el cliente se gana un café El Taita. Los pedidos con celular suman solos al entregarse; los de mesa se suman con el botón.</p>
        </div>
        <button className="outline-button" type="button" onClick={() => void load()}><RefreshCw size={15} /> Actualizar</button>
      </div>

      <div className="fin-controls">
        <button type="button" className={`chip ${tab === 'tarjetas' ? 'active' : ''}`} onClick={() => setTab('tarjetas')}>Tarjetas</button>
        <button type="button" className={`chip ${tab === 'promos' ? 'active' : ''}`} onClick={() => setTab('promos')}>Clientes y promociones</button>
      </div>
      {tab === 'promos' && <PromoAudience />}
      {tab === 'tarjetas' && <>
      <form className="loyalty-card-box loyalty-new" onSubmit={(event) => void create(event)}>
        <h2>Nueva tarjeta</h2>
        <div className="loyalty-grid">
          <label>Nombre<input value={name} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)} placeholder="Nombre del cliente" required /></label>
          <label>Celular<input value={phone} inputMode="tel" onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPhone(e.target.value)} placeholder="300 000 0000" required /></label>
        </div>
        <button className="primary-button" type="submit" disabled={busy}><Plus size={16} /> Crear tarjeta</button>
      </form>

      {error && <p className="auth-feedback error" role="alert">{error}</p>}
      {notice && <p className="auth-feedback success" role="status">{notice}</p>}

      <label className="loyalty-search"><Search size={16} /><input value={search} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)} placeholder="Buscar por nombre o celular" /></label>

      {loading ? <p className="kitchen-empty">Cargando tarjetas...</p> : cards.length === 0 ? (
        <p className="kitchen-empty">Aún no hay tarjetas. Crea la primera arriba.</p>
      ) : (
        <ul className="loyalty-list">
          {cards.map((card: LoyaltyCard) => (
            <li key={card.card_id} className="loyalty-card-box">
              <header>
                <div><strong>{card.name}</strong><small>{card.phone} · {card.total_stamps} pedidos sumados</small></div>
                {card.free_coffees > 0 && <span className="loyalty-badge"><Coffee size={14} /> {card.free_coffees} café{card.free_coffees > 1 ? 's' : ''} por canjear</span>}
              </header>
              <ol className="loyalty-stamps small">
                {Array.from({ length: LOYALTY_GOAL }, (_, i) => <li key={i} className={i < card.stamps ? 'on' : ''}>{i < card.stamps ? <Coffee size={13} /> : i + 1}</li>)}
              </ol>
              <div className="loyalty-actions">
                <input value={orderNumbers[card.card_id] ?? ''} inputMode="numeric" placeholder="# pedido (opcional)" aria-label="Número de pedido" onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOrderNumbers((c) => ({ ...c, [card.card_id]: e.target.value }))} />
                <button className="primary-button" type="button" disabled={busy} onClick={() => void stamp(card)}><Plus size={15} /> Sumar pedido</button>
                {card.free_coffees > 0 && <button className="outline-button" type="button" disabled={busy} onClick={() => void run(() => redeemLoyaltyCoffee(card.card_id), `Café canjeado para ${card.name}.`)}><Coffee size={15} /> Canjear café</button>}
                <a className="outline-button" href={loyaltyWhatsappLink(card)} target="_blank" rel="noreferrer"><MessageCircle size={15} /> WhatsApp</a>
                <button className="outline-button" type="button" onClick={() => void copy(card)}><Copy size={15} /> Copiar enlace</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      </>}
    </div>
  );
}
