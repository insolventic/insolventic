/**
 * Escrituras concurrentes sobre un caso.
 *
 * Dos usuarios pueden editar el mismo expediente, o cambiarle la fase, al
 * mismo tiempo. Leer, validar y después escribir no basta: entre la lectura y
 * la escritura otro puede haber cambiado la fila, y la validación se hizo
 * contra datos que ya no existen. La escritura se condiciona en la base a lo
 * que se leyó (la `version` en la edición, la fase de origen en el cambio de
 * fase); si no coincide, no se escribe nada y el usuario recarga.
 *
 * Archivo sin `'use server'`: lo importan las server actions.
 */

import { Prisma } from '@prisma/client';

/** La edición se basó en una versión del caso que ya no es la vigente. */
export const MENSAJE_CASO_MODIFICADO =
  'Este caso fue modificado por otro usuario. Recargue la página e intente de nuevo.';

/** El cambio de fase se validó contra una fase que ya no es la del caso. */
export const MENSAJE_FASE_CAMBIADA =
  'La fase de este caso cambió mientras tanto. Recargue el caso y vuelva a intentarlo.';

/** El tipo de caso decide fases, formularios y plantillas: no se edita. */
export const MENSAJE_TIPO_INMUTABLE =
  'El tipo de un caso no se puede cambiar. Si se registró con el tipo equivocado, cree un caso nuevo y envíe este a la papelera.';

/**
 * Error que la action devuelve tal cual al usuario. Se distingue de los
 * errores inesperados, cuyo texto no debe llegar a la pantalla.
 */
export class ConflictoDeEscrituraError extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = 'ConflictoDeEscrituraError';
  }
}

/**
 * `update` con una condición extra en el `where` (la versión leída) lanza
 * P2025 cuando la fila ya no la cumple: otro la cambió en el intermedio.
 */
export function esFilaQueYaNoCoincide(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2025'
  );
}
