/*
  # Tarjeta de lealtad digital: cada 10 pedidos, un café El Taita

  - nexora_loyalty_cards: una tarjeta por cliente (nombre + celular). Guarda los sellos del ciclo actual
    (0–9) y los cafés ganados sin canjear.
  - nexora_loyalty_events: historial de sellos y canjes (un pedido solo puede sellar una vez).
  - Sello automático: cuando un pedido con el celular de una tarjeta pasa a "entregado", suma un sello.
    Para pedidos de mesa (sin celular) el personal suma el sello con un botón.
  - get_nexora_loyalty_card(token): la usa el cliente (sin cuenta) en su enlace personal para ver su tarjeta.
  Personal que puede operar: propietario, gerente, cajero, mesero y marketing.
*/
CREATE TABLE IF NOT EXISTS public.nexora_loyalty_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  phone text NOT NULL CHECK (phone ~ '^[0-9]{7,15}$'),
  token text NOT NULL UNIQUE DEFAULT substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  stamps integer NOT NULL DEFAULT 0 CHECK (stamps BETWEEN 0 AND 9),
  free_coffees integer NOT NULL DEFAULT 0 CHECK (free_coffees >= 0),
  total_stamps integer NOT NULL DEFAULT 0,
  redeemed_coffees integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS nexora_loyalty_cards_phone_idx ON public.nexora_loyalty_cards(phone);

CREATE TABLE IF NOT EXISTS public.nexora_loyalty_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id uuid NOT NULL REFERENCES public.nexora_loyalty_cards(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('stamp', 'redeem')),
  order_id uuid REFERENCES public.nexora_orders(id),
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS nexora_loyalty_events_order_idx ON public.nexora_loyalty_events(order_id) WHERE kind = 'stamp' AND order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS nexora_loyalty_events_card_idx ON public.nexora_loyalty_events(card_id, created_at DESC);

ALTER TABLE public.nexora_loyalty_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nexora_loyalty_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.nexora_loyalty_cards, public.nexora_loyalty_events FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.nexora_loyalty_staff()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role IN ('owner', 'manager', 'cashier', 'waiter', 'marketing')); $$;

CREATE OR REPLACE FUNCTION public.nexora_loyalty_digits(phone_input text)
RETURNS text
LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE WHEN length(regexp_replace(COALESCE(phone_input, ''), '[^0-9]', '', 'g')) > 10
                  THEN right(regexp_replace(phone_input, '[^0-9]', '', 'g'), 10)
                  ELSE regexp_replace(COALESCE(phone_input, ''), '[^0-9]', '', 'g') END; $$;

