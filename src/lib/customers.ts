import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';

export type CustomerCard = { card_id: string; name: string; phone: string; stamps: number; free_coffees: number; accepts_promos: boolean; is_new: boolean };
export type PromoContact = {
  card_id: string; name: string; phone: string; accepts_promos: boolean; promo_consent_at: string | null;
  orders_count: number; last_order_at: string | null; spent_cop: number; stamps: number; free_coffees: number;
};
export type PromoFilters = { onlyConsent: boolean; minOrders: number; inactiveDays: number | null; withFreeCoffee: boolean };

const missing = (message?: string): boolean => /PGRST202|Could not find the function/i.test(message ?? '');
const friendly = (error: { message?: string }): string =>
  missing(error.message) ? 'Falta correr el SQL 192 (WhatsApp y promociones) en la base de datos.' : userFacingError(error);

/** Solo los dígitos del celular; si trae el 57 o el +57 al comienzo, lo quita. */
export const phoneDigits = (value: string): string => {
  const digits = value.replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
};
export const isValidPhone = (value: string): boolean => /^[0-9]{7,15}$/.test(phoneDigits(value));
/** "300 123 4567" */
export const formatPhone = (value: string): string => {
  const d = phoneDigits(value);
  return d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : d;
};

export async function setOrderCustomer(orderId: string, name: string, phone: string, accepts: boolean | null): Promise<{ card: CustomerCard | null; error: string | null }> {
  const { data, error } = await supabase.rpc('nexora_order_set_customer', { order_id_input: orderId, name_input: name.trim() || null, phone_input: phone, accepts_promos_input: accepts });
  if (error) return { card: null, error: friendly(error) };
  const row = (Array.isArray(data) ? data[0] : data) as CustomerCard | undefined;
  return { card: row ?? null, error: null };
}

/** El cliente del menú público acepta promociones para el pedido que acaba de hacer. */
export async function guestPromoConsent(orderId: string): Promise<void> {
  await supabase.rpc('nexora_guest_promo_consent', { order_id_input: orderId });
}

export async function fetchPromoAudience(filters: PromoFilters): Promise<{ contacts: PromoContact[]; error: string | null }> {
  const { data, error } = await supabase.rpc('list_nexora_promo_audience', {
    only_consent: filters.onlyConsent, min_orders: filters.minOrders, inactive_days: filters.inactiveDays, with_free_coffee: filters.withFreeCoffee,
  });
  if (error) return { contacts: [], error: friendly(error) };
  return { contacts: (data ?? []) as PromoContact[], error: null };
}

export async function setPromoConsent(cardId: string, accepts: boolean): Promise<string | null> {
  const { error } = await supabase.rpc('set_nexora_promo_consent', { card_id_input: cardId, accepts_input: accepts });
  return error ? friendly(error) : null;
}

/** Abre WhatsApp con el mensaje listo para ese cliente. {nombre} se cambia por su primer nombre. */
export const promoWhatsappLink = (contact: Pick<PromoContact, 'name' | 'phone'>, template: string): string => {
  const first = contact.name === 'Cliente' ? '' : contact.name.split(' ')[0];
  const text = template.replace(/\{nombre\}/gi, first).replace(/\s+([,!.])/g, '$1').replace(/Hola\s*,/i, 'Hola,').trim();
  return `https://wa.me/57${contact.phone}?text=${encodeURIComponent(text)}`;
};

const csvCell = (value: string | number | null): string => `"${String(value ?? '').replace(/"/g, '""')}"`;
/** CSV con teléfono en formato internacional (57…), listo para importar en la lista de difusión de WhatsApp Business. */
export function promoCsv(contacts: PromoContact[]): string {
  const head = ['Nombre', 'Telefono', 'Pedidos', 'Ultimo pedido', 'Total comprado', 'Sellos', 'Cafes por canjear', 'Acepta promociones'];
  const rows = contacts.map((c) => [c.name, `57${c.phone}`, c.orders_count, c.last_order_at ? c.last_order_at.slice(0, 10) : '', c.spent_cop, c.stamps, c.free_coffees, c.accepts_promos ? 'Si' : 'No']);
  return `\uFEFF${[head, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
}
