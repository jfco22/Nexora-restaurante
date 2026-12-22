/*
  # Densidad por insumo (gramos por mililitro)

  Para poder comprar o contar un insumo que esta en gramos usando litros, mililitros u onzas liquidas,
  cada insumo puede guardar cuantos gramos pesa 1 ml (agua = 1, leche = 1,03, aceite = 0,92...).
  El formulario de movimientos usa esa densidad para pasar solo a la unidad del inventario.
  - Columna nueva, opcional: no cambia ningun dato existente ni descuenta nada.
  - Se llenan las densidades que ya conocemos (las mismas que se usaron al pasar los liquidos a gramos).
*/
ALTER TABLE public.nexora_inventory_items
  ADD COLUMN IF NOT EXISTS density_g_per_ml numeric(8, 4) NULL;
ALTER TABLE public.nexora_inventory_items
  DROP CONSTRAINT IF EXISTS nexora_inventory_items_density_check;
ALTER TABLE public.nexora_inventory_items
  ADD CONSTRAINT nexora_inventory_items_density_check CHECK (density_g_per_ml IS NULL OR (density_g_per_ml > 0 AND density_g_per_ml <= 5));

UPDATE public.nexora_inventory_items i SET density_g_per_ml = d.dens
FROM (VALUES
  ('Agua en botellon 20000 ml', 1.0000), ('Leche de coco', 1.0100), ('Leche entera', 1.0300), ('Zumo de limon ZULIMON', 1.0300),
  ('Vinagre blanco', 1.0100), ('Aceite', 0.9200), ('Crema de leche', 1.0200), ('Salsa mostaza', 1.0500),
  ('Salsa de tomate', 1.1500), ('Salsa rosada', 1.0100)
) AS d(name, dens)
WHERE lower(btrim(i.name)) = lower(d.name) AND i.unit = 'g' AND i.density_g_per_ml IS NULL;
