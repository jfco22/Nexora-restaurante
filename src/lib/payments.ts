import { supabase } from '@/lib/supabase';
import { userFacingError, type PaymentMethod } from '@/lib/tableAccount';

/** Un pago que se va a registrar. Si lleva productos es una "cuenta separada" (el valor sale de los productos). */
export type PaymentRowInput = {
  method: PaymentMethod;
  amount: number;
  reference: string;
  items: { item_id: string; quantity: number }[];
};

const toJson = (rows: PaymentRowInput[]): unknown[] =>
  rows.map((row: PaymentRowInput) => ({
    method: row.method,
    amount: row.items.length > 0 ? null : row.amount,
    reference: row.reference.trim() || null,
    items: row.items,
  }));

const friendly = (error: { code?: string; message?: string }): string =>
  /PGRST202|Could not find the function/i.test(error.message ?? '')
    ? 'Falta aplicar una actualización de la base de datos (archivo 117, pagos divididos y cuentas separadas).'
    : userFacingError(error);

export async function registerPaymentsBatch(orderId: string, rows: PaymentRowInput[]): Promise<string | null> {
  const { error } = await supabase.rpc('register_nexora_payments_batch', { order_id_input: orderId, payments_input: toJson(rows) });
  return error ? friendly(error) : null;
}

export async function sendToKitchenWithPayments(orderId: string, rows: PaymentRowInput[]): Promise<string | null> {
  const { error } = await supabase.rpc('send_nexora_order_to_kitchen_with_payments', { order_id_input: orderId, payments_input: toJson(rows) });
  return error ? friendly(error) : null;
}

export async function approveOrderSplitPayment(orderId: string, rows: PaymentRowInput[]): Promise<{ error: string | null; paymentId: string | null }> {
  const { data, error } = await supabase.rpc('approve_nexora_order_split_payment', { order_id_input: orderId, payments_input: toJson(rows) });
  if (error) return { error: /inventario suficiente|ya fue aprobado|caja|suman/i.test(error.message ?? '') ? error.message : friendly(error), paymentId: null };
  const row = (Array.isArray(data) ? data[0] : data) as { payment_id?: string } | null;
  return { error: null, paymentId: row?.payment_id ?? null };
}
