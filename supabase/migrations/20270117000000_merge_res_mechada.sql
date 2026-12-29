-- 198: UNE "Res mechada" y "Res mechada BBQ" en UN SOLO insumo llamado "Carne res mechada".
--  * Todas las recetas, opciones, preparados, salidas de cocina y solicitudes de gasto que usaban "Res mechada BBQ"
--    (o "Res mechada") pasan a "Carne res mechada" SIN cambiar los gramos de cada receta.
--  * El stock (conteo) de los dos se SUMA. El historial de movimientos de los dos queda junto.
--  * Alerta minima: la mas alta de las dos. Costo: promedio ponderado por el stock (si alguno no tiene stock, usa el que tenga costo).
--  * Si una misma receta usaba los dos insumos, las cantidades se SUMAN en una sola linea.
--  * Antes guarda copia en nexora_respaldo_198_items y nexora_respaldo_198_movimientos (con RLS, cerradas al publico).
--  * NO toca ventas, pedidos, pagos ni gastos. Si algo no cuadra (unidades distintas, no encuentra los insumos) SE DETIENE sin cambiar nada.
--  * No se puede correr dos veces.
DO $$
DECLARE
  v_keep uuid; v_lose uuid; v_n bigint; v_new text := 'Carne res mechada';
  k record; l record; v_cost numeric; v_stock numeric;
