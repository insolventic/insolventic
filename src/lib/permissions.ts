/**
 * Centralized permission constants and module configuration.
 *
 * This file is the single source of truth for:
 * - Permission string constants (type-safe, no magic strings)
 * - Module definitions (route, gate permission, related permissions)
 * - Helpers for route protection and module visibility
 *
 * IMPORTANT: This file must NOT import Prisma or any Node-only module
 * because it is used in the Edge Runtime middleware.
 */

// ---------------------------------------------------------------------------
// Permission Constants
// ---------------------------------------------------------------------------

export const P = {
  // Usuarios y Roles
  VER_USUARIOS: 'Ver usuarios',
  CREAR_USUARIOS: 'Crear usuarios',
  EDITAR_USUARIOS: 'Editar usuarios',
  ELIMINAR_USUARIOS: 'Eliminar usuarios',
  VER_ROLES: 'Ver roles',
  CREAR_ROLES: 'Crear roles',
  EDITAR_ROLES: 'Editar roles',
  ELIMINAR_ROLES: 'Eliminar roles',

  // Casos
  VER_CASOS: 'Ver casos',
  CREAR_CASOS: 'Crear casos',
  EDITAR_CASOS: 'Editar casos',
  // Mover un caso entre fases dispara la generación de documentos y deja
  // rastro en el expediente: es una decisión del trámite, no una edición de
  // datos. Separado de `EDITAR_CASOS` el 2026-12-09 (N-A1-14). La migración
  // 20261209000000_permiso_cambiar_fase se lo dio a todo rol que ya tenía
  // `EDITAR_CASOS`, así que nadie perdió acceso; desde ahí cada centro decide.
  CAMBIAR_FASE_CASOS: 'Cambiar fase de casos',
  ELIMINAR_CASOS: 'Eliminar casos',
  // Borrado físico desde la papelera. Solo Administrador (migración
  // 20261109000000_case_papelera). `ELIMINAR_CASOS` manda a la papelera y
  // restaura; este destruye.
  ELIMINAR_CASOS_DEFINITIVAMENTE: 'Eliminar casos definitivamente',
  VER_TODOS_CASOS: 'Ver todos los casos',
  VER_CASOS_PROPIOS: 'Ver casos propios',
  VER_CASOS_CLIENTE: 'Ver casos como cliente',

  // Acreedores
  VER_ACREEDORES: 'Ver acreedores',
  CREAR_ACREEDORES: 'Crear acreedores',
  EDITAR_ACREEDORES: 'Editar acreedores',
  ELIMINAR_ACREEDORES: 'Eliminar acreedores',

  // Deudores
  VER_DEUDORES: 'Ver deudores',
  CREAR_DEUDORES: 'Crear deudores',
  EDITAR_DEUDORES: 'Editar deudores',
  ELIMINAR_DEUDORES: 'Eliminar deudores',

  // Documentos
  VER_DOCUMENTOS: 'Ver documentos',
  GENERAR_DOCUMENTOS: 'Generar documentos',

  // Notificaciones
  VER_NOTIFICACIONES: 'Ver notificaciones',
  EDITAR_NOTIFICACIONES: 'Editar notificaciones',
  GESTIONAR_NOTIFICACIONES: 'Gestionar notificaciones',

  // Auditoría
  VER_AUDITORIA: 'Ver auditoría',

  // Calendario
  VER_CALENDARIO: 'Ver calendario',

  // Reportes
  VER_REPORTES: 'Ver reportes',

  // Pagos
  REGISTRAR_PAGOS: 'Registrar pagos',
} as const;

export type PermissionString = (typeof P)[keyof typeof P];

// ---------------------------------------------------------------------------
// Module Definitions
// ---------------------------------------------------------------------------

export interface ModuleDefinition {
  key: string;
  label: string;
  description: string;
  route: string;
  icon: string;
  gatePermission: PermissionString;
  /** Otros permisos que también abren el módulo, además de `gatePermission`. */
  alternateGatePermissions?: readonly PermissionString[];
  permissions: readonly PermissionString[];
}

