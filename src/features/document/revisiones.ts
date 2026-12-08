/**
 * Revisiones de los documentos generados de un caso, para mostrarlas.
 *
 * Regenerar no sobrescribe: deja la fila anterior enlazada a la nueva por
 * `supersededById` (`emision.ts`). La lista del caso muestra cada documento
 * una vez —su revisión vigente— y, debajo, las anteriores, de la más reciente
 * a la más vieja, con su enlace al archivo.
 *
 * Archivo sin `'use server'` ni dependencias de servidor: lo usa la UI.
 */

export interface FilaConRevision {
  id: string;
  supersededById?: string | null;
}

export interface DocumentoConRevisiones<T extends FilaConRevision> {
  vigente: T;
  /** De la más reciente a la más vieja. */
  anteriores: T[];
}

/**
 * Agrupa las filas por cadena de revisiones. Una fila es vigente si nada la
 * reemplazó, o si la que la reemplazó no está en la lista (no debería pasar,
 * pero así nunca se esconde un documento). Conserva el orden de entrada de las
 * vigentes.
 */
export function agruparRevisiones<T extends FilaConRevision>(
  filas: T[],
): DocumentoConRevisiones<T>[] {
  const porId = new Map(filas.map((f) => [f.id, f]));
  /** id de la revisión que reemplaza → la que reemplazó. */
  const anteriorDe = new Map<string, T>();
  for (const fila of filas) {
    if (fila.supersededById && porId.has(fila.supersededById)) {
      anteriorDe.set(fila.supersededById, fila);
    }
  }

  return filas
    .filter((f) => !f.supersededById || !porId.has(f.supersededById))
    .map((vigente) => {
      const anteriores: T[] = [];
      const vistos = new Set([vigente.id]);
      let actual = anteriorDe.get(vigente.id);
      while (actual && !vistos.has(actual.id)) {
        anteriores.push(actual);
        vistos.add(actual.id);
        actual = anteriorDe.get(actual.id);
      }
      return { vigente, anteriores };
    });
}
