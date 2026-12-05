# Guía para desarrolladores y asistentes de IA — Nexora (El Taita, Iza, Boyacá)

Nexora es el sistema operativo del restaurante El Taita: pedidos, salón, caja, cocina, inventario, recetas, reportes, equipo y lealtad.
Stack: Vite + React + TypeScript + Tailwind, base de datos y autenticación en Supabase, publicado en un Worker de Cloudflare.

## Reglas de oro

1. **Nunca se trabaja directo sobre `main`.** `main` se publica solo en producción (el restaurante en vivo). Crea una rama (`feature/...` o `fix/...`), abre un Pull Request y espera la aprobación del propietario.
2. **Nunca pegues, escribas ni guardes claves** (service_role, sb_secret, tokens, contraseñas) en el chat, en el código ni en el repositorio. Usa solo las variables públicas `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`.
3. **No toques la base de datos de producción.** Desarrolla y prueba en un proyecto Supabase de pruebas. El propietario corre el SQL aprobado en producción.
4. **Todo cambio de base va en un archivo nuevo** en `supabase/migrations/` con nombre `AAAAMMDDHHMMSS_descripcion.sql` (siguiente al último existente). **Nunca edites una migración que ya se corrió.**
5. **Los datos del restaurante no se borran ni se editan a mano**: ventas, pagos, movimientos de inventario, horas y gastos son registros contables. Se corrigen con funciones que dejan rastro.
6. **Español claro** en textos de la interfaz y mensajes de error. El propietario no es técnico.

## Cómo está organizado el proyecto

- `src/` — aplicación React. `src/lib/` acceso a datos y reglas; `src/components/<area>/` pantallas (`salon`, `caja`, `cocina`, `inventory`, `menu`, `finanzas`, `equipo`, `loyalty`, `comidas`).
- `src/lib/permissions.ts` — qué pantalla ve cada rol (`owner`, `manager`, `cashier`, `waiter`, `kitchen`, `inventory`, `marketing`, `auditor`).
- `supabase/migrations/` — esquema y funciones SQL, en orden. `supabase/functions/` — Edge Functions (`create-staff-user`, `offsite-backup`, `meta-publish`).
- `docs/` — menú, recetas y preparaciones de referencia.

## Cómo se accede a los datos

- Las tablas tienen RLS y la mayoría **no se lee ni escribe directo**: se usan funciones `SECURITY DEFINER` (RPC) con validación de rol (`nexora_is_manager()` y similares). Una función que falta aparece como error `PGRST202` (migración sin aplicar).
- Toda función nueva: `REVOKE EXECUTE ... FROM PUBLIC, anon;` y `GRANT EXECUTE ... TO authenticated;`.
- Los `UPDATE`/`DELETE` de la aplicación deben llevar `WHERE` (la base bloquea los que no).
- La relación entre insumos, recetas, movimientos y preparaciones es **por id (uuid)**, nunca por nombre.
- Las ventas del reporte salen de `nexora_payments`; la comida del equipo se muestra aparte; el inventario se descuenta con `consume_nexora_order_inventory`.

## Cómo probar antes de proponer un cambio

```bash
npm ci
npm run typecheck
npm run lint
npm run build
```

Prueba el SQL nuevo en el proyecto de pruebas (no en producción) y confirma que se puede correr dos veces sin romperse. El SQL Editor de Supabase corre un script como una sola transacción y muestra solo el resultado de la última consulta.

## Pull Requests

- Un cambio por PR, con una descripción en español de qué cambia y por qué.
- Si hay SQL nuevo, indícalo arriba del PR con el nombre del archivo y si es de solo lectura.
- Los commits terminan con la firma de la herramienta que ayudó (por ejemplo `Co-Authored-By: ...`).
