/*
  # Cupones de descuento

  El propietario o gerente crea cupones (codigo + porcentaje o valor fijo + fecha de vencimiento + usos maximos).
  El personal (propietario, gerente, cajero, mesero, encargado de turno) escribe el codigo en el pedido ANTES de pagar:
  en Pedidos (Carta), en Salon (cuenta de mesa) o en Caja (pedido pendiente de cobro).

  - nexora_coupons: los cupones. nexora_coupon_redemptions: en que pedido se uso cada uno (un cupon por pedido).
  - nexora_orders recibe: subtotal_cop (valor sin descuento), discount_cop, coupon_id, coupon_code, coupon_kind, coupon_value.
    total_cop sigue siendo lo que el cliente paga (ya con descuento): asi pagos, caja, ventas y reportes no cambian.
  - Un disparador recalcula el descuento cada vez que cambia el total del pedido (si agregan o quitan productos).
  - Solo se puede poner o quitar el cupon mientras el pedido no tenga pagos ni cargo a cuenta por cobrar.
  - Con cupon, los pagos se registran por valor (no por producto), porque el descuento cubre todo el pedido.
  No cambia pedidos existentes. Se puede correr varias veces.
*/
CREATE TABLE IF NOT EXISTS public.nexora_coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9-]{3,20}$'),
  description text,
  kind text NOT NULL CHECK (kind IN ('percent', 'fixed')),
  value integer NOT NULL CHECK (value > 0),
  starts_on date,
  expires_on date NOT NULL,
  max_uses integer CHECK (max_uses IS NULL OR max_uses > 0),
  min_order_cop integer NOT NULL DEFAULT 0 CHECK (min_order_cop >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT nexora_coupons_percent_range CHECK (kind <> 'percent' OR value BETWEEN 1 AND 100),
  CONSTRAINT nexora_coupons_dates CHECK (starts_on IS NULL OR starts_on <= expires_on)
);
CREATE UNIQUE INDEX IF NOT EXISTS nexora_coupons_code_idx ON public.nexora_coupons (code);

CREATE TABLE IF NOT EXISTS public.nexora_coupon_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid NOT NULL REFERENCES public.nexora_coupons(id) ON DELETE RESTRICT,
  order_id uuid NOT NULL REFERENCES public.nexora_orders(id) ON DELETE CASCADE,
  discount_cop integer NOT NULL,
  applied_by uuid,
  applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS nexora_coupon_redemptions_order_idx ON public.nexora_coupon_redemptions (order_id);
CREATE INDEX IF NOT EXISTS nexora_coupon_redemptions_coupon_idx ON public.nexora_coupon_redemptions (coupon_id);

ALTER TABLE public.nexora_coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nexora_coupon_redemptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nexora_coupons, public.nexora_coupon_redemptions FROM anon, authenticated;

ALTER TABLE public.nexora_orders
  ADD COLUMN IF NOT EXISTS subtotal_cop integer NULL,
  ADD COLUMN IF NOT EXISTS discount_cop integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS coupon_id uuid NULL REFERENCES public.nexora_coupons(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS coupon_code text NULL,
  ADD COLUMN IF NOT EXISTS coupon_kind text NULL,
  ADD COLUMN IF NOT EXISTS coupon_value integer NULL;

CREATE OR REPLACE FUNCTION public.nexora_coupon_staff()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role IN ('owner', 'manager', 'cashier', 'waiter', 'operator')); $$;
REVOKE EXECUTE ON FUNCTION public.nexora_coupon_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_coupon_staff() TO authenticated;

CREATE OR REPLACE FUNCTION public.nexora_coupon_discount(kind_input text, value_input integer, subtotal_input integer)
RETURNS integer LANGUAGE sql IMMUTABLE
AS $$ SELECT GREATEST(0, LEAST(subtotal_input, CASE WHEN kind_input = 'percent' THEN round(subtotal_input::numeric * value_input / 100)::integer ELSE value_input END)); $$;

