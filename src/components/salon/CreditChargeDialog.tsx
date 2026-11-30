import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { FormProblem } from '@/components/FormProblem';
import { formatCurrency } from '@/lib/format';
import { fetchCreditCustomersBasic, type CreditCustomerBasic } from '@/lib/credit';
import '@/components/salon/account.css';
import '@/components/inventory/inventory.css';

type Props = {
  total: number;
  isManager: boolean;
  onConfirm: (customerId: string, note: string) => Promise<string | null>;
  onClose: () => void;
};

/** Cargar una cuenta a un cliente con cuenta por cobrar. El mesero la pide; un administrador la autoriza. */
export function CreditChargeDialog({ total, isManager, onConfirm, onClose }: Props) {
  const [customers, setCustomers] = useState<CreditCustomerBasic[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [customerId, setCustomerId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetchCreditCustomersBasic().then((result) => {
      setCustomers(result.customers);
      setError(result.error);
      setLoaded(true);
    });
  }, []);

  const problem = !loaded ? null : customers.length === 0 ? 'Todavía no hay clientes con cuenta. Un propietario o gerente los crea en Cuentas por cobrar.' : customerId === '' ? 'Escoge el cliente al que se le carga la cuenta.' : null;

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (problem || busy) return;
    setBusy(true);
    setError(null);
    const failure = await onConfirm(customerId, note.trim());
    setBusy(false);
    if (failure) setError(failure);
    else onClose();
  };

  return (
    <div className="account-modal-layer" role="dialog" aria-modal="true" aria-label="Cargar a cuenta de cliente">
      <div className="account-modal inventory-modal">
        <header className="account-header">
          <div><p className="eyebrow">Cuenta por cobrar</p><h2>Cargar a un cliente</h2></div>
          <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose}><X size={17} /></button>
        </header>
        <form className="inventory-form" onSubmit={(event: React.FormEvent<HTMLFormElement>) => void submit(event)}>
          <p className="inventory-intro">Se carga {formatCurrency(total)} a la cuenta del cliente y no se cobra en caja hoy. {isManager ? 'Como administrador, queda autorizado al instante.' : 'Un propietario o gerente debe autorizarlo antes de cerrar la cuenta.'}</p>
          <label>
            Cliente
            <select value={customerId} onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setCustomerId(e.target.value)}>
              <option value="">Escoge un cliente…</option>
              {customers.map((c: CreditCustomerBasic) => <option key={c.customer_id} value={c.customer_id}>{c.name}</option>)}
            </select>
          </label>
          <label>
            Nota <span className="muted">(opcional)</span>
            <input value={note} maxLength={200} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNote(e.target.value)} placeholder="Almuerzo con invitados" />
          </label>
          {error && <p className="auth-feedback error" role="alert">{error}</p>}
          <FormProblem message={problem} />
          <button className="primary-button" type="submit" disabled={Boolean(problem) || busy}>{busy ? 'Enviando…' : isManager ? 'Cargar a la cuenta' : 'Pedir autorización'}</button>
        </form>
      </div>
    </div>
  );
}
