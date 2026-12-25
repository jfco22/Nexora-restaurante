/*
  # WhatsApp en cada pedido, tarjeta de lealtad automática y lista para promociones

  - Cada pedido con celular crea (si no existe) la tarjeta de lealtad de ese celular. Así el sello al entregar el pedido
    siempre cae en una tarjeta, aunque el cliente nunca haya pasado por "Nueva tarjeta".
  - La tarjeta guarda si el cliente aceptó recibir promociones por WhatsApp (accepts_promos) y desde cuándo.
  - nexora_order_set_customer: el personal ponga nombre y WhatsApp a un pedido (Pedidos, Salón, Caja).
  - nexora_guest_promo_consent: el cliente del menú público acepta promociones (solo para el pedido que acaba de hacer).
  - list_nexora_promo_audience: lista de clientes para enviar promociones, con filtros. Solo propietario, gerente y marketing.
  - Se crean las tarjetas de los celulares que ya estaban en pedidos anteriores (sin permiso de promociones hasta que lo den).
*/
ALTER TABLE public.nexora_loyalty_cards
  ADD COLUMN IF NOT EXISTS accepts_promos boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS promo_consent_at timestamptz;

CREATE OR REPLACE FUNCTION public.nexora_promo_staff()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role IN ('owner', 'manager', 'marketing')); $$;

-- Tarjeta automática con el celular de cada pedido.
CREATE OR REPLACE FUNCTION public.nexora_order_customer_card()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_phone text := public.nexora_loyalty_digits(NEW.guest_phone); v_name text := NULLIF(btrim(COALESCE(NEW.guest_name, '')), '');
BEGIN
  BEGIN
    IF v_phone ~ '^[0-9]{7,15}$' THEN
      INSERT INTO public.nexora_loyalty_cards (name, phone)
      VALUES (CASE WHEN v_name IS NOT NULL AND char_length(v_name) >= 2 THEN left(v_name, 80) ELSE 'Cliente' END, v_phone)
      ON CONFLICT (phone) DO NOTHING;
      IF v_name IS NOT NULL AND char_length(v_name) >= 2 THEN
        UPDATE public.nexora_loyalty_cards SET name = left(v_name, 80), updated_at = now() WHERE phone = v_phone AND name = 'Cliente';
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL; -- guardar el pedido nunca debe fallar por la tarjeta
  END;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS nexora_order_customer_card ON public.nexora_orders;
CREATE TRIGGER nexora_order_customer_card AFTER INSERT OR UPDATE OF guest_phone, guest_name ON public.nexora_orders
  FOR EACH ROW WHEN (NEW.guest_phone IS NOT NULL) EXECUTE FUNCTION public.nexora_order_customer_card();

-- El personal pone nombre y WhatsApp a un pedido (y, si el cliente lo dice, que acepta promociones).
CREATE OR REPLACE FUNCTION public.nexora_order_set_customer(order_id_input uuid, name_input text, phone_input text, accepts_promos_input boolean DEFAULT NULL)
RETURNS TABLE(card_id uuid, name text, phone text, stamps integer, free_coffees integer, accepts_promos boolean, is_new boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_phone text := public.nexora_loyalty_digits(phone_input); v_existed boolean; v_card uuid;
BEGIN
  IF NOT public.nexora_loyalty_staff() THEN RAISE EXCEPTION 'No tienes permiso para guardar el cliente del pedido'; END IF;
  IF v_phone !~ '^[0-9]{7,15}$' THEN RAISE EXCEPTION 'Escribe un WhatsApp válido (por ejemplo 300 123 4567)'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.nexora_loyalty_cards c WHERE c.phone = v_phone) INTO v_existed;
  UPDATE public.nexora_orders o SET guest_name = COALESCE(NULLIF(btrim(COALESCE(name_input, '')), ''), o.guest_name), guest_phone = v_phone
  WHERE o.id = order_id_input AND o.status <> 'cancelled';
  IF NOT FOUND THEN RAISE EXCEPTION 'No encontramos el pedido o está cancelado'; END IF;
  SELECT c.id INTO v_card FROM public.nexora_loyalty_cards c WHERE c.phone = v_phone;
  IF v_card IS NULL THEN RAISE EXCEPTION 'No se pudo crear la tarjeta del cliente'; END IF;
  IF accepts_promos_input IS NOT NULL THEN
    UPDATE public.nexora_loyalty_cards c SET accepts_promos = accepts_promos_input,
      promo_consent_at = CASE WHEN accepts_promos_input THEN COALESCE(c.promo_consent_at, now()) ELSE NULL END, updated_at = now()
    WHERE c.id = v_card;
  END IF;
  RETURN QUERY SELECT c.id, c.name, c.phone, c.stamps, c.free_coffees, c.accepts_promos, NOT v_existed FROM public.nexora_loyalty_cards c WHERE c.id = v_card;
