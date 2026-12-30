import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';

export type CreditMethod = 'cash' | 'card' | 'bre_b' | 'transfer';
export const creditMethodLabels: Record<CreditMethod, string> = { cash: 'Efectivo', card: 'Tarjeta', bre_b: 'Bre-B', transfer: 'Transferencia' };

export type CreditCustomerBasic = { customer_id: string; name: string };
export type CreditAccount = {
  customer_id: string; name: string; phone: string | null; note: string | null; is_active: boolean;
  charged_cop: number; paid_cop: number; balance_cop: number; last_activity: string | null;
  /** Cuenta de propietario: el encargado de turno puede cargarle pedidos (SQL 202). */
  is_owner_account?: boolean;
};
export type CreditItem = { name: string; quantity: number; line_total_cop: number };
export type CreditPending = {
  entry_id: string; order_id: string; order_number: number; table_name: string | null; customer_name: string;
  amount_cop: number; requested_by_name: string; note: string | null; created_at: string; items: CreditItem[];
};
export type CreditStatementRow = {
  entry_id: string; created_at: string; kind: 'charge' | 'payment'; amount_cop: number; method: CreditMethod | null;
  reference: string | null; note: string | null; order_number: number | null; table_name: string | null;
  recorded_by_name: string; items: CreditItem[];
};

export type CreditableOrder = {
  order_id: string; order_number: number; table_name: string | null; order_type: string; guest_name: string | null;
  status: string; total_cop: number; created_at: string; items: CreditItem[];
};

type Failure = { code?: string; message?: string } | null;
const fail = (error: Failure): string | null => (error ? userFacingError(error) : null);

export async function fetchCreditCustomersBasic(): Promise<{ customers: CreditCustomerBasic[]; error: string | null }> {
  const { data, error } = await supabase.rpc('list_nexora_credit_customers_basic');
  return { customers: (data ?? []) as CreditCustomerBasic[], error: fail(error) };
}

export async function fetchCreditOverview(): Promise<{ accounts: CreditAccount[]; pending: CreditPending[]; error: string | null }> {
  const [accountsResult, pendingResult] = await Promise.all([supabase.rpc('list_nexora_credit_accounts'), supabase.rpc('list_nexora_credit_pending')]);
  const failure = accountsResult.error ?? pendingResult.error;
  if (failure) return { accounts: [], pending: [], error: userFacingError(failure) };
  const accounts = ((accountsResult.data ?? []) as CreditAccount[]).map((a: CreditAccount) => ({ ...a, charged_cop: Number(a.charged_cop), paid_cop: Number(a.paid_cop), balance_cop: Number(a.balance_cop) }));
  return { accounts, pending: (pendingResult.data ?? []) as CreditPending[], error: null };
}

export async function fetchCreditStatement(customerId: string): Promise<{ rows: CreditStatementRow[]; error: string | null }> {
  const { data, error } = await supabase.rpc('nexora_credit_statement', { customer_id_input: customerId });
  return { rows: (data ?? []) as CreditStatementRow[], error: fail(error) };
}

export async function saveCreditCustomer(input: { id: string | null; name: string; phone: string; note: string; active: boolean }): Promise<string | null> {
  const { error } = await supabase.rpc('save_nexora_credit_customer', { customer_id_input: input.id, name_input: input.name, phone_input: input.phone, note_input: input.note, active_input: input.active });
  return fail(error);
}

export async function requestCreditCharge(orderId: string, customerId: string, note: string): Promise<{ status: 'approved' | 'pending' | null; error: string | null }> {
  const { data, error } = await supabase.rpc('request_nexora_credit_charge', { order_id_input: orderId, customer_id_input: customerId, note_input: note });
  return { status: error ? null : (data as 'approved' | 'pending'), error: fail(error) };
}

export async function resolveCreditCharge(entryId: string, approve: boolean): Promise<string | null> {
  const { error } = await supabase.rpc('resolve_nexora_credit_charge', { entry_id_input: entryId, approve_input: approve });
  return fail(error);
}

export async function cancelCreditRequest(orderId: string): Promise<string | null> {
  const { error } = await supabase.rpc('cancel_nexora_credit_request', { order_id_input: orderId });
  return fail(error);
}

export async function registerCreditPayment(input: { customerId: string; amount: number; method: CreditMethod; reference: string; note: string }): Promise<string | null> {
  const { error } = await supabase.rpc('register_nexora_credit_payment', { customer_id_input: input.customerId, amount_input: input.amount, method_input: input.method, reference_input: input.reference, note_input: input.note });
  return fail(error);
}

export async function fetchCreditableOrders(): Promise<{ orders: CreditableOrder[]; error: string | null }> {
  const { data, error } = await supabase.rpc('list_nexora_creditable_orders');
  return { orders: (data ?? []) as CreditableOrder[], error: fail(error) };
}

/** Marca o desmarca una cuenta como "cuenta de propietario" (propietario y gerente). */
export async function setCreditOwnerAccount(customerId: string, isOwner: boolean): Promise<string | null> {
  const { error } = await supabase.rpc('set_nexora_credit_owner_account', { customer_id_input: customerId, is_owner_input: isOwner });
  if (error && /PGRST202|Could not find the function/i.test(error.message ?? '')) return 'Falta correr el SQL 202 (cuentas de propietario) en la base de datos.';
  return error ? userFacingError(error) : null;
}
