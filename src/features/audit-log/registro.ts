/**
 * Escritura del registro de auditoría.
 *
 * Vive aparte de `actions.ts` a propósito: ese archivo es `'use server'`, y
 * todo lo que exporta es una server action que el navegador puede invocar.
 * `createAuditLog` recibe `tenantId` y `actor` del llamador, sin autenticar,
 * así que expuesta como acción permitiría escribir entradas falsas en la
 * auditoría de cualquier centro. La auditoría es además la prueba de las
 * supresiones (ARCO). Es la convención de `CLAUDE.md`: los módulos que se
 * comparten entre acciones van en archivos sin `'use server'` (auditoría
 * independiente 2026-12-01, 🟢-1).
 */

import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

// `deleted` sobre un caso significa "a la papelera" desde el soft-delete
// (2026-11-08); `purged` es el borrado físico desde la papelera.
export type AuditAction =
  | 'created'
  | 'updated'
  | 'deleted'
  | 'restored'
  | 'purged';

export type AuditEntityType =
  | 'case'
  | 'debtor'
  | 'creditor'
  | 'user'
  | 'role'
  | 'contact'
  | 'document';

export interface AuditActorInfo {
  userId: string;
  userName: string;
  userCedula: string;
}

// ---------------------------------------------------------------------------
// Core: createAuditLog (espera el insert, nunca lanza)
// ---------------------------------------------------------------------------

/**
 * Crea una entrada inmutable de auditoría. Se llama desde cualquier server
 * action que mute datos.
 *
 * GC-M4 — POR QUÉ ESTO CAMBIÓ. La función hacía
 * `void prisma.auditLog.create(...)`: programaba el insert y volvía de
 * inmediato. Consecuencia que no es evidente: **un `await createAuditLog(...)`
 * en el call-site no esperaba nada**. Poner `await` en las 16 llamadas de
 * `case/actions.ts` sin tocar esto habría sido puramente cosmético.
 *
 * En Vercel serverless eso no es teórico: la función puede terminar al
 * devolver la respuesta y matar el insert en vuelo. Un expediente legal
 * modificado o borrado quedaba sin registro, de forma intermitente y
 * silenciosa — el peor modo de falla posible para una tabla de auditoría.
 *
 * Ahora SE ESPERA el insert. Lo que NO cambia es que nunca lanza: devuelve
 * `{ ok: false }`. El motivo es concreto: cuando se la llama, la mutación ya
 * ocurrió, y si rechazara, la acción respondería error por un cambio que sí
 * quedó hecho. Devolver un resultado deja
 * que cada llamador decida — `deleteCase` aborta el borrado si la auditoría no
 * quedó; una alta de deuda sigue adelante y deja constancia en el log.
 *
 * Esa constancia es el `logger.error` de abajo, y por eso lleva actor, centro y
 * campos: si el insert falla, es el único lugar donde queda quién hizo qué. Quien
 * sigue adelante no necesita registrar nada más.
 */
export async function createAuditLog(params: {
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  entityName: string;
  actor: AuditActorInfo;
  tenantId: string;
  metadata?: Record<string, string | number | boolean | null>;
}) {
  const {
    action,
    entityType,
    entityId,
    entityName,
    actor,
    tenantId,
    metadata,
  } = params;

  const actionLabels: Record<AuditAction, string> = {
    created: 'creado',
    updated: 'actualizado',
    deleted: 'eliminado',
    restored: 'restaurado',
    purged: 'eliminado definitivamente',
  };

  const entityLabels: Record<
    AuditEntityType,
    { label: string; article: string }
  > = {
    case: { label: 'caso', article: 'el' },
    debtor: { label: 'deudor', article: 'el' },
    creditor: { label: 'acreedor', article: 'el' },
    user: { label: 'usuario', article: 'el' },
    role: { label: 'rol', article: 'el' },
    contact: { label: 'contacto', article: 'el' },
    document: { label: 'documento', article: 'el' },
  };

  const actionLabel = actionLabels[action];
  const { label, article } = entityLabels[entityType];

  const description = `Se ha ${actionLabel} ${article} ${label} '${entityName}' por el usuario ${actor.userName} con cédula ${actor.userCedula}`;

  try {
    await prisma.auditLog.create({
      data: {
        action,
        entityType,
        entityId,
        entityName,
        userId: actor.userId,
        userName: actor.userName,
        userCedula: actor.userCedula,
        description,
        metadata: metadata ? JSON.parse(JSON.stringify(metadata)) : undefined,
        tenantId,
      },
    });
    return { ok: true as const };
  } catch (error) {
    // No se relanza: ver el docblock. Pero sí se reporta — una auditoría que
    // no se escribe es un incidente, no un evento esperado, así que va a
    // Sentry vía `logger.error`.
    logger.error('No se pudo escribir el registro de auditoría', error, {
      action: 'createAuditLog',
      entityType,
      entityId,
      auditedAction: action,
      userId: actor.userId,
      tenantId,
      changedFields: metadata?.changedFields,
    });
    return { ok: false as const };
  }
}
