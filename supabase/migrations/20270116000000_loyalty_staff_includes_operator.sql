/*
  El rol "Encargado de turno" (operator: caja + salón + cocina) no podía guardar el WhatsApp del cliente en un pedido
  ni ver/buscar tarjetas de lealtad. Se agrega a la lista de personal que maneja la lealtad.
*/
CREATE OR REPLACE FUNCTION public.nexora_loyalty_staff()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT EXISTS (SELECT 1 FROM public.nexora_profiles p WHERE p.id = auth.uid() AND p.role IN ('owner', 'manager', 'cashier', 'waiter', 'operator', 'marketing')); $$;
