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
 * CÓMO SE PUBLICA UNA VERSIÓN NUEVA DE UNA PLANTILLA
 * ==================================================
 * 1. Copiar el archivo actual, sin tocarlo, a `<Nombre>@<versión>.html` en la
 *    misma carpeta (p. ej. `Auto de Admision@1.0.0.html`). Esa copia queda
 *    congelada: su huella está en `templates/versiones.lock.json`.
 * 2. Editar el archivo de siempre (`<Nombre>.html`) con la redacción nueva.
 * 3. Registrar las dos en `VERSIONES_REGISTRADAS`: la anterior con
 *    `vigenteHasta` = la fecha de corte y su archivo `@`, la nueva con
 *    `vigenteDesde` = esa misma fecha, el archivo de siempre y el motivo.
 * 4. `npm run templates:versiones` agrega la huella de la versión nueva al
 *    lock. Nunca reescribe una que ya está.
 *
 * UNA CORRECCIÓN QUE TIENE QUE LLEGAR A TODOS LOS CASOS
 * =====================================================
 * Una errata (una cita de ley mal escrita, un error de digitación) no puede
 * esperar a la fecha de corte. Tampoco se corrige editando el archivo de una
 * versión publicada ni regenerando el lock: el lock existe justamente para
 * que eso falle. Mientras la plantilla tenga una sola versión, el camino es
 * publicar una versión nueva **con una fecha de corte en un pasado remoto**:
 *
 *     { version: '1.0.0', archivo: '<Nombre>@1.0.0.html',
 *       vigenteDesde: null, vigenteHasta: '1900-01-01' },
 *     { version: '1.0.1', archivo: '<Nombre>.html',
 *       vigenteDesde: '1900-01-01', vigenteHasta: null,
 *       motivo: 'Errata: … Aprobó: …' },
 *
 * La 1.0.0 queda congelada y registrada (los documentos ya emitidos la
 * nombran), pero ninguna fecha real la elige. Los pasos 1 a 4 de arriba son
 * los mismos. **Quién aprueba que una corrección rija hacia atrás lo decide la
 * abogada**; el `motivo` lo deja escrito.
 *
 * Límite: con dos o más versiones fechadas, la errata llega así solo a la
 * primera. Una versión posterior no se puede corregir hacia atrás dentro de
 * su propio tramo, porque `problemasDeVersiones` no admite tramos vacíos ni
 * el lock admite quitar una versión. Si hace falta, se decide entonces cómo.
 *
 * LO QUE EL VERSIONADO NO CUBRE
 * =============================
 * El lock congela el **HTML de la plantilla**. El texto que el código inyecta
 * por placeholders (`placeholder-mapper.ts`, `placeholders/*`,
 * `membrete-centro.ts`) no forma parte de la versión: cambiarlo cambia la
 * salida de todas las versiones, también hacia atrás, sin que el lock falle.
 * Lo detecta el golden de render (`render-hashes.json`), y lo emitido se
 * puede reconstruir con los datos guardados por emisión
 * (`DocumentDataSnapshot`). Redacción legal que deba versionarse va en la
 * plantilla, no en el mapper.
 *
 * Los tests (`template-versions.test.ts`) fallan si una plantilla cambia sin
 * versión nueva, si un archivo congelado cambia, si hay huecos o solapes entre
 * vigencias o si una versión archivada deja placeholders sin resolver.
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

/** Una versión de plantilla registrada, con su vigencia. */
export interface VersionDePlantilla {
  /** `MAYOR.MENOR.PARCHE`. */
  version: string;
  /** Archivo HTML de la versión, en la misma carpeta que la plantilla. */
  archivo: string;
  /** Desde qué fecha rige (inclusive), `YYYY-MM-DD`; null = desde siempre. */
  vigenteDesde: string | null;
  /** Hasta qué fecha rige (exclusive), `YYYY-MM-DD`; null = sin fin. */
  vigenteHasta: string | null;
  /** Qué cambió y quién lo aprobó. Obligatorio salvo en la primera versión. */
  motivo?: string;
}

/** Una versión de plantilla ya elegida para un documento. */
export type VersionResuelta = VersionDePlantilla;

type RegistroDeVersiones = Readonly<
  Record<string, readonly VersionDePlantilla[]>
>;

/**
 * Versiones registradas, por id de plantilla, de la más vieja a la vigente.
 * Una plantilla que no aparece está en `VERSION_INICIAL`, en su archivo.
 *
 * Vacío a propósito: ninguna plantilla cambió de redacción desde que existe el
 * registro. La primera entrada llega con el primer cambio, siguiendo los pasos
 * del encabezado.
 */
export const VERSIONES_REGISTRADAS: RegistroDeVersiones = {};

/** `<Nombre>@1.2.3.html`: una versión congelada, no una plantilla del catálogo. */
const PATRON_VERSION_ARCHIVADA = /@\d+\.\d+\.\d+\.html$/;

/**
 * ¿Es este archivo la copia congelada de una versión anterior? Los tests que
 * recorren `templates/` buscando plantillas lo saltan: una versión archivada
 * no se corrige, la cubren el lock y su propio test de render.
 */
export function esVersionArchivada(nombreDeArchivo: string): boolean {
  return PATRON_VERSION_ARCHIVADA.test(nombreDeArchivo);
}