export const MODULES = {
  cases: {
    key: 'cases',
    label: 'Gestión de Casos',
    description: 'Revisar y actualizar casos activos',
    route: '/cases',
    icon: 'FileText',
    gatePermission: P.VER_CASOS,
    permissions: [
      P.VER_CASOS,
      P.CREAR_CASOS,
      P.EDITAR_CASOS,
      P.CAMBIAR_FASE_CASOS,
      P.ELIMINAR_CASOS,
      P.ELIMINAR_CASOS_DEFINITIVAMENTE,
      P.VER_TODOS_CASOS,
      P.VER_CASOS_PROPIOS,
      P.VER_CASOS_CLIENTE,
      P.REGISTRAR_PAGOS,
    ],
  },
  users: {
    key: 'users',
    label: 'Gestión de Usuarios y Permisos',
    description: 'Administrar usuarios del sistema',
    route: '/users',
    icon: 'Users',
    gatePermission: P.VER_USUARIOS,
    permissions: [
      P.VER_USUARIOS,
      P.CREAR_USUARIOS,
      P.EDITAR_USUARIOS,
      P.ELIMINAR_USUARIOS,
      P.VER_ROLES,
      P.CREAR_ROLES,
      P.EDITAR_ROLES,
      P.ELIMINAR_ROLES,
    ],
  },
  creditors: {
    key: 'creditors',
    label: 'Gestión de Acreedores',
    description: 'Gestionar entidades financieras',
    route: '/creditors',
    icon: 'Building',
    gatePermission: P.VER_ACREEDORES,
    permissions: [
      P.VER_ACREEDORES,
      P.CREAR_ACREEDORES,
      P.EDITAR_ACREEDORES,
      P.ELIMINAR_ACREEDORES,
    ],
  },
  debtors: {
    key: 'debtors',
    label: 'Gestión de Deudores',
    description: 'Personas en proceso de insolvencia',
    route: '/debtors',
    icon: 'Users',
    gatePermission: P.VER_DEUDORES,
    permissions: [
      P.VER_DEUDORES,
      P.CREAR_DEUDORES,
      P.EDITAR_DEUDORES,
      P.ELIMINAR_DEUDORES,
    ],
  },
  documents: {
    key: 'documents',
    label: 'Documentos',
    description: 'Gestionar documentos legales',
    route: '/documents',
    icon: 'FileSearch',
    gatePermission: P.VER_DOCUMENTOS,
    permissions: [P.VER_DOCUMENTOS, P.GENERAR_DOCUMENTOS],
  },
  notifications: {
    key: 'notifications',
    label: 'Notificaciones',
    description: 'Centro de notificaciones',
    route: '/notifications',
    icon: 'Bell',
    gatePermission: P.VER_NOTIFICACIONES,
    permissions: [
      P.VER_NOTIFICACIONES,
      P.EDITAR_NOTIFICACIONES,
      P.GESTIONAR_NOTIFICACIONES,
    ],
  },
  auditLog: {
    key: 'auditLog',
    label: 'Auditoría',
    description: 'Registro de auditoría del sistema',
    route: '/audit-log',
    icon: 'Shield',
    gatePermission: P.VER_AUDITORIA,
    permissions: [P.VER_AUDITORIA],
  },
  calendar: {
    key: 'calendar',
    label: 'Calendario',
    description: 'Calendario de audiencias programadas',
    route: '/calendar',
    icon: 'Calendar',
    gatePermission: P.VER_CALENDARIO,
    // Quien programa audiencias (`Editar casos`) tiene que poder verlas. Es una
    // regla de código y no una asignación de roles: los roles de producción son
    // filas en la base, y el seed no les llega. Lo que ve cada quien lo sigue
    // acotando `getHearings`, por centro y por alcance de fila.
    alternateGatePermissions: [P.EDITAR_CASOS],
    permissions: [P.VER_CALENDARIO],
  },
  reports: {
    key: 'reports',
    label: 'Reportes',
    description: 'Reportes y exportación de datos',
    route: '/reports',
    icon: 'BarChart3',
    gatePermission: P.VER_REPORTES,
    permissions: [P.VER_REPORTES],
  },
} as const satisfies Record<string, ModuleDefinition>;

export type ModuleKey = keyof typeof MODULES;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Todos los permisos que abren un módulo. */
export function modulePermissions(module: ModuleDefinition): string[] {
  return [module.gatePermission, ...(module.alternateGatePermissions ?? [])];
}

/**
 * ¿Estos permisos abren el módulo? La usa el middleware, y por eso una ruta y su
 * tarjeta del dashboard no pueden discrepar.
 */
export function canEnterModule(
  module: ModuleDefinition,
  userPermissions: readonly string[],
): boolean {
  return modulePermissions(module).some((p) => userPermissions.includes(p));
}

/** La regla del calendario, para `getHearings`. */
export function puedeVerCalendario(
  userPermissions: readonly string[],
): boolean {
  return canEnterModule(MODULES.calendar, userPermissions);
}

/**
 * Given a pathname, return the module whose route matches (prefix match).
 */
export function getModuleForRoute(
  pathname: string,
): ModuleDefinition | undefined {
  return Object.values(MODULES).find((m) => pathname.startsWith(m.route));
}

/**
 * Return only the modules the user is allowed to see, based on their
 * permission array.
 */
export function getVisibleModules(
  userPermissions: string[],
): ModuleDefinition[] {
  return Object.values(MODULES).filter((m) =>
    canEnterModule(m, userPermissions),
  );
}

/**
 * Find which module a specific permission belongs to.
 */
export function getModuleForPermission(
  permission: string,
): ModuleDefinition | undefined {
  return Object.values(MODULES).find((m) =>
    (m.permissions as readonly string[]).includes(permission),
  );
}