BEGIN
  IF to_regclass('public.nexora_respaldo_198_items') IS NOT NULL THEN RAISE EXCEPTION 'El 198 ya se aplico (existe su respaldo). No se cambio nada.'; END IF;
  SELECT count(*), min(id::text)::uuid INTO v_n, v_keep FROM public.nexora_inventory_items WHERE lower(btrim(name)) = 'res mechada';
  IF v_n <> 1 THEN RAISE EXCEPTION 'No encontre exactamente un insumo llamado "Res mechada" (hay %). No se cambio nada.', v_n; END IF;
  SELECT count(*), min(id::text)::uuid INTO v_n, v_lose FROM public.nexora_inventory_items WHERE lower(btrim(name)) = 'res mechada bbq';
  IF v_n <> 1 THEN RAISE EXCEPTION 'No encontre exactamente un insumo llamado "Res mechada BBQ" (hay %). No se cambio nada.', v_n; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_inventory_items WHERE lower(btrim(name)) = lower(v_new)) THEN RAISE EXCEPTION 'Ya existe un insumo llamado "%". No se cambio nada.', v_new; END IF;
  SELECT * INTO k FROM public.nexora_inventory_items WHERE id = v_keep;
  SELECT * INTO l FROM public.nexora_inventory_items WHERE id = v_lose;
  IF k.unit <> l.unit THEN RAISE EXCEPTION '"Res mechada" (%) y "Res mechada BBQ" (%) tienen unidades distintas. No se cambio nada.', k.unit, l.unit; END IF;
  IF EXISTS (SELECT 1 FROM public.nexora_preparations WHERE output_item_id = v_keep)
     AND EXISTS (SELECT 1 FROM public.nexora_preparations WHERE output_item_id = v_lose) THEN
    RAISE EXCEPTION 'Los dos insumos son el resultado de una cocina distinta. Dime y lo unificamos con cuidado. No se cambio nada.'; END IF;

  -- Respaldo
  CREATE TABLE public.nexora_respaldo_198_items AS SELECT * FROM public.nexora_inventory_items WHERE id IN (v_keep, v_lose);
  CREATE TABLE public.nexora_respaldo_198_movimientos AS SELECT * FROM public.nexora_inventory_movements WHERE item_id IN (v_keep, v_lose);
  ALTER TABLE public.nexora_respaldo_198_items ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.nexora_respaldo_198_movimientos ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.nexora_respaldo_198_items, public.nexora_respaldo_198_movimientos FROM anon, authenticated;

  -- Recetas de producto: si una receta ya tiene los dos, se suman las cantidades
  UPDATE public.nexora_product_recipes a SET quantity = a.quantity + b.quantity
    FROM public.nexora_product_recipes b WHERE a.item_id = v_keep AND b.item_id = v_lose AND a.product_id = b.product_id;
  DELETE FROM public.nexora_product_recipes b WHERE b.item_id = v_lose
    AND EXISTS (SELECT 1 FROM public.nexora_product_recipes a WHERE a.item_id = v_keep AND a.product_id = b.product_id);
  UPDATE public.nexora_product_recipes SET item_id = v_keep WHERE item_id = v_lose;
  -- Opciones de producto
  UPDATE public.nexora_option_choice_lines a SET quantity = a.quantity + b.quantity
    FROM public.nexora_option_choice_lines b WHERE a.item_id = v_keep AND b.item_id = v_lose AND a.choice_id = b.choice_id;
  DELETE FROM public.nexora_option_choice_lines b WHERE b.item_id = v_lose
    AND EXISTS (SELECT 1 FROM public.nexora_option_choice_lines a WHERE a.item_id = v_keep AND a.choice_id = b.choice_id);
  UPDATE public.nexora_option_choice_lines SET item_id = v_keep WHERE item_id = v_lose;
  -- Ingredientes de cocina (preparados)
  UPDATE public.nexora_preparation_lines a SET quantity = a.quantity + b.quantity
    FROM public.nexora_preparation_lines b WHERE a.item_id = v_keep AND b.item_id = v_lose AND a.preparation_id = b.preparation_id;
  DELETE FROM public.nexora_preparation_lines b WHERE b.item_id = v_lose
    AND EXISTS (SELECT 1 FROM public.nexora_preparation_lines a WHERE a.item_id = v_keep AND a.preparation_id = b.preparation_id);
  UPDATE public.nexora_preparation_lines SET item_id = v_keep WHERE item_id = v_lose;
  -- Salidas extra de cocina
  UPDATE public.nexora_preparation_outputs a SET quantity = a.quantity + b.quantity
    FROM public.nexora_preparation_outputs b WHERE a.item_id = v_keep AND b.item_id = v_lose AND a.preparation_id = b.preparation_id;
  DELETE FROM public.nexora_preparation_outputs b WHERE b.item_id = v_lose
    AND EXISTS (SELECT 1 FROM public.nexora_preparation_outputs a WHERE a.item_id = v_keep AND a.preparation_id = b.preparation_id);
  UPDATE public.nexora_preparation_outputs SET item_id = v_keep WHERE item_id = v_lose;
  -- Cocina que produce el insumo, solicitudes de gasto, notas del asistente, promociones
  UPDATE public.nexora_preparations SET output_item_id = v_keep WHERE output_item_id = v_lose;
  UPDATE public.nexora_expense_requests SET item_id = v_keep WHERE item_id = v_lose;
  UPDATE public.nexora_assistant_notes SET item_id = v_keep WHERE item_id = v_lose;
  UPDATE public.nexora_promotions SET item_id = v_keep WHERE item_id = v_lose;
  -- Historial de movimientos
  UPDATE public.nexora_inventory_movements SET item_id = v_keep WHERE item_id = v_lose;

  -- Datos del insumo que se queda
  v_stock := COALESCE(k.current_stock, 0) + COALESCE(l.current_stock, 0);
  v_cost := CASE
    WHEN COALESCE(k.unit_cost_cop, 0) = 0 THEN COALESCE(l.unit_cost_cop, 0)
    WHEN COALESCE(l.unit_cost_cop, 0) = 0 THEN k.unit_cost_cop
    WHEN COALESCE(k.current_stock, 0) + COALESCE(l.current_stock, 0) > 0 AND COALESCE(k.current_stock, 0) >= 0 AND COALESCE(l.current_stock, 0) >= 0
      THEN (k.unit_cost_cop * k.current_stock + l.unit_cost_cop * l.current_stock) / (k.current_stock + l.current_stock)
    ELSE k.unit_cost_cop END;
  DELETE FROM public.nexora_inventory_items WHERE id = v_lose;
  UPDATE public.nexora_inventory_items SET
    name = v_new,
    current_stock = v_stock,
    min_stock = greatest(k.min_stock, l.min_stock),
    unit_cost_cop = round(v_cost, 4),
    is_active = (k.is_active OR l.is_active)
  WHERE id = v_keep;
END $$;

SELECT i.name AS insumo, i.unit AS unidad, round(i.current_stock, 3) AS stock, i.unit_cost_cop AS costo, i.min_stock AS alerta,
  (SELECT count(*) FROM public.nexora_product_recipes r WHERE r.item_id = i.id) AS recetas_de_producto,
  (SELECT count(*) FROM public.nexora_preparation_lines r WHERE r.item_id = i.id) AS ingredientes_de_cocina
FROM public.nexora_inventory_items i WHERE lower(i.name) LIKE '%res mechada%';