/** El nombre del archivo congelado de `version`. */
export function archivoDeVersion(fileName: string, version: string): string {
  return fileName.replace(/\.html$/, `@${version}.html`);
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

/** Las versiones de una plantilla: las registradas o la inicial implícita. */
export function versionesDe(
  template: Pick<DocumentTemplate, 'id' | 'fileName'>,
  registro: RegistroDeVersiones = VERSIONES_REGISTRADAS,
): readonly VersionDePlantilla[] {
  return (
    registro[template.id] ?? [
      {
        version: VERSION_INICIAL,
        archivo: template.fileName,
        vigenteDesde: null,
        vigenteHasta: null,
      },
    ]
  );
}

/** Ninguna versión de la plantilla rige en la fecha pedida. */
export class SinVersionVigenteError extends Error {
  readonly templateId: string;
  readonly fecha: string;

  constructor(templateId: string, fecha: string) {
    super(
      `La plantilla "${templateId}" no tiene una versión vigente el ${fecha}. ` +
        'El documento no se generó; avise al administrador del sistema.',
    );
    this.name = 'SinVersionVigenteError';
    this.templateId = templateId;
    this.fecha = fecha;
  }
}

/**
 * La versión que rige en `fecha`: la única cuyo intervalo
 * `[vigenteDesde, vigenteHasta)` la contiene. Las fechas `YYYY-MM-DD` se
 * comparan como texto, que para ese formato es el orden del calendario.
 *
 * Falla cerrado: si ninguna rige (un registro mal armado), lanza en vez de
 * caer a la vigente, porque eso es justo lo que el registro existe para
 * evitar.
 */
export function seleccionarVersion(
  templateId: string,
  versiones: readonly VersionDePlantilla[],
  fecha: string,
): VersionDePlantilla {
  const vigente = versiones.find(
    (v) =>
      (v.vigenteDesde === null || fecha >= v.vigenteDesde) &&
      (v.vigenteHasta === null || fecha < v.vigenteHasta),
  );
  if (!vigente) throw new SinVersionVigenteError(templateId, fecha);
  return vigente;
}

/** La versión de `template` vigente en `fecha`. */
export function versionDePlantilla(
  template: Pick<DocumentTemplate, 'id' | 'fileName'>,
  fecha: string,
  registro: RegistroDeVersiones = VERSIONES_REGISTRADAS,
): VersionResuelta {
  return seleccionarVersion(
    template.id,
    versionesDe(template, registro),
    fecha,
  );
}

const SEMVER = /^\d+\.\d+\.\d+$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

function compararSemver(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/**
 * Problemas de las versiones de una plantilla; vacío si están bien.
 *
 * Exige una línea de tiempo continua: la primera rige desde siempre, la última
 * sin fin, cada una termina el día en que empieza la siguiente (sin huecos ni
 * solapes), las versiones crecen, la vigente está en el archivo de siempre y
 * cada anterior en su archivo congelado.
 */
export function problemasDeVersiones(
  template: Pick<DocumentTemplate, 'id' | 'fileName'>,
  versiones: readonly VersionDePlantilla[],
): string[] {
  const id = template.id;
  if (versiones.length === 0) return [`${id}: sin versiones`];

  const problemas: string[] = [];
  versiones.forEach((v, i) => {
    const etiqueta = `${id}@${v.version}`;
    if (!SEMVER.test(v.version)) {
      problemas.push(`${etiqueta}: la versión no es MAYOR.MENOR.PARCHE`);
    }
    for (const [campo, valor] of [
      ['vigenteDesde', v.vigenteDesde],
      ['vigenteHasta', v.vigenteHasta],
    ] as const) {
      if (valor !== null && !FECHA.test(valor)) {
        problemas.push(`${etiqueta}: ${campo} no es YYYY-MM-DD`);
      }
    }
    if (
      v.vigenteDesde !== null &&
      v.vigenteHasta !== null &&
      v.vigenteDesde >= v.vigenteHasta
    ) {
      problemas.push(`${etiqueta}: vigenteDesde no es anterior a vigenteHasta`);
    }
    if (i === 0 && v.vigenteDesde !== null) {
      problemas.push(
        `${etiqueta}: la primera versión debe regir desde siempre`,
      );
    }
    if (i > 0) {
      const previa = versiones[i - 1];
      if (compararSemver(previa.version, v.version) >= 0) {
        problemas.push(`${etiqueta}: no es mayor que ${previa.version}`);
      }
      if (previa.vigenteHasta !== v.vigenteDesde) {
        problemas.push(
          `${etiqueta}: empieza el ${v.vigenteDesde} y la anterior termina el ${previa.vigenteHasta} (hueco o solape)`,
        );
      }
      if (!v.motivo?.trim()) {
        problemas.push(`${etiqueta}: falta el motivo del cambio`);
      }
    }
    const ultima = i === versiones.length - 1;
    if (ultima && v.vigenteHasta !== null) {
      problemas.push(`${etiqueta}: la vigente no puede tener fin`);
    }
    const archivoEsperado = ultima
      ? template.fileName
      : archivoDeVersion(template.fileName, v.version);
    if (v.archivo !== archivoEsperado) {
      problemas.push(
        `${etiqueta}: el archivo debe ser "${archivoEsperado}", no "${v.archivo}"`,
      );
    }
  });
  return problemas;
}
