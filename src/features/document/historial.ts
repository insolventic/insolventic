/**
 * Archivo de revisiones reemplazadas en `04-Historial/` del caso en Drive.
 *
 * Cuando una emisión reemplaza a otra (`registrarEmision` devuelve
 * `anteriorId`), el enlace en la base ya quedó hecho dentro de la transacción.
 * Lo que queda es ordenar Drive: el archivo de la revisión anterior sale de
 * `01-Generados/` —donde ahora está el nuevo, con el mismo nombre— y pasa a
 * `04-Historial/` con un sufijo de fecha. El archivo se **mueve**, no se
 * copia ni se borra: conserva su id, así que la URL guardada en la fila
 * anterior sigue abriéndolo.
 *
 * Es el mejor esfuerzo, después del commit y una vez por lote: el lote de
 * /documents lo programa con `after()`, para que los movimientos no gasten el
 * tiempo de la tanda (calibrada contra `maxDuration`). Si Drive falla, o la
 * función se corta antes de terminar, el documento nuevo ya está registrado y
 * la revisión anterior sigue accesible donde estaba. `section = 'HISTORIAL'`
 * se escribe solo si el movimiento salió, para que la fila diga dónde está el
 * archivo de verdad.
 *
 * Un caso con estructura v0 no tiene `04-Historial/`: no se mueve nada.
 *
 * Reemplaza a `archiveSupersededDocument` (storage-helpers.ts), que nunca se
 * invocó y buscaba la anterior por `templateId`, la FK al catálogo de Drive
 * que las filas generadas no llenan.
 *
 * Archivo sin `'use server'`: lo importan módulos normales y server actions.
 */

import prisma from '@/lib/prisma';
import { googleDriveService } from '@/lib/google-drive';
import { isRetryableDriveError } from '@/lib/drive-errors';
import { logger } from '@/lib/logger';
import { withRetry } from '@/lib/retry';

export const CARPETA_HISTORIAL = '04-Historial';

/** Por qué una revisión anterior no se movió (o que sí). */
export type ResultadoDeArchivo =
  | 'archivado'
  | 'layout-v0'
  | 'sin-archivo'
  | 'ya-archivado'
  | 'fallo-drive';

/**
 * Nombre del archivo en el historial: el original con la fecha en que se
 * reemplazó, para que varias revisiones del mismo documento convivan.
 */
export function nombreEnHistorial(fileName: string, fecha: Date): string {
  const sello = fecha.toISOString().replace(/[:.]/g, '-');
  const ext = /\.(pdf|html|docx|xlsx)$/i.exec(fileName)?.[0] ?? '';
  const base = ext ? fileName.slice(0, -ext.length) : fileName;
  return `${base}__reemplazado-${sello}${ext}`;
}

/**
 * Movimientos a Drive en paralelo por lote. Cada uno son dos llamadas
 * (`files.get` y `files.update`); de a pocos para no pelear con el límite de
 * peticiones de la cuenta de servicio, que comparten la subida y el resto.
 */
export const CONCURRENCIA_HISTORIAL = 3;

/**
 * Mueve a `04-Historial/` los archivos de las revisiones `anteriorIds` de un
 * caso. Devuelve qué pasó con cada una. Nunca lanza.
 *
 * Se llama una vez por lote, con todas las revisiones que el lote reemplazó,
 * y después de registrarlas: lee el caso y las filas una sola vez, resuelve
 * la carpeta una sola vez y mueve de a `CONCURRENCIA_HISTORIAL`. Un fallo en
 * un archivo no frena a los demás.
 */
export async function archivarRevisionesAnteriores(params: {
  tenantId: string;
  caseId: string;
  anteriorIds: string[];
}): Promise<Map<string, ResultadoDeArchivo>> {
  const { tenantId, caseId } = params;
  const anteriorIds = [...new Set(params.anteriorIds)];
  const resultados = new Map<string, ResultadoDeArchivo>();
  if (anteriorIds.length === 0) return resultados;

  const registrarFallo = (ids: string[], error: unknown) => {
    for (const id of ids) {
      resultados.set(id, 'fallo-drive');
      logger.warn('No se pudo mover la revisión anterior a 04-Historial', {
        action: 'archivar-revision-anterior',
        caseId,
        anteriorId: id,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  };

  let historialId: string;
  let anteriores: Array<{
    id: string;
    googleDriveId: string | null;
    fileName: string | null;
    section: string | null;
  }>;
  try {
    const caso = await prisma.case.findFirst({
      where: { id: caseId, tenantId },
      select: { driveFolderId: true, layoutVersion: true },
    });
    if (!caso?.driveFolderId || (caso.layoutVersion ?? 0) < 1) {
      for (const id of anteriorIds) resultados.set(id, 'layout-v0');
      return resultados;
    }

    anteriores = await prisma.document.findMany({
      where: { id: { in: anteriorIds }, tenantId, caseId },
      select: { id: true, googleDriveId: true, fileName: true, section: true },
    });
    for (const id of anteriorIds) resultados.set(id, 'sin-archivo');
    anteriores = anteriores.filter((a) => {
      if (!a.googleDriveId) return false;
      if (a.section === 'HISTORIAL') {
        resultados.set(a.id, 'ya-archivado');
        return false;
      }
      return true;
    });
    if (anteriores.length === 0) return resultados;

    const carpetaDelCaso = caso.driveFolderId;
    historialId = await withRetry(
      () =>
        googleDriveService.createFolderHierarchy(
          [CARPETA_HISTORIAL],
          carpetaDelCaso,
          { caseId, tenantId },
        ),
      { label: 'historial:carpeta', isRetryable: isRetryableDriveError },
    );
  } catch (error) {
    registrarFallo(anteriorIds, error);
    return resultados;
  }

  const mover = async (anterior: (typeof anteriores)[number]) => {
    try {
      const googleDriveId = anterior.googleDriveId!;
      await withRetry(
        () =>
          googleDriveService.moveFile(
            googleDriveId,
            historialId,
            nombreEnHistorial(anterior.fileName ?? 'documento', new Date()),
          ),
        { label: 'historial:mover', isRetryable: isRetryableDriveError },
      );
      await prisma.document.update({
        where: { id: anterior.id, tenantId },
        data: { section: 'HISTORIAL' },
      });
      resultados.set(anterior.id, 'archivado');
    } catch (error) {
      registrarFallo([anterior.id], error);
    }
  };

  for (let i = 0; i < anteriores.length; i += CONCURRENCIA_HISTORIAL) {
    await Promise.all(
      anteriores.slice(i, i + CONCURRENCIA_HISTORIAL).map(mover),
    );
  }
  return resultados;
}

/**
 * Programa `archivarRevisionesAnteriores` para después de responder, con
 * `after()` de Next: el lote de /documents ya gastó su tiempo en renderizar y
 * subir, y los movimientos no tienen por qué competir con él. Fuera de una
 * petición (scripts, tests), `after()` lanza: ahí se mueven en el momento.
 * Nunca lanza.
 */
export async function programarArchivoDeRevisiones(params: {
  tenantId: string;
  caseId: string;
  anteriorIds: string[];
}): Promise<void> {
  if (params.anteriorIds.length === 0) return;
  try {
    const { after } = await import('next/server');
    after(() => archivarRevisionesAnteriores(params));
  } catch {
    await archivarRevisionesAnteriores(params);
  }
}
