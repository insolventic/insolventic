/**
 * Datos usados en una emisión: lo que hace falta, junto con la versión de la
 * plantilla, para reproducir el HTML de un documento emitido (brecha P0 de
 * docs/DIAGNOSTICO_PLANTILLAS_EDITABLES.md §5).
 *
 * QUÉ SE GUARDA
 * =============
 * Exactamente lo que recibe el render: los placeholders ya escapados, con el
 * overlay de la variante aplicado, y el contexto de bloques (`{{#each}}`,
 * `{{#if}}`). En JSON canónico —claves ordenadas, fechas en ISO— para que los
 * mismos datos den siempre la misma huella y dos emisiones iguales compartan
 * la fila (`DocumentDataSnapshot`, única por caso y huella).
 *
 * QUÉ NO SE GUARDA
 * ================
 * Las firmas y el sello del centro llegan a los placeholders como `data:` URI
 * (`aplicarImagenesPrivadas`). Sus bytes son datos privados que el repo dejó
 * de versionar a propósito (docs/DECISIONES.md §2026-11-20): acá se reemplazan
 * por `sha256:<huella>`. Alcanza para probar qué imagen se usó sin copiarla.
 *
 * Tamaño medido sobre los 22 escenarios del golden master: 477 a 604 claves y
 * 20 a 73 KB de JSON por caso, antes de comprimir.
 *
 * Archivo sin `'use server'`: lo importan módulos normales y server actions.
 */

import { gunzipSync, gzipSync } from 'zlib';

import { sha256 } from './huella-plantilla';

/** Identifica el formato de `DocumentDataSnapshot.data`. */
export const FORMATO_DATOS = 'json-canonico-v1+gzip';

/** Los datos de una emisión, listos para hashear y guardar. */
export interface DatosDeEmision {
  /** JSON canónico. No se loguea: contiene datos personales del expediente. */
  json: string;
  /** sha256 del JSON. */
  sha256: string;
}

/** Un string `data:` (imagen incrustada) se guarda como su huella. */
function sinBytesIncrustados(valor: string): string {
  return valor.startsWith('data:') ? `sha256:${sha256(valor)}` : valor;
}

function normalizar(valor: unknown): unknown {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'string') return sinBytesIncrustados(valor);
  if (valor instanceof Date) {
    return isNaN(valor.getTime()) ? null : valor.toISOString();
  }
  if (Array.isArray(valor)) return valor.map(normalizar);
  if (typeof valor === 'object') {
    // Decimal de Prisma y similares: su forma serializada, no su estructura.
    const conToJson = valor as { toJSON?: () => unknown };
    if (
      typeof conToJson.toJSON === 'function' &&
      Object.getPrototypeOf(valor) !== Object.prototype
    ) {
      return normalizar(conToJson.toJSON());
    }
    const salida: Record<string, unknown> = {};
    for (const clave of Object.keys(valor).sort()) {
      const v = (valor as Record<string, unknown>)[clave];
      if (v === undefined || typeof v === 'function') continue;
      salida[clave] = normalizar(v);
    }
    return salida;
  }
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  if (typeof valor === 'boolean') return valor;
  return String(valor);
}

/**
 * JSON con las claves de cada objeto ordenadas, sin `undefined` ni funciones,
 * fechas en ISO y strings `data:` reemplazados por su huella.
 */
export function jsonCanonico(valor: unknown): string {
  return JSON.stringify(normalizar(valor));
}

/** Los datos de una emisión a partir de lo que recibe el render. */
export function datosDeEmision(params: {
  placeholders: Record<string, string>;
  contexto?: Record<string, unknown>;
}): DatosDeEmision {
  const json = jsonCanonico({
    formato: 1,
    placeholders: params.placeholders,
    contexto: params.contexto ?? {},
  });
  return { json, sha256: sha256(json) };
}

/** Los datos comprimidos, como van a `DocumentDataSnapshot`. */
export function comprimirDatos(datos: DatosDeEmision): {
  formato: string;
  /** Copia en un `ArrayBuffer` propio: es lo que acepta la columna `Bytes`. */
  bytes: Uint8Array<ArrayBuffer>;
  tamanoOriginal: number;
} {
  const original = Buffer.from(datos.json, 'utf-8');
  return {
    formato: FORMATO_DATOS,
    bytes: new Uint8Array(gzipSync(original)),
    tamanoOriginal: original.length,
  };
}

/**
 * Lee lo que guardó `comprimirDatos` y verifica la huella. Para reproducir o
 * auditar una emisión; ninguna ruta de generación lo usa.
 */
export function leerDatos(
  bytes: Uint8Array,
  formato: string,
  huellaEsperada: string,
): { placeholders: Record<string, string>; contexto: Record<string, unknown> } {
  if (formato !== FORMATO_DATOS) {
    throw new Error(`Formato de datos de emisión desconocido: ${formato}`);
  }
  const json = gunzipSync(bytes).toString('utf-8');
  if (sha256(json) !== huellaEsperada) {
    throw new Error('Los datos de la emisión no coinciden con su huella');
  }
  const { placeholders, contexto } = JSON.parse(json) as {
    placeholders: Record<string, string>;
    contexto: Record<string, unknown>;
  };
  return { placeholders, contexto };
}
