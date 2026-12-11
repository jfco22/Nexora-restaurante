import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';

export type AdminPayment = { id: string; method: 'cash' | 'card' | 'bre_b'; status: 'pending' | 'paid'; amount_cop: number; reference: string | null; created_at: string };
export type AdminItem = { id: string; product_id: string; product_name: string; quantity: number; unit_price_cop: number; line_total_cop: number };
export type AdminOrder = {
  id: string; order_number: number; status: string; payment_status: string; total_cop: number; order_type: string; table_id: string | null;
  guest_name: string | null; credit_status: string | null; created_at: string;
  nexora_tables: { name: string } | null; nexora_order_items: AdminItem[]; nexora_payments: AdminPayment[];
};
export type AdminTable = { id: string; name: string; seats: number; zone: string; status: 'free' | 'occupied' | 'reserved' | 'out_of_service'; is_active: boolean };
export type CatalogItem = { id: string; name: string; price_cop: number };

export const orderStatusLabels: Record<string, string> = {
  draft: 'Borrador sin enviar', pending_payment: 'Pendiente de pago', submitted: 'Enviada a cocina', accepted: 'En preparación',
  ready: 'Lista para entregar', completed: 'Entregada', cancelled: 'Cancelada',
};
export const tableStatusLabels: Record<AdminTable['status'], string> = { free: 'Libre', occupied: 'Ocupada', reserved: 'Reservada', out_of_service: 'Fuera de servicio' };

const friendly = (error: { code?: string; message?: string }): string =>
  /PGRST202|Could not find the function/i.test(error.message ?? '')
    ? 'Falta aplicar una actualización de la base de datos (archivo 103, administración de mesas y cuentas).'
    : userFacingError(error);

const ORDER_SELECT = 'id, order_number, status, payment_status, total_cop, order_type, table_id, guest_name, credit_status, created_at, nexora_tables(name), nexora_order_items(id, product_id, product_name, quantity, unit_price_cop, line_total_cop), nexora_payments(id, method, status, amount_cop, reference, created_at)';

export async function fetchAdminOrders(days: number): Promise<{ orders: AdminOrder[]; error: string | null }> {
  const since = new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();
  const { data, error } = await supabase.from('nexora_orders').select(ORDER_SELECT).gte('created_at', since).order('created_at', { ascending: false }).limit(300);
  if (error) return { orders: [], error: 'No pudimos cargar las cuentas.' };
  return { orders: (data ?? []) as unknown as AdminOrder[], error: null };
}

export async function fetchAdminOrderByNumber(orderNumber: number): Promise<AdminOrder | null> {
  const { data } = await supabase.from('nexora_orders').select(ORDER_SELECT).eq('order_number', orderNumber).maybeSingle();
  return (data as unknown as AdminOrder | null) ?? null;
}

export async function fetchAdminTables(): Promise<{ tables: AdminTable[]; error: string | null }> {
  const { data, error } = await supabase.from('nexora_tables').select('id, name, seats, zone, status, is_active').order('name');
  if (error) return { tables: [], error: 'No pudimos cargar las mesas.' };
  return { tables: (data ?? []) as AdminTable[], error: null };
}

export async function fetchCatalog(): Promise<CatalogItem[]> {
  const { data } = await supabase.from('nexora_products').select('id, name, price_cop').eq('is_active', true).order('name');
  return (data ?? []) as CatalogItem[];
}

async function call(name: string, params: Record<string, unknown>): Promise<string | null> {
  const { error } = await supabase.rpc(name, params);
  return error ? friendly(error) : null;
}

export const saveTable = (t: { id: string | null; name: string; seats: number; zone: string; status: AdminTable['status']; active: boolean }): Promise<string | null> =>
  call('admin_save_nexora_table', { table_id_input: t.id, name_input: t.name, seats_input: t.seats, zone_input: t.zone, status_input: t.status, active_input: t.active });
export const deleteTable = (id: string): Promise<string | null> => call('admin_delete_nexora_table', { table_id_input: id });
export const updateItem = (id: string, quantity: number, price: number): Promise<string | null> =>
  call('admin_update_nexora_order_item', { item_id_input: id, quantity_input: quantity, unit_price_input: price });
export const removeItem = (id: string): Promise<string | null> => call('admin_remove_nexora_order_item', { item_id_input: id });
export const addItem = (orderId: string, productId: string, quantity: number, price: number | null): Promise<string | null> =>
  call('admin_add_nexora_order_item', { order_id_input: orderId, product_id_input: productId, quantity_input: quantity, unit_price_input: price });
export const savePayment = (p: { id: string | null; orderId: string; method: string; amount: number; reference: string; status: string }): Promise<string | null> =>
  call('admin_save_nexora_payment', { payment_id_input: p.id, order_id_input: p.orderId, method_input: p.method, amount_input: p.amount, reference_input: p.reference || null, status_input: p.status });
export const deletePayment = (id: string): Promise<string | null> => call('admin_delete_nexora_payment', { payment_id_input: id });
export const moveOrder = (orderId: string, tableId: string | null): Promise<string | null> => call('admin_move_nexora_order_table', { order_id_input: orderId, table_id_input: tableId });
export const setOrderStatus = (orderId: string, status: string, reopen: boolean): Promise<string | null> =>
  call('admin_set_nexora_order_status', { order_id_input: orderId, status_input: status, reopen_input: reopen });
export const deleteOrder = (orderId: string): Promise<string | null> => call('admin_delete_nexora_order', { order_id_input: orderId });

export type AccountHealthRow = { order_id: string; order_number: number; kind: string; detail: string; total_cop: number; paid_cop: number; created_at: string };
export const healthKindLabels: Record<string, string> = {
  cerrada_no_cuadra: 'Cuenta cerrada que no cuadra',
  cobro_de_mas: 'Se cobró de más',
  completada_sin_cobrar: 'Entregada y sin cobrar',
  sin_descuento_inventario: 'No descontó inventario',
};

export async function fetchAccountHealth(): Promise<{ rows: AccountHealthRow[]; error: string | null }> {
  const { data, error } = await supabase.rpc('list_nexora_account_health');
  if (error) return { rows: [], error: /PGRST202|Could not find the function/i.test(error.message ?? '') ? 'Falta aplicar la actualización del candado de cuentas (archivo 116).' : userFacingError(error) };
  return { rows: (data ?? []) as AccountHealthRow[], error: null };
}
