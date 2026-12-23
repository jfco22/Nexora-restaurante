/** Qué pantallas puede abrir cada rol. Es la fuente única: el menú, las pantallas y el inicio la usan. */
export type ScreenId =
  | 'inicio' | 'carta' | 'salon' | 'caja' | 'cocina' | 'inventario' | 'ventas' | 'gastos' | 'reportes'
  | 'marketing' | 'equipo' | 'horas' | 'abiertos' | 'cuentas' | 'lealtad' | 'cupones' | 'comidas' | 'solicitudes' | 'costos' | 'horario' | 'mesas' | 'perfil';

const ALL: ScreenId[] = ['inicio', 'carta', 'salon', 'caja', 'cocina', 'inventario', 'ventas', 'gastos', 'reportes', 'marketing', 'equipo', 'horas', 'abiertos', 'cuentas', 'lealtad', 'cupones', 'comidas', 'solicitudes', 'horario', 'mesas', 'perfil'];

/** Costos por producto: solo el propietario. */
const OWNER_ONLY: ScreenId[] = ['costos'];

export const SCREENS_BY_ROLE: Record<string, ScreenId[]> = {
  owner: [...ALL, ...OWNER_ONLY],
  manager: ALL,
  cashier: ['inicio', 'carta', 'salon', 'caja', 'abiertos', 'lealtad', 'perfil'],
  waiter: ['inicio', 'carta', 'salon', 'caja', 'cocina', 'lealtad', 'perfil'],
  kitchen: ['inicio', 'cocina', 'inventario', 'perfil'],
  inventory: ['inicio', 'inventario', 'perfil'],
  marketing: ['inicio', 'marketing', 'lealtad', 'perfil'],
  auditor: ['inicio', 'perfil'],
  /** Encargado de turno: todo el proceso de caja, mesero y cocina, hasta cerrar caja. */
  operator: ['inicio', 'carta', 'salon', 'caja', 'cocina', 'abiertos', 'solicitudes', 'perfil'],
};

/** Sin perfil cargado (o con un rol desconocido) solo se permite lo mínimo. */
export const canOpen = (role: string | null | undefined, screen: ScreenId): boolean =>
  (SCREENS_BY_ROLE[role ?? ''] ?? ['inicio', 'perfil']).includes(screen);

/** Cifras generales de dinero (ventas, pagos, por cobrar): solo propietario y gerente. */
export const canSeeMoneyFigures = (role: string | null | undefined): boolean => role === 'owner' || role === 'manager';

/** Solo ver el tablero de cocina, sin avanzar pedidos. */
export const kitchenViewOnly = (role: string | null | undefined): boolean => role === 'waiter';

/** Solo ver la caja (pedidos por cobrar y turno), sin aprobar ni abrir/cerrar. */
export const cashViewOnly = (role: string | null | undefined): boolean => role === 'waiter';
