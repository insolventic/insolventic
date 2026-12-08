/**
 * Versiones de plantilla y su vigencia.
 *
 * Cada plantilla de `ALL_TEMPLATES` tiene una o más versiones. La que se usa
 * para un documento la elige la **fecha de referencia del expediente**
 * (`fechaDeReferenciaDeVigencia`), igual que el SMMLV. Una plantilla sin
 * versiones registradas tiene una sola, implícita: `1.0.0`, vigente siempre,
 * en el archivo de `templates-config.ts`.
 *
 * El porqué está en docs/DIAGNOSTICO_PLANTILLAS_EDITABLES.md §3.4 y §6
 * (Opción A): un cambio de redacción no debe aplicarse hacia atrás a los
 * casos radicados antes.
 *
 * Archivo sin `'use server'`: lo importan módulos normales y server actions.
 */

import {
  displayTimeZone,
  nowColombia,
  parseDateOnly,
} from '@/lib/date-colombia';

import type { DocumentTemplate } from './templates-config';

/** La versión que tiene toda plantilla mientras no se registre otra. */
export const VERSION_INICIAL = '1.0.0';

/** Una versión de plantilla ya elegida para un documento. */
export interface VersionResuelta {
  version: string;
  /** Archivo HTML de la versión, en la misma carpeta que la plantilla. */
  archivo: string;
  /** Desde qué fecha rige (inclusive), `YYYY-MM-DD`; null = desde siempre. */
  vigenteDesde: string | null;
  /** Hasta qué fecha rige (exclusive), `YYYY-MM-DD`; null = sin fin. */
  vigenteHasta: string | null;
}

/** Una fecha como `YYYY-MM-DD` en el calendario en que se muestra. */
function aFechaCalendario(fecha: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: displayTimeZone(fecha),
  }).format(fecha);
}

/**
 * LA REGLA DE VIGENCIA, EN UN SOLO LUGAR.
 *
 * La fecha que decide qué versión de plantilla rige para un expediente es la
 * de **radicación**; sin ella, la de creación del expediente. Es el mismo
 * criterio que `smmlvYearForCase` (validation-rules.ts) y es una decisión
 * PROVISIONAL: la tiene que validar la abogada (preguntas 7 y 8 del
 * diagnóstico). Si cambia —p. ej. a la fecha de admisión, o a la de emisión
 * del documento—, se cambia esta función y nada más.
 *
 * La fecha se lee en el calendario de Colombia, respetando las filas viejas
 * ancladas a medianoche UTC (`displayTimeZone`): leerla cruda daría el día
 * anterior para una fecha-sin-hora. Sin ninguna de las dos fechas (la
 * validación de un payload antes de que exista la fila) se usa hoy.
 */
export function fechaDeReferenciaDeVigencia(caso: {
  filingDate?: Date | string | null;
  createdDate?: Date | string | null;
}): string {
  const fecha =
    parseDateOnly(caso.filingDate) ?? parseDateOnly(caso.createdDate);
  return aFechaCalendario(fecha ?? nowColombia());
}

/**
 * La versión de `template` vigente en `fecha`.
 *
 * Hoy todas las plantillas están en su versión inicial; el registro de
 * versiones con vigencia se completa en este mismo módulo cuando llegue el
 * primer cambio de redacción.
 */
export function versionDePlantilla(
  template: DocumentTemplate,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _fecha: string,
): VersionResuelta {
  return {
    version: VERSION_INICIAL,
    archivo: template.fileName,
    vigenteDesde: null,
    vigenteHasta: null,
  };
}
