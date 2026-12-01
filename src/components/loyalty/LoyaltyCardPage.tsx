import { useEffect, useState } from 'react';
import { Coffee } from 'lucide-react';
import { LOYALTY_GOAL, fetchPublicLoyaltyCard, type PublicLoyaltyCard } from '@/lib/loyalty';
import './loyalty.css';

/** Tarjeta de lealtad que ve el cliente en su enlace personal (sin cuenta). */
export function LoyaltyCardPage({ token }: { token: string }) {
  const [card, setCard] = useState<PublicLoyaltyCard | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');

  useEffect(() => {
    void fetchPublicLoyaltyCard(token).then((result) => {
      if (result.error) { setState('error'); return; }
      setCard(result.card);
      setState(result.card ? 'ready' : 'missing');
    });
  }, [token]);

  return (
    <main className="loyalty-public">
      <section className="loyalty-ticket">
        <p className="loyalty-brand">El Taita · Iza, Boyacá</p>
        <h1>Tarjeta de lealtad</h1>
        {state === 'loading' && <p>Cargando tu tarjeta...</p>}
        {state === 'error' && <p role="alert">No pudimos cargar tu tarjeta. Intenta de nuevo en un momento.</p>}
        {state === 'missing' && <p role="alert">No encontramos esta tarjeta. Pídele al restaurante que te envíe el enlace de nuevo.</p>}
        {state === 'ready' && card && (
          <>
            <p className="loyalty-hello">Hola, <b>{card.name}</b></p>
            <p className="loyalty-sub">Cada {LOYALTY_GOAL} pedidos te ganas un <b>café El Taita</b>.</p>
            <ol className="loyalty-stamps" aria-label={`${card.stamps} de ${LOYALTY_GOAL} sellos`}>
              {Array.from({ length: LOYALTY_GOAL }, (_, i) => (
                <li key={i} className={i < card.stamps ? 'on' : ''}>{i < card.stamps ? <Coffee size={18} /> : i + 1}</li>
              ))}
            </ol>
            <p className="loyalty-progress">{card.stamps} de {LOYALTY_GOAL} sellos · te faltan {LOYALTY_GOAL - card.stamps}</p>
            {card.free_coffees > 0 && (
              <div className="loyalty-reward" role="status">
                <Coffee size={22} />
                <div><strong>{card.free_coffees === 1 ? '¡Tienes 1 café El Taita gratis!' : `¡Tienes ${card.free_coffees} cafés El Taita gratis!`}</strong><span>Muestra esta pantalla en caja para canjearlo.</span></div>
              </div>
            )}
            {card.redeemed_coffees > 0 && <p className="loyalty-sub">Cafés ya canjeados: {card.redeemed_coffees}</p>}
          </>
        )}
      </section>
    </main>
  );
}
