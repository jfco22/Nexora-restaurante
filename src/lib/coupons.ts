import { supabase } from '@/lib/supabase';
import { userFacingError } from '@/lib/tableAccount';
import { formatCurrency } from '@/lib/format';

export type CouponKind = 'percent' | 'fixed';
export type CouponState = 'active' | 'inactive' | 'expired' | 'scheduled' | 'used_up';

export type Coupon = {
  id: string; code: string; description: string | null; kind: CouponKind; value: number; starts_on: string | null; expires_on: string;
  max_uses: number | null; min_order_cop: number; is_active: boolean; uses: number; discount_total_cop: number; state: CouponState;
};
export type CouponInput = {
  id: string | null; code: string; description: string; kind: CouponKind; value: number; starts_on: string | null; expires_on: string;
  max_uses: number | null; min_order_cop: number; is_active: boolean;
};
export type CouponPreview = { code: string; discount_cop: number; description: string | null };

export const couponStateLabels: Record<CouponState, string> = {
  active: 'Vigente', inactive: 'Desactivado', expired: 'Vencido', scheduled: 'Aún no empieza', used_up: 'Agotado',
};

export const describeCouponValue = (kind: CouponKind, value: number): string => (kind === 'percent' ? `${value}% de descuento` : `${formatCurrency(value)} de descuento`);

export const formatDay = (day: string): string => { const [y, m, d] = day.split('-'); return `${d}/${m}/${y}`; };

export async function fetchCoupons(): Promise<{ coupons: Coupon[]; error: string | null }> {
  const { data, error } = await supabase.rpc('list_nexora_coupons');
  if (error) return { coupons: [], error: userFacingError(error) };
  return { coupons: ((data ?? []) as Coupon[]).map((c: Coupon) => ({ ...c, discount_total_cop: Number(c.discount_total_cop) })), error: null };
}

export async function saveCoupon(input: CouponInput): Promise<string | null> {
  const { error } = await supabase.rpc('save_nexora_coupon', {
    id_input: input.id, code_input: input.code, description_input: input.description, kind_input: input.kind, value_input: input.value,
    starts_on_input: input.starts_on, expires_on_input: input.expires_on, max_uses_input: input.max_uses, min_order_input: input.min_order_cop, active_input: input.is_active,
  });
  return error ? userFacingError(error) : null;
}

export async function deleteCoupon(id: string): Promise<string | null> {
  const { error } = await supabase.rpc('delete_nexora_coupon', { coupon_id_input: id });
  return error ? userFacingError(error) : null;
}

/** Revisa un código contra un valor (sin cambiar nada) y dice cuánto descontaría. */
export async function previewCoupon(code: string, subtotal: number): Promise<{ preview: CouponPreview | null; error: string | null }> {
  const { data, error } = await supabase.rpc('preview_nexora_coupon', { code_input: code.trim(), subtotal_input: subtotal });
  if (error) return { preview: null, error: userFacingError(error) };
  const row = (Array.isArray(data) ? data[0] : data) as { code: string; discount_cop: number; description: string | null } | undefined;
  return row ? { preview: { code: row.code, discount_cop: row.discount_cop, description: row.description }, error: null } : { preview: null, error: 'No pudimos revisar el cupón.' };
}

/** Pone el cupón en un pedido que todavía no se paga. Devuelve el descuento aplicado. */
export async function applyCoupon(orderId: string, code: string): Promise<{ discount: number | null; error: string | null }> {
  const { data, error } = await supabase.rpc('apply_nexora_coupon', { order_id_input: orderId, code_input: code.trim() });
  return error ? { discount: null, error: userFacingError(error) } : { discount: Number(data), error: null };
}

export async function removeCoupon(orderId: string): Promise<string | null> {
  const { error } = await supabase.rpc('remove_nexora_coupon', { order_id_input: orderId });
  return error ? userFacingError(error) : null;
}