-- Cada vez que se recalcula el total de un pedido con cupon (todos los procesos ponen ahi la suma de los productos),
-- se guarda esa suma como subtotal y el total queda con el descuento.
CREATE OR REPLACE FUNCTION public.nexora_apply_coupon_to_total()
RETURNS trigger LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF NEW.coupon_id IS NULL THEN
    RETURN NEW;
  END IF;
  NEW.subtotal_cop := NEW.total_cop;
  NEW.discount_cop := public.nexora_coupon_discount(NEW.coupon_kind, NEW.coupon_value, NEW.total_cop);
  NEW.total_cop := NEW.total_cop - NEW.discount_cop;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS nexora_orders_coupon_total ON public.nexora_orders;
CREATE TRIGGER nexora_orders_coupon_total BEFORE UPDATE OF total_cop ON public.nexora_orders
  FOR EACH ROW EXECUTE FUNCTION public.nexora_apply_coupon_to_total();

-- ---------- Administracion (solo propietario y gerente) ----------
CREATE OR REPLACE FUNCTION public.list_nexora_coupons()
RETURNS TABLE(id uuid, code text, description text, kind text, value integer, starts_on date, expires_on date, max_uses integer,
              min_order_cop integer, is_active boolean, uses integer, discount_total_cop bigint, state text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_today date := (now() AT TIME ZONE 'America/Bogota')::date;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede ver los cupones'; END IF;
  RETURN QUERY
  SELECT c.id, c.code, c.description, c.kind, c.value, c.starts_on, c.expires_on, c.max_uses, c.min_order_cop, c.is_active,
         COALESCE(u.uses, 0)::integer, COALESCE(u.disc, 0)::bigint,
         CASE WHEN NOT c.is_active THEN 'inactive'
              WHEN c.expires_on < v_today THEN 'expired'
              WHEN c.starts_on IS NOT NULL AND c.starts_on > v_today THEN 'scheduled'
              WHEN c.max_uses IS NOT NULL AND COALESCE(u.uses, 0) >= c.max_uses THEN 'used_up'
              ELSE 'active' END
  FROM public.nexora_coupons c
  LEFT JOIN LATERAL (SELECT count(*) AS uses, sum(r.discount_cop) AS disc FROM public.nexora_coupon_redemptions r
                     JOIN public.nexora_orders o ON o.id = r.order_id WHERE r.coupon_id = c.id AND o.status <> 'cancelled') u ON true
  ORDER BY c.is_active DESC, c.expires_on DESC, c.code;
END $$;
REVOKE EXECUTE ON FUNCTION public.list_nexora_coupons() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_coupons() TO authenticated;

CREATE OR REPLACE FUNCTION public.save_nexora_coupon(
  id_input uuid, code_input text, description_input text, kind_input text, value_input integer,
  starts_on_input date, expires_on_input date, max_uses_input integer, min_order_input integer, active_input boolean)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_code text := upper(btrim(COALESCE(code_input, ''))); v_id uuid;
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede crear cupones'; END IF;
  IF v_code !~ '^[A-Z0-9-]{3,20}$' THEN RAISE EXCEPTION 'El codigo debe tener de 3 a 20 letras, numeros o guiones, sin espacios'; END IF;
  IF kind_input NOT IN ('percent', 'fixed') THEN RAISE EXCEPTION 'Escoge si el descuento es porcentaje o valor fijo'; END IF;
  IF value_input IS NULL OR value_input < 1 THEN RAISE EXCEPTION 'Escribe el valor del descuento'; END IF;
  IF kind_input = 'percent' AND value_input > 100 THEN RAISE EXCEPTION 'El porcentaje no puede pasar de 100'; END IF;
  IF expires_on_input IS NULL THEN RAISE EXCEPTION 'Escribe la fecha de vencimiento'; END IF;
  IF starts_on_input IS NOT NULL AND starts_on_input > expires_on_input THEN RAISE EXCEPTION 'La fecha de inicio no puede ser despues del vencimiento'; END IF;
  IF max_uses_input IS NOT NULL AND max_uses_input < 1 THEN RAISE EXCEPTION 'Los usos maximos deben ser 1 o mas (o dejalos vacios para usos ilimitados)'; END IF;
  IF COALESCE(min_order_input, 0) < 0 THEN RAISE EXCEPTION 'El pedido minimo no puede ser negativo'; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_coupons c WHERE c.code = v_code AND c.id IS DISTINCT FROM id_input) THEN RAISE EXCEPTION 'Ya existe un cupon con el codigo %', v_code; END IF;

  IF id_input IS NULL THEN
    INSERT INTO public.nexora_coupons (code, description, kind, value, starts_on, expires_on, max_uses, min_order_cop, is_active, created_by)
    VALUES (v_code, NULLIF(btrim(COALESCE(description_input, '')), ''), kind_input, value_input, starts_on_input, expires_on_input, max_uses_input, COALESCE(min_order_input, 0), COALESCE(active_input, true), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.nexora_coupons SET code = v_code, description = NULLIF(btrim(COALESCE(description_input, '')), ''), kind = kind_input, value = value_input,
      starts_on = starts_on_input, expires_on = expires_on_input, max_uses = max_uses_input, min_order_cop = COALESCE(min_order_input, 0),
      is_active = COALESCE(active_input, true), updated_at = now()
    WHERE id = id_input RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'El cupon no existe'; END IF;
  END IF;
  RETURN v_id;
END $$;
REVOKE EXECUTE ON FUNCTION public.save_nexora_coupon(uuid, text, text, text, integer, date, date, integer, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_nexora_coupon(uuid, text, text, text, integer, date, date, integer, integer, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_nexora_coupon(coupon_id_input uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_is_manager() THEN RAISE EXCEPTION 'Solo el propietario o el gerente puede borrar cupones'; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_coupon_redemptions r WHERE r.coupon_id = coupon_id_input) THEN
    RAISE EXCEPTION 'Este cupon ya se uso en pedidos y no se puede borrar. Desactivalo para que no se use mas';
  END IF;
  DELETE FROM public.nexora_coupons WHERE id = coupon_id_input;
  IF NOT FOUND THEN RAISE EXCEPTION 'El cupon no existe'; END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.delete_nexora_coupon(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_nexora_coupon(uuid) TO authenticated;

-- ---------- Uso en pedidos (personal) ----------
-- Revisa un codigo contra un valor de pedido y devuelve cuanto descontaria. No cambia nada.
CREATE OR REPLACE FUNCTION public.nexora_coupon_check(code_input text, subtotal_input integer, order_id_input uuid DEFAULT NULL)
RETURNS TABLE(coupon_id uuid, code text, description text, kind text, value integer, discount_cop integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE c public.nexora_coupons%ROWTYPE; v_today date := (now() AT TIME ZONE 'America/Bogota')::date; v_uses integer; v_disc integer;
BEGIN
  IF NOT public.nexora_coupon_staff() THEN RAISE EXCEPTION 'No tienes permiso para aplicar cupones'; END IF;
  SELECT * INTO c FROM public.nexora_coupons x WHERE x.code = upper(btrim(COALESCE(code_input, '')));
  IF NOT FOUND OR NOT c.is_active THEN RAISE EXCEPTION 'El cupon no existe o esta desactivado'; END IF;
  IF c.starts_on IS NOT NULL AND c.starts_on > v_today THEN RAISE EXCEPTION 'Este cupon todavia no esta vigente (empieza el %)', to_char(c.starts_on, 'DD/MM/YYYY'); END IF;
  IF c.expires_on < v_today THEN RAISE EXCEPTION 'Este cupon vencio el %', to_char(c.expires_on, 'DD/MM/YYYY'); END IF;
  IF c.max_uses IS NOT NULL THEN
    SELECT count(*) INTO v_uses FROM public.nexora_coupon_redemptions r JOIN public.nexora_orders o ON o.id = r.order_id
    WHERE r.coupon_id = c.id AND o.status <> 'cancelled' AND r.order_id IS DISTINCT FROM order_id_input;
    IF v_uses >= c.max_uses THEN RAISE EXCEPTION 'Este cupon ya se uso el maximo de veces'; END IF;
  END IF;
  IF COALESCE(subtotal_input, 0) < c.min_order_cop THEN RAISE EXCEPTION 'Este cupon aplica para pedidos desde $%', c.min_order_cop; END IF;
  v_disc := public.nexora_coupon_discount(c.kind, c.value, COALESCE(subtotal_input, 0));
  IF v_disc <= 0 THEN RAISE EXCEPTION 'El pedido no tiene valor para aplicar el descuento'; END IF;
  IF v_disc >= subtotal_input THEN RAISE EXCEPTION 'El cupon dejaria el pedido en $0. Usa un descuento menor'; END IF;
  RETURN QUERY SELECT c.id, c.code, c.description, c.kind, c.value, v_disc;
END $$;
REVOKE EXECUTE ON FUNCTION public.nexora_coupon_check(text, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_coupon_check(text, integer, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.preview_nexora_coupon(code_input text, subtotal_input integer)
RETURNS TABLE(coupon_id uuid, code text, description text, kind text, value integer, discount_cop integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT * FROM public.nexora_coupon_check(code_input, subtotal_input, NULL); $$;
REVOKE EXECUTE ON FUNCTION public.preview_nexora_coupon(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_nexora_coupon(text, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.apply_nexora_coupon(order_id_input uuid, code_input text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE o record; v_sub integer; k record;
BEGIN
  IF NOT public.nexora_coupon_staff() THEN RAISE EXCEPTION 'No tienes permiso para aplicar cupones'; END IF;
  SELECT x.id, x.status, x.payment_status, x.credit_status, x.coupon_id INTO o FROM public.nexora_orders x WHERE x.id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El pedido no existe'; END IF;
  IF o.status IN ('cancelled', 'rejected') THEN RAISE EXCEPTION 'El pedido esta cancelado'; END IF;
  IF o.payment_status = 'paid' OR o.credit_status IS NOT NULL OR EXISTS (SELECT 1 FROM public.nexora_payments p WHERE p.order_id = order_id_input) THEN
    RAISE EXCEPTION 'El cupon solo se puede aplicar antes de pagar o cargar el pedido a una cuenta';
  END IF;
  IF o.coupon_id IS NOT NULL THEN RAISE EXCEPTION 'Este pedido ya tiene un cupon. Quitalo primero para poner otro'; END IF;
  SELECT COALESCE(sum(i.line_total_cop), 0)::integer INTO v_sub FROM public.nexora_order_items i WHERE i.order_id = order_id_input;
  SELECT * INTO k FROM public.nexora_coupon_check(code_input, v_sub, order_id_input);
  INSERT INTO public.nexora_coupon_redemptions (coupon_id, order_id, discount_cop, applied_by) VALUES (k.coupon_id, order_id_input, k.discount_cop, auth.uid());
  UPDATE public.nexora_orders SET coupon_id = k.coupon_id, coupon_code = k.code, coupon_kind = k.kind, coupon_value = k.value,
    total_cop = v_sub, updated_at = now() WHERE id = order_id_input;   -- el disparador deja total = subtotal - descuento
  RETURN k.discount_cop;
END $$;
REVOKE EXECUTE ON FUNCTION public.apply_nexora_coupon(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_nexora_coupon(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.remove_nexora_coupon(order_id_input uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE o record; v_sub integer;
BEGIN
  IF NOT public.nexora_coupon_staff() THEN RAISE EXCEPTION 'No tienes permiso para quitar cupones'; END IF;
  SELECT x.id, x.payment_status, x.credit_status, x.coupon_id INTO o FROM public.nexora_orders x WHERE x.id = order_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'El pedido no existe'; END IF;
  IF o.coupon_id IS NULL THEN RETURN; END IF;
  IF o.payment_status = 'paid' OR o.credit_status IS NOT NULL OR EXISTS (SELECT 1 FROM public.nexora_payments p WHERE p.order_id = order_id_input) THEN
    RAISE EXCEPTION 'No se puede quitar el cupon: el pedido ya tiene pagos o esta cargado a una cuenta';
  END IF;
  SELECT COALESCE(sum(i.line_total_cop), 0)::integer INTO v_sub FROM public.nexora_order_items i WHERE i.order_id = order_id_input;
  DELETE FROM public.nexora_coupon_redemptions WHERE order_id = order_id_input;
  UPDATE public.nexora_orders SET coupon_id = NULL, coupon_code = NULL, coupon_kind = NULL, coupon_value = NULL, discount_cop = 0, subtotal_cop = NULL,
    total_cop = v_sub, updated_at = now() WHERE id = order_id_input;
END $$;
REVOKE EXECUTE ON FUNCTION public.remove_nexora_coupon(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_nexora_coupon(uuid) TO authenticated;
