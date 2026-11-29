/**
 * Lógica pura de `documentos-de-otro-tipo.ts`: a qué plantilla corresponde un
 * documento generado y si es del tipo de su caso. Sin Prisma, para poder
 * probarla sin base.
 *
 * `Document` no guarda el id de la plantilla de `templates-config.ts` (su
 * `templateId` apunta a la tabla `DocumentTemplate`, que la generación no
 * llena), así que la plantilla se reconoce por el nombre de archivo, que las
 * rutas de generación arman así:
 *
 *   - manual (`/documents`):        `{Nombre}_{caso}{sufijo}.{ext}`
 *   - automática y Regenerar:       `{caso}_{Nombre}{sufijo}.{ext}`
 *
 * con `{Nombre}` = el `name` de la plantilla con los espacios cambiados por
 * `_`, y `{sufijo}` vacío o `_{n}_{juzgado}` (`template-variants.ts`). Como
 * respaldo se mira `Document.name`, que en la automática es el nombre de la
 * plantilla, o `"{nombre} — {variante}"`.
 *
 * Un nombre puede ser prefijo de otro ("Auto Desistimiento" de insolvencia y
 * "Auto Desistimiento Conciliación"): gana el más largo que calce.
 */
import type {
  CaseType,
  DocumentTemplate,
} from '../../../src/features/document/templates-config';

export interface DocumentoGenerado {
  name: string;
  fileName: string | null;
  caseNumber: string;
  caseType: string;
}

export type Clasificacion =
  | { estado: 'del-tipo'; plantilla: DocumentTemplate }
  | { estado: 'de-otro-tipo'; plantilla: DocumentTemplate }
  | { estado: 'no-reconocido' };

const enArchivo = (nombre: string) => nombre.replace(/\s+/g, '_');

/** Lo que sigue al nombre tiene que ser el fin, un sufijo o la extensión. */
const terminaBien = (resto: string) =>
  resto === '' || resto.startsWith('_') || resto.startsWith('.');

function calza(doc: DocumentoGenerado, plantilla: DocumentTemplate): boolean {
  const n = enArchivo(plantilla.name);
  const archivo = doc.fileName ?? '';

  const manual = `${n}_${doc.caseNumber}`;
  if (archivo.startsWith(manual) && terminaBien(archivo.slice(manual.length))) {
    return true;
  }
  const automatica = `${doc.caseNumber}_${n}`;
  if (
    archivo.startsWith(automatica) &&
    terminaBien(archivo.slice(automatica.length))
  ) {
    return true;
  }
  return (
    doc.name === plantilla.name || doc.name.startsWith(`${plantilla.name} — `)
  );
}

export function clasificarDocumento(
  doc: DocumentoGenerado,
  plantillas: readonly DocumentTemplate[],
): Clasificacion {
  const candidatas = plantillas
    .filter((p) => calza(doc, p))
    .sort((a, b) => b.name.length - a.name.length);
  const plantilla = candidatas[0];
  if (!plantilla) return { estado: 'no-reconocido' };
  return plantilla.caseType === (doc.caseType as CaseType)
    ? { estado: 'del-tipo', plantilla }
    : { estado: 'de-otro-tipo', plantilla };
}

export interface ResumenDeCentro {
  centro: string;
  generados: number;
  delTipo: number;
  deOtroTipo: number;
  noReconocidos: number;
  /** Casos distintos con al menos un documento de otro tipo. */
  casosAfectados: number;
  /** `"{tipo del caso} ← {id de plantilla} ({tipo de la plantilla})"` → cantidad. */
  detalle: Record<string, number>;
}

export function resumirPorCentro(
  filas: ReadonlyArray<DocumentoGenerado & { centro: string; caseId: string }>,
  plantillas: readonly DocumentTemplate[],
): ResumenDeCentro[] {
  const porCentro = new Map<string, ResumenDeCentro & { casos: Set<string> }>();

  for (const fila of filas) {
    let r = porCentro.get(fila.centro);
    if (!r) {
      r = {
        centro: fila.centro,
        generados: 0,
        delTipo: 0,
        deOtroTipo: 0,
        noReconocidos: 0,
        casosAfectados: 0,
        detalle: {},
        casos: new Set(),
      };
      porCentro.set(fila.centro, r);
    }
    r.generados += 1;
    const c = clasificarDocumento(fila, plantillas);
    if (c.estado === 'del-tipo') r.delTipo += 1;
    else if (c.estado === 'no-reconocido') r.noReconocidos += 1;
    else {
      r.deOtroTipo += 1;
      r.casos.add(fila.caseId);
      const clave = `${fila.caseType} ← ${c.plantilla.id} (${c.plantilla.caseType})`;
      r.detalle[clave] = (r.detalle[clave] ?? 0) + 1;
    }
  }

  return [...porCentro.values()]
    .map(({ casos, ...r }) => ({ ...r, casosAfectados: casos.size }))
    .sort((a, b) => a.centro.localeCompare(b.centro));
}
