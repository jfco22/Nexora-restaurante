# Nexora · El Taita (restaurante, Iza, Boyacá) — guía para quien trabaje en este proyecto con Claude

> Este archivo lo lee Claude automáticamente. Mantiene a todo el equipo trabajando igual.

## Colaboradores (quién aporta)
| Perfil | Rol | Firma en commits |
|---|---|---|
| Propietario (jfco22) | Dueño del restaurante y de la base de datos (usa Claude Code) | `Co-Authored-By: Claude …` |
| **<NOMBRE_DEL_COMPAÑERO>** | Colaborador | `Co-Authored-By: Claude …` + `Colaborador: <NOMBRE_DEL_COMPAÑERO>` |

Cada commit/PR nuevo termina con:
```
Co-Authored-By: Claude <modelo> <noreply@anthropic.com>
Claude-Session: <enlace de la sesión>
Colaborador: <nombre de quien lo pidió>
```

## Qué es
Sistema operativo del restaurante: carta digital, salón/mesas, cocina, caja, inventario y recetas, gastos, ventas, fidelización, reportes, roles.
Stack: Vite + React + TypeScript + Tailwind + Supabase (Postgres con RLS). Un push a `main` se despliega solo a un Cloudflare Worker. Dominio objetivo: eltaita.shop.

## Reglas de trabajo (importantes)
- **Idioma:** español, simple, breve y amable. El propietario no es técnico. Nunca pedirle secretos/llaves.
- **Antes de cambiar:** si dice "analiza / genera un status", no se cambia nada.
- **Base de datos:** el propietario ejecuta el SQL a mano en el SQL Editor de Supabase (proyecto `bolt-native-database`, rama `main` = PRODUCCIÓN). El SQL Editor corre un script como UNA transacción (si falla, no cambia nada).
  - Todo cambio de esquema/RPC va en `supabase/migrations/<timestamp>_nombre.sql` y además se entrega como archivo SQL **numerado y con nombre descriptivo** (los de solo lectura terminan en `_SOLO_LEE.sql`). Último número usado: **127**.
  - Los `UPDATE`/`DELETE` necesitan `WHERE` (pg-safeupdate).
  - **Probar siempre el SQL primero** en un Postgres 16 temporal (stub) antes de entregarlo.
  - Los scripts de corrección de datos deben cuadrar los dos lados a la vez (p. ej. productos del pedido Y pagos).
- **Despliegue:** push a `main` despliega. Si el frontend depende de una migración nueva, NO se une a `main` hasta que el propietario confirme que corrió el SQL (trabajar en una rama).
- **Verificación TypeScript:** el repo no trae `node_modules`; los errores de tipos de react/lucide son ruido de entorno.

## Conceptos del dominio
- Roles: owner, manager, cashier, waiter, kitchen, inventory, marketing, auditor, operator. Funciones de ayuda: `nexora_is_manager()`, `nexora_is_operator()`.
- Pedidos (`nexora_orders` / `nexora_order_items`): estados draft, pending_payment, submitted, accepted, ready, completed, cancelled. Estados que descuentan inventario: submitted, accepted, ready, completed.
- Pagos (`nexora_payments`): cash/card/bre_b, paid/pending. Pagos divididos por valor o por productos (`nexora_payment_items`). Bre-B en salón queda `pending` hasta confirmar.
- **Candado de cuentas (SQL 116):** un pedido marcado `paid` (sin crédito, valor > 0) debe tener pagos `paid` = valor exacto; si no, la operación se rechaza. Las ediciones del administrador reabren/cierran la cuenta solas. Pestaña **Revisión** en "Mesas y cuentas".
- Inventario: `nexora_inventory_items` (unidad g/kg/ml/l/unidad, costo numérico), `nexora_inventory_movements` (purchase/consumption/waste/adjustment; `stock = suma de movimientos`). Los descuentos por venta salen de `nexora_order_requirements(order_id)` (recetas + combos por componentes + adicionales). Cocinar (preparaciones) consume crudos y produce un ajuste con nota `Cocinar: …`. Los combos NO llevan receta propia.
- Administración: `nexora_admin_log` guarda respaldo de borrados; RPC `admin_*` para editar cuentas/mesas.

## Reconstrucción de inventario (en curso)
Objetivo: inventario inicial del 28 nov = conteo físico del 5 dic (antes de abrir) + lo gastado/entrado del 28 nov al 4 dic; luego volver a descontar todas las ventas.
Orden: arreglar recetas (127) → costos (118) → 107 copia → 113 cálculo (guardar CSV) → 123 limpiar → 124 tabla → importar CSV → 125 cargar → 126 reaplicar → 122 y revisión de salud. Reversa: 108.
Pendientes conocidos: receta "Res mechada" en unidad con gramos; posible doble descuento en birria; compra "3 coordilleras" registrada en Cerveza MITICA; costos por unidad de ~82 insumos; confirmar conteo del 5 dic.

## Orden de entrega al propietario
Primero una frase de qué se hará; al final: qué quedó, el archivo, un siguiente paso y, si hay, fuentes. Sin recapitular pasos.
