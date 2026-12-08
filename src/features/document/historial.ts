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
 * Es el mejor esfuerzo, después del commit: si Drive falla, el documento
 * nuevo ya está registrado y la revisión anterior sigue accesible donde
 * estaba. `section = 'HISTORIAL'` se escribe solo si el movimiento salió, para
 * que la fila diga dónde está el archivo de verdad.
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
 * Mueve a `04-Historial/` el archivo de la revisión `anteriorId`.
 *
 * `cacheHistorial` evita repetir la búsqueda de la carpeta cuando un lote
 * reemplaza varias revisiones del mismo caso. Nunca lanza.
 */
export async function archivarRevisionAnterior(params: {
  tenantId: string;
  caseId: string;
  anteriorId: string;
  cacheHistorial?: Map<string, string>;
}): Promise<ResultadoDeArchivo> {
  const { tenantId, caseId, anteriorId, cacheHistorial } = params;
  try {
    const caso = await prisma.case.findFirst({
      where: { id: caseId, tenantId },
      select: { driveFolderId: true, layoutVersion: true },
    });
    if (!caso?.driveFolderId || (caso.layoutVersion ?? 0) < 1) {
      return 'layout-v0';
    }

    const anterior = await prisma.document.findFirst({
      where: { id: anteriorId, tenantId, caseId },
      select: { googleDriveId: true, fileName: true, section: true },
    });
    if (!anterior?.googleDriveId) return 'sin-archivo';
    if (anterior.section === 'HISTORIAL') return 'ya-archivado';

    const carpetaDelCaso = caso.driveFolderId;
    let historialId = cacheHistorial?.get(carpetaDelCaso);
    if (!historialId) {
      historialId = await withRetry(
        () =>
          googleDriveService.createFolderHierarchy(
            [CARPETA_HISTORIAL],
            carpetaDelCaso,
            { caseId, tenantId },
          ),
        { label: 'historial:carpeta', isRetryable: isRetryableDriveError },
      );
      cacheHistorial?.set(carpetaDelCaso, historialId);
    }

    const destino = historialId;
    const googleDriveId = anterior.googleDriveId;
    await withRetry(
      () =>
        googleDriveService.moveFile(
          googleDriveId,
          destino,
          nombreEnHistorial(anterior.fileName ?? 'documento', new Date()),
        ),
      { label: 'historial:mover', isRetryable: isRetryableDriveError },
    );

    await prisma.document.update({
      where: { id: anteriorId, tenantId },
      data: { section: 'HISTORIAL' },
    });
    return 'archivado';
  } catch (error) {
    logger.warn('No se pudo mover la revisión anterior a 04-Historial', {
      action: 'archivar-revision-anterior',
      caseId,
      anteriorId,
      reason: error instanceof Error ? error.message : String(error),
    });
    return 'fallo-drive';
  }
}
