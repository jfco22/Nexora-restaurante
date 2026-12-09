import { useEffect, useState } from 'react';
import { PackageCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';
import './kitchen-board.css';

export type KitchenTicket = {
  id: string;
  order_number: number;
  status: string;
  order_type: string;
  source: string;
  total_cop: number;
  created_at: string;
  ready_at: string | null;
  guest_name: string | null;
  table_name: string | null;
  payment_status: string;
  items: { product_name: string; quantity: number }[] | null;
};

const elapsedMinutes = (iso: string): number => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));

export function KitchenBoard({ readOnly = false }: { readOnly?: boolean }) {
  const [tickets, setTickets] = useState<KitchenTicket[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  const loadTickets = async (): Promise<void> => {
    const { data, error } = await supabase.from('nexora_kitchen_tickets').select('*');
    if (error) {
      setMessage('No pudimos cargar los tickets de cocina.');
      return;
    }
    setTickets((data ?? []) as KitchenTicket[]);
  };

  // El tablero se refresca solo: cocina ve los pedidos nuevos y los que ya avanzó otra persona sin recargar la página.
  useEffect(() => {
    void loadTickets();
    const timer = window.setInterval(() => { void loadTickets(); }, 15000);
    const onFocus = (): void => { void loadTickets(); };
    window.addEventListener('focus', onFocus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, []);

  const advance = async (ticket: KitchenTicket): Promise<void> => {
    setMessage(null);
    const { error } = await supabase.rpc('finish_nexora_order', { order_id_input: ticket.id });
    if (error) {
      setMessage(`No pudimos actualizar el pedido. ${userFacingError(error)}`);
      return;
    }
    await loadTickets();
  };

  /** Un solo paso: todos los pedidos de cocina en una lista, los más antiguos primero. */
  const queue = [...tickets].sort((a: KitchenTicket, b: KitchenTicket) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  return (
    <div className="page-wrap">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Operación</p>
          <h1>Cocina</h1>
          <p className="muted">Cada pedido pagado llega aquí. Prepáralo y toca "Listo y entregado" cuando salga: es un solo paso.</p>
        </div>
      </div>
      {message && <p className="salon-message" role="status">{message}</p>}
      <div className="kitchen-column-header kitchen-single-header">
        <span className="kitchen-status-dot accepted" />
        <h2>Por entregar</h2>
        <b>{queue.length}</b>
      </div>
      {queue.length === 0
        ? <p className="kitchen-empty">Sin pedidos por ahora</p>
        : <div className="kitchen-single">{queue.map((ticket: KitchenTicket) => <KitchenTicketCard key={ticket.id} ticket={ticket} onAdvance={readOnly ? undefined : advance} />)}</div>}
    </div>
  );
}

function KitchenTicketCard({ ticket, onAdvance }: { ticket: KitchenTicket; onAdvance?: (ticket: KitchenTicket) => Promise<void> }) {
  const minutes = elapsedMinutes(ticket.created_at);
  return (
    <article className="kitchen-ticket accepted">
      <div className="kitchen-ticket-top">
        <strong>#{ticket.order_number}</strong>
      </div>
      <div className="kitchen-ticket-meta">
        <span>{ticket.table_name ?? ticket.guest_name ?? 'Para llevar'}</span>
        <span className={minutes > 15 ? 'kitchen-delayed' : ''}>{minutes} min</span>
      </div>
      <ul className="kitchen-items">
        {(ticket.items ?? []).map((item: { product_name: string; quantity: number }, index: number) => (
          <li key={index}><b>{item.quantity}×</b> {item.product_name}</li>
        ))}
      </ul>
      {onAdvance && <button className="kitchen-action-button" type="button" onClick={() => void onAdvance(ticket)}>
        <PackageCheck size={14} />
        Listo y entregado
      </button>}
    </article>
  );
}
