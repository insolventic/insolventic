/**
 * Registro del `catch` de una server action.
 *
 * Muchas actions lanzan dentro del `try` errores que son respuestas
 * esperadas: falta de permiso (`No tiene permisos para: …`) o datos que no
 * pasan el esquema (ZodError). Mandarlos a `logger.error` los subiría a
 * Sentry como fallos y taparía los de verdad (CLAUDE.md, «Logger Pattern»).
 * Esos van a `info`; todo lo demás, a `error`.
 *
 * Sin `'use server'`: lo importan los archivos de actions.
 */

import { ZodError } from 'zod';

import { logger, type LogContext } from '@/lib/logger';

const PERMISO_DENEGADO = /^No tienes? permisos?\b/;

/** true si el error es una respuesta esperada y no un fallo. */
export function esErrorEsperado(error: unknown): boolean {
  if (error instanceof ZodError) return true;
  return error instanceof Error && PERMISO_DENEGADO.test(error.message);
}

export function registrarErrorDeAction(
  mensaje: string,
  error: unknown,
  contexto: LogContext & { action: string },
): void {
  if (esErrorEsperado(error)) {
    logger.info(mensaje, {
      ...contexto,
      motivo: error instanceof ZodError ? 'validacion' : 'permiso',
    });
    return;
  }
  logger.error(mensaje, error, contexto);
}
