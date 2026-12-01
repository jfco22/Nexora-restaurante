import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';

export const LOYALTY_GOAL = 10;

export type LoyaltyCard = {
  card_id: string; name: string; phone: string; token: string; stamps: number; free_coffees: number;
  total_stamps: number; redeemed_coffees: number; is_active: boolean; last_activity: string;
};
export type PublicLoyaltyCard = { name: string; stamps: number; free_coffees: number; redeemed_coffees: number; goal: number };

const missing = (message?: string): boolean => /PGRST202|Could not find the function/i.test(message ?? '');
const friendly = (error: { code?: string; message?: string }): string =>
  missing(error.message) ? 'Falta aplicar una actualización de la base de datos (archivo 42, tarjeta de lealtad).' : userFacingError(error);

export const loyaltyLink = (token: string): string => `${window.location.origin}/?tarjeta=${token}`;

export const loyaltyWhatsappLink = (card: Pick<LoyaltyCard, 'name' | 'phone' | 'token'>): string => {
  const text = `Hola ${card.name.split(' ')[0]}, esta es tu tarjeta de lealtad de El Taita ☕. Cada ${LOYALTY_GOAL} pedidos te ganas un café El Taita. Míra tus sellos aquí: ${loyaltyLink(card.token)}`;
  return `https://wa.me/57${card.phone}?text=${encodeURIComponent(text)}`;
};

export async function fetchLoyaltyCards(search: string): Promise<{ cards: LoyaltyCard[]; error: string | null }> {
  const { data, error } = await supabase.rpc('list_nexora_loyalty_cards', { search_input: search.trim() || null });
  if (error) return { cards: [], error: friendly(error) };
  return { cards: (data ?? []) as LoyaltyCard[], error: null };
}

export async function createLoyaltyCard(name: string, phone: string): Promise<string | null> {
  const { error } = await supabase.rpc('save_nexora_loyalty_card', { name_input: name, phone_input: phone });
  return error ? friendly(error) : null;
}

export async function addLoyaltyStamp(cardId: string, orderNumber: number | null): Promise<string | null> {
  const { error } = await supabase.rpc('add_nexora_loyalty_stamp', { card_id_input: cardId, order_number_input: orderNumber });
  return error ? friendly(error) : null;
}

export async function redeemLoyaltyCoffee(cardId: string): Promise<string | null> {
  const { error } = await supabase.rpc('redeem_nexora_loyalty_coffee', { card_id_input: cardId });
  return error ? friendly(error) : null;
}

export async function fetchPublicLoyaltyCard(token: string): Promise<{ card: PublicLoyaltyCard | null; error: string | null }> {
  const { data, error } = await supabase.rpc('get_nexora_loyalty_card', { token_input: token });
  if (error) return { card: null, error: 'No pudimos cargar tu tarjeta. Intenta de nuevo en un momento.' };
  const row = (Array.isArray(data) ? data[0] : data) as PublicLoyaltyCard | undefined;
  return { card: row ?? null, error: null };
}