END;
$$;

-- El cliente del menú público acepta promociones: solo vale para el pedido que acaba de hacer (últimos 20 minutos).
CREATE OR REPLACE FUNCTION public.nexora_guest_promo_consent(order_id_input uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  UPDATE public.nexora_loyalty_cards c SET accepts_promos = true, promo_consent_at = COALESCE(c.promo_consent_at, now()), updated_at = now()
  FROM public.nexora_orders o
  WHERE o.id = order_id_input AND o.created_at > now() - interval '20 minutes'
    AND public.nexora_loyalty_digits(o.guest_phone) <> '' AND c.phone = public.nexora_loyalty_digits(o.guest_phone);
END;
$$;

CREATE OR REPLACE FUNCTION public.set_nexora_promo_consent(card_id_input uuid, accepts_input boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_promo_staff() THEN RAISE EXCEPTION 'No tienes permiso para cambiar los permisos de promociones'; END IF;
  UPDATE public.nexora_loyalty_cards c SET accepts_promos = accepts_input,
    promo_consent_at = CASE WHEN accepts_input THEN COALESCE(c.promo_consent_at, now()) ELSE NULL END, updated_at = now()
  WHERE c.id = card_id_input;
  IF NOT FOUND THEN RAISE EXCEPTION 'La tarjeta no existe'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_nexora_promo_audience(only_consent boolean DEFAULT true, min_orders integer DEFAULT 0, inactive_days integer DEFAULT NULL, with_free_coffee boolean DEFAULT false)
RETURNS TABLE(card_id uuid, name text, phone text, accepts_promos boolean, promo_consent_at timestamptz, orders_count bigint, last_order_at timestamptz, spent_cop bigint, stamps integer, free_coffees integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.nexora_promo_staff() THEN RAISE EXCEPTION 'Solo el propietario, el gerente o marketing pueden ver la lista de promociones'; END IF;
  RETURN QUERY
  WITH st AS (
    SELECT public.nexora_loyalty_digits(o.guest_phone) AS ph, count(*) AS n, max(o.created_at) AS last_at, COALESCE(sum(o.total_cop), 0)::bigint AS spent
    FROM public.nexora_orders o WHERE o.status = 'completed' AND public.nexora_loyalty_digits(o.guest_phone) <> '' GROUP BY 1
  )
  SELECT c.id, c.name, c.phone, c.accepts_promos, c.promo_consent_at, COALESCE(s.n, 0), s.last_at, COALESCE(s.spent, 0), c.stamps, c.free_coffees
  FROM public.nexora_loyalty_cards c LEFT JOIN st s ON s.ph = c.phone
  WHERE c.is_active
    AND (NOT only_consent OR c.accepts_promos)
    AND COALESCE(s.n, 0) >= GREATEST(min_orders, 0)
    AND (inactive_days IS NULL OR s.last_at IS NULL OR s.last_at < now() - make_interval(days => inactive_days))
    AND (NOT with_free_coffee OR c.free_coffees > 0)
  ORDER BY COALESCE(s.last_at, c.created_at) DESC
  LIMIT 2000;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.nexora_promo_staff(), public.nexora_order_set_customer(uuid, text, text, boolean), public.set_nexora_promo_consent(uuid, boolean),
  public.list_nexora_promo_audience(boolean, integer, integer, boolean), public.nexora_guest_promo_consent(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nexora_promo_staff(), public.nexora_order_set_customer(uuid, text, text, boolean), public.set_nexora_promo_consent(uuid, boolean),
  public.list_nexora_promo_audience(boolean, integer, integer, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.nexora_guest_promo_consent(uuid) TO anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.nexora_order_customer_card() FROM PUBLIC, anon, authenticated;

-- Tarjetas para los celulares de pedidos anteriores (sin permiso de promociones hasta que el cliente lo dé).
INSERT INTO public.nexora_loyalty_cards (name, phone)
SELECT DISTINCT ON (ph) CASE WHEN char_length(COALESCE(nm, '')) >= 2 THEN left(nm, 80) ELSE 'Cliente' END, ph
FROM (SELECT public.nexora_loyalty_digits(o.guest_phone) AS ph, NULLIF(btrim(COALESCE(o.guest_name, '')), '') AS nm, o.created_at
      FROM public.nexora_orders o WHERE o.guest_phone IS NOT NULL) x
WHERE ph ~ '^[0-9]{7,15}$'
ORDER BY ph, (nm IS NULL), created_at DESC
ON CONFLICT (phone) DO NOTHING;