-- Suma un sello (uso interno): cada 10 sellos se gana un café.
CREATE OR REPLACE FUNCTION public.nexora_loyalty_add_stamp(card_id_input uuid, order_id_input uuid, user_input uuid, note_input text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_stamps integer; v_free integer;
BEGIN
  SELECT c.stamps, c.free_coffees INTO v_stamps, v_free FROM public.nexora_loyalty_cards c WHERE c.id = card_id_input AND c.is_active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La tarjeta no existe o está desactivada'; END IF;
  INSERT INTO public.nexora_loyalty_events (card_id, kind, order_id, note, created_by) VALUES (card_id_input, 'stamp', order_id_input, note_input, user_input);
  v_stamps := v_stamps + 1;
  IF v_stamps >= 10 THEN v_stamps := 0; v_free := v_free + 1; END IF;
  UPDATE public.nexora_loyalty_cards
  SET stamps = v_stamps, free_coffees = v_free, total_stamps = total_stamps + 1, updated_at = now()
  WHERE id = card_id_input;
  RETURN v_stamps;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.nexora_loyalty_add_stamp(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.list_nexora_loyalty_cards(search_input text DEFAULT NULL)
RETURNS TABLE(card_id uuid, name text, phone text, token text, stamps integer, free_coffees integer, total_stamps integer, redeemed_coffees integer, is_active boolean, last_activity timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_q text := NULLIF(btrim(COALESCE(search_input, '')), '');
BEGIN
  IF NOT public.nexora_loyalty_staff() THEN RAISE EXCEPTION 'No tienes permiso para ver las tarjetas de lealtad'; END IF;
  RETURN QUERY
  SELECT c.id, c.name, c.phone, c.token, c.stamps, c.free_coffees, c.total_stamps, c.redeemed_coffees, c.is_active, c.updated_at
  FROM public.nexora_loyalty_cards c
  WHERE v_q IS NULL OR c.name ILIKE '%' || v_q || '%' OR c.phone LIKE '%' || public.nexora_loyalty_digits(v_q) || '%'
  ORDER BY c.updated_at DESC
  LIMIT 100;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_nexora_loyalty_card(name_input text, phone_input text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_phone text := public.nexora_loyalty_digits(phone_input); v_id uuid;
BEGIN
  IF NOT public.nexora_loyalty_staff() THEN RAISE EXCEPTION 'No tienes permiso para crear tarjetas de lealtad'; END IF;
  IF char_length(btrim(COALESCE(name_input, ''))) < 2 THEN RAISE EXCEPTION 'Escribe el nombre del cliente'; END IF;
  IF v_phone !~ '^[0-9]{7,15}$' THEN RAISE EXCEPTION 'Escribe un celular válido'; END IF;
  SELECT c.id INTO v_id FROM public.nexora_loyalty_cards c WHERE c.phone = v_phone;
  IF FOUND THEN RAISE EXCEPTION 'Ese celular ya tiene tarjeta'; END IF;
  INSERT INTO public.nexora_loyalty_cards (name, phone) VALUES (btrim(name_input), v_phone) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.add_nexora_loyalty_stamp(card_id_input uuid, order_number_input bigint DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_order uuid;
BEGIN
  IF NOT public.nexora_loyalty_staff() THEN RAISE EXCEPTION 'No tienes permiso para sumar sellos'; END IF;
  IF order_number_input IS NOT NULL THEN
    SELECT o.id INTO v_order FROM public.nexora_orders o WHERE o.order_number = order_number_input AND o.status <> 'cancelled';
    IF NOT FOUND THEN RAISE EXCEPTION 'No encontramos el pedido #%', order_number_input; END IF;
    IF EXISTS (SELECT 1 FROM public.nexora_loyalty_events e WHERE e.order_id = v_order AND e.kind = 'stamp') THEN
      RAISE EXCEPTION 'El pedido #% ya sumó un sello', order_number_input;
    END IF;
  END IF;
  RETURN public.nexora_loyalty_add_stamp(card_id_input, v_order, auth.uid(), CASE WHEN v_order IS NULL THEN 'Sello manual' END);
END;
$$;

CREATE OR REPLACE FUNCTION public.redeem_nexora_loyalty_coffee(card_id_input uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_free integer;
BEGIN
  IF NOT public.nexora_loyalty_staff() THEN RAISE EXCEPTION 'No tienes permiso para canjear cafés'; END IF;
  SELECT c.free_coffees INTO v_free FROM public.nexora_loyalty_cards c WHERE c.id = card_id_input FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'La tarjeta no existe'; END IF;
  IF v_free < 1 THEN RAISE EXCEPTION 'Esta tarjeta no tiene cafés para canjear'; END IF;
  INSERT INTO public.nexora_loyalty_events (card_id, kind, created_by, note) VALUES (card_id_input, 'redeem', auth.uid(), 'Café El Taita canjeado');
  UPDATE public.nexora_loyalty_cards SET free_coffees = free_coffees - 1, redeemed_coffees = redeemed_coffees + 1, updated_at = now() WHERE id = card_id_input;
  RETURN v_free - 1;
END;
$$;

-- Lo que ve el cliente en su enlace personal (sin iniciar sesión).
CREATE OR REPLACE FUNCTION public.get_nexora_loyalty_card(token_input text)
RETURNS TABLE(name text, stamps integer, free_coffees integer, redeemed_coffees integer, goal integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT split_part(c.name, ' ', 1), c.stamps, c.free_coffees, c.redeemed_coffees, 10
  FROM public.nexora_loyalty_cards c
  WHERE c.token = token_input AND c.is_active AND char_length(token_input) >= 12;
$$;

-- Sello automático al entregar un pedido que trae el celular de una tarjeta.
CREATE OR REPLACE FUNCTION public.nexora_loyalty_on_order_completed()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_card uuid;
BEGIN
  BEGIN
    IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND COALESCE(NEW.total_cop, 0) > 0
       AND public.nexora_loyalty_digits(NEW.guest_phone) <> '' THEN
      SELECT c.id INTO v_card FROM public.nexora_loyalty_cards c WHERE c.phone = public.nexora_loyalty_digits(NEW.guest_phone) AND c.is_active;
      IF v_card IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.nexora_loyalty_events e WHERE e.order_id = NEW.id AND e.kind = 'stamp') THEN
        PERFORM public.nexora_loyalty_add_stamp(v_card, NEW.id, NULL, 'Sello automático');
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL; -- la lealtad nunca debe impedir entregar un pedido
  END;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS nexora_loyalty_on_order_completed ON public.nexora_orders;
CREATE TRIGGER nexora_loyalty_on_order_completed AFTER UPDATE OF status ON public.nexora_orders
  FOR EACH ROW EXECUTE FUNCTION public.nexora_loyalty_on_order_completed();

REVOKE EXECUTE ON FUNCTION public.list_nexora_loyalty_cards(text), public.save_nexora_loyalty_card(text, text),
  public.add_nexora_loyalty_stamp(uuid, bigint), public.redeem_nexora_loyalty_coffee(uuid), public.nexora_loyalty_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_nexora_loyalty_cards(text), public.save_nexora_loyalty_card(text, text),
  public.add_nexora_loyalty_stamp(uuid, bigint), public.redeem_nexora_loyalty_coffee(uuid), public.nexora_loyalty_staff() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.get_nexora_loyalty_card(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_nexora_loyalty_card(text) TO anon, authenticated;
