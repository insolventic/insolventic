'use server';

import { motivoContenidoInvalido } from '@/lib/contenido-archivo';
import { revalidatePath } from 'next/cache';

import { authenticateUser } from '@/features/auth/actions';
import prisma from '@/lib/prisma';
import { P } from '@/lib/permissions';
import { createAuditLog } from '@/features/audit-log/registro';
import { resolveCenterFolderName } from '@/lib/centro-conciliacion';
import { tenantSlugDelCaso } from './placeholders/tenant-slug';
import { logger } from '@/lib/logger';
import {
  aplicarImagenesPrivadas,
  ImagenPrivadaFaltanteError,
  resolverImagenesPrivadas,
  tiposRequeridos,
} from '@/lib/imagenes-privadas';
import { withRetry } from '@/lib/retry';
import { isRetryableDriveError } from '@/lib/drive-errors';
import { canGenerateDocument } from '../case/validation-rules';
import {
  assertCaseAccessOnRow,
  caseWhereOrNothing,
  CaseAccessError,
  isCaseAccessError,
  resolveCaseVisibility,
} from '../case/case-access';
import {
  claimGenerationRequest,
  markGenerationProcessing,
  completeGenerationRequest,
  failGenerationRequest,
  continueOrResumeGenerationRequest,
  recordBatchTandaProgress,
  finalizeBatchGenerationRequest,
} from './generation-request';
import { chunkIntoTandas, TANDA_TEMPLATE_COUNT } from './batch-tandas';
import {
  checkRateLimit,
  getRateLimitKey,
  RATE_LIMIT_CONFIGS,
} from '@/lib/rate-limit';
import type { DocumentTemplate } from './templates-config';

import {
  getTemplatesFromDatabaseOutputSchema,
  syncTemplatesWithGoogleDriveOutputSchema,
  batchGenerateDocumentsInputSchema,
  planBatchGenerationInputSchema,
  getDocumentsFromDriveOutputSchema,
  syncDocumentsWithGoogleDriveOutputSchema,
  uploadCaseDocumentInputSchema,
} from './schemas';
import { asCaseWithRelations, fetchCaseForGeneration } from './persistence';
import { templateVariants, jobKey } from './template-variants';
import { prepareTemplate, variantDisplayName } from './prepare-template';
import {
  procedenciaConSalida,
  registrarEmision,
  type ProcedenciaDeEmision,
} from './emision';
import { fechaDeReferenciaDeVigencia } from './template-versions';
import { programarArchivoDeRevisiones } from './historial';
import { mensajeDeDatosFaltantes } from './datos-faltantes';
import { isCaseType, isPlantillasDeOtroTipoError } from './tipo-de-caso';
import { resolveCaseFolder } from './case-folder';
import type { ArbolDeCarpeta } from '@/lib/google-drive';

export async function getTemplatesFromDatabase() {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.VER_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para ver documentos',
      };
    }

    const templates = await prisma.documentTemplate.findMany({
      where: {
        tenantId,
      },
      orderBy: [{ isFolder: 'desc' }, { fileName: 'asc' }],
    });

    const data = getTemplatesFromDatabaseOutputSchema.parse(
      templates.map((template) => ({
        id: template.id,
        googleDriveId: template.googleDriveId,
        fileName: template.fileName,
        mimeType: template.mimeType,
        placeholders: template.placeholders as Array<{
          key: string;
          label: string;
        }>,
        createdAt: template.createdAt,
        updatedAt: template.updatedAt,
        folderPath: template.folderPath,
        isFolder: template.isFolder,
        parentFolderId: template.parentFolderId || undefined,
      })),
    );

    return { success: true, data };
  } catch (error) {
    console.error('Error getting templates from database:', error);
    return {
      success: false,
      error: 'Error al obtener plantillas de la base de datos',
    };
  }
}

export async function syncTemplatesWithGoogleDrive() {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.VER_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para sincronizar plantillas',
      };
    }

    console.log('Starting Google Drive sync process...');
    const { googleDriveService } = await import('@/lib/google-drive');

    // Primero, buscar la carpeta "archivos" y luego "plantillas" dentro de ella
    const rootFolderId = process.env.GOOGLE_DRIVE_FOLDER_ID!;
    console.log('Searching for archivos folder in root folder:', rootFolderId);

    const rootContents =
      await googleDriveService.listFoldersAndFiles(rootFolderId);
    console.log('Root folder contents:', {
      folders: rootContents.folders.map((f) => ({ id: f.id, name: f.name })),
      files: rootContents.files.map((f) => ({ id: f.id, name: f.name })),
    });

    // Buscar carpeta "archivos"
    const archivosFolder = rootContents.folders.find(
      (folder) => folder.name?.toLowerCase() === 'archivos',
    );

    let plantillasFolder;

    if (archivosFolder && archivosFolder.id) {
      console.log(
        'Found archivos folder, searching for plantillas inside it...',
      );
      const archivosContents = await googleDriveService.listFoldersAndFiles(
        archivosFolder.id,
      );
      plantillasFolder = archivosContents.folders.find(
        (folder) => folder.name?.toLowerCase() === 'plantillas',
      );
    } else {
      console.log(
        'No archivos folder found, searching for plantillas in root...',
      );
      plantillasFolder = rootContents.folders.find(
        (folder) => folder.name?.toLowerCase() === 'plantillas',
      );
    }

    if (!plantillasFolder || !plantillasFolder.id) {
      console.error('No se encontró la carpeta "plantillas" en Google Drive');
      console.log(
        'Available folders in root:',
        rootContents.folders.map((f) => f.name),
      );
      if (archivosFolder && archivosFolder.id) {
        const archivosContents = await googleDriveService.listFoldersAndFiles(
          archivosFolder.id,
        );
        console.log(
          'Available folders in archivos:',
          archivosContents.folders.map((f) => f.name),
        );
      }
      return {
        synced: 0,
        created: 0,
        updated: 0,
        folders: 0,
      };
    }

    console.log('Found plantillas folder with ID:', plantillasFolder.id);
    console.log('Fetching folders and files from plantillas folder...');

    // Ahora buscar recursivamente dentro de la carpeta plantillas
    const driveData =
      await googleDriveService.listAllFoldersAndFilesRecursively(
        plantillasFolder.id!,
      );

    let created = 0;
    let updated = 0;
    let folders = 0;

    for (const folder of driveData.folders) {
      const existingTemplate = await prisma.documentTemplate.findFirst({
        where: {
          googleDriveId: folder.id,
          tenantId,
        },
      });

      if (existingTemplate) {
        await prisma.documentTemplate.update({
          where: { id: existingTemplate.id },
          data: {
            fileName: folder.name,
            folderPath: folder.path,
            parentFolderId: folder.parentId,
            isFolder: true,
            updatedAt: folder.modifiedTime
              ? new Date(folder.modifiedTime)
              : new Date(),
          },
        });
        updated++;
      } else {
        console.log(
          `Creating new folder template: ${folder.name} (${folder.id})`,
        );
        console.log('Folder details:', {
          name: folder.name,
          path: folder.path,
          parentId: folder.parentId,
        });
        await prisma.documentTemplate.create({
          data: {
            googleDriveId: folder.id,
            fileName: folder.name,
            mimeType: 'application/vnd.google-apps.folder',
            placeholders: [],
            folderPath: folder.path,
            parentFolderId: folder.parentId,
            isFolder: true,
            tenantId,
            createdAt: folder.createdTime
              ? new Date(folder.createdTime)
              : new Date(),
            updatedAt: folder.modifiedTime
              ? new Date(folder.modifiedTime)
              : new Date(),
          },
        });
        created++;
      }
      folders++;
    }

    const templateFiles = driveData.files.filter(
      (file) =>
        file.mimeType?.includes('word') ||
        file.mimeType?.includes('spreadsheet') ||
        file.mimeType?.includes('document') ||
        file.mimeType?.includes('officedocument') ||
        file.mimeType?.includes('ms-excel') ||
        file.name?.endsWith('.docx') ||
        file.name?.endsWith('.xlsx') ||
        file.name?.endsWith('.xls'),
    );

    console.log('Filtered template files:', templateFiles.length);
    console.log(
      'Sample files:',
      templateFiles.slice(0, 3).map((f) => ({
        name: f.name,
        mimeType: f.mimeType,
        path: f.path,
      })),
    );

    for (const file of templateFiles) {
      const existingTemplate = await prisma.documentTemplate.findFirst({
        where: {
          googleDriveId: file.id,
          tenantId,
        },
      });

      if (existingTemplate) {
        await prisma.documentTemplate.update({
          where: { id: existingTemplate.id },
          data: {
            fileName: file.name,
            mimeType: file.mimeType || 'application/octet-stream',
            folderPath: file.path,
            parentFolderId: file.parentId,
            isFolder: false,
            updatedAt: file.modifiedTime
              ? new Date(file.modifiedTime)
              : new Date(),
          },
        });
        updated++;
      } else {
        console.log(`Updating existing template: ${file.name} (${file.id})`);
        console.log('File details:', {
          name: file.name,
          mimeType: file.mimeType,
          path: file.path,
          parentId: file.parentId,
        });
        await prisma.documentTemplate.create({
          data: {
            googleDriveId: file.id,
            fileName: file.name,
            mimeType: file.mimeType || 'application/octet-stream',
            placeholders: [],
            folderPath: file.path,
            parentFolderId: file.parentId,
            isFolder: false,
            tenantId,
            createdAt: file.createdTime
              ? new Date(file.createdTime)
              : new Date(),
            updatedAt: file.modifiedTime
              ? new Date(file.modifiedTime)
              : new Date(),
          },
        });
        created++;
      }
    }

    console.log(
      `Sync completed: ${created} created, ${updated} updated, ${folders} folders`,
    );
    console.log(`Total files processed: ${templateFiles.length}`);
    console.log(`Total folders processed: ${driveData.folders.length}`);

    // Verificar que se guardaron en la base de datos
    const totalTemplates = await prisma.documentTemplate.count();
    const totalNonFolderTemplates = await prisma.documentTemplate.count({
      where: { isFolder: false },
    });
    const totalFolderTemplates = await prisma.documentTemplate.count({
      where: { isFolder: true },
    });

    console.log(`Total templates in database: ${totalTemplates}`);
    console.log(`  - Files: ${totalNonFolderTemplates}`);
    console.log(`  - Folders: ${totalFolderTemplates}`);

    // Verificar algunos ejemplos
    const sampleTemplates = await prisma.documentTemplate.findMany({
      where: { isFolder: false },
      take: 3,
    });
    if (sampleTemplates.length > 0) {
      console.log(
        'Sample templates in DB:',
        sampleTemplates.map((t) => ({
          fileName: t.fileName,
          folderPath: t.folderPath,
          googleDriveId: t.googleDriveId,
        })),
      );
    }

    const syncResult = syncTemplatesWithGoogleDriveOutputSchema.parse({
      synced: templateFiles.length + folders,
      created,
      updated,
      folders,
    });

    revalidatePath('/documents');
    return { success: true, data: syncResult };
  } catch (error) {
    console.error('Error syncing templates with Google Drive:', error);
    return {
      success: false,
      error: 'Error al sincronizar plantillas con Google Drive',
    };
  }
}

export async function getDocumentsFromDrive() {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.VER_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para ver documentos',
      };
    }

    // Los casos que el usuario puede ver, con el mismo control que el resto
    // de la app (`case-access`): todos los del centro, los propios o los suyos
    // como deudor. Sin alcance, ninguno. Antes este filtro se armaba a mano
    // aquí, y la pertenencia de un archivo a un caso se adivinaba con un
    // patrón de número (`INS-2026-001`) que los números actuales
    // (`INSOL-000007`) no cumplen: la pestaña no mostraba sus archivos.
    const visibilidad = await resolveCaseVisibility(user, tenantId);
    const visibles = await prisma.case.findMany({
      where: { tenantId, ...caseWhereOrNothing(visibilidad) },
      select: { caseNumber: true },
    });
    const numerosVisibles = new Set(visibles.map((c) => c.caseNumber));

    const documents =
      numerosVisibles.size === 0
        ? []
        : await prisma.documentFromDrive.findMany({
            where: { tenantId },
            orderBy: [{ isFolder: 'desc' }, { fileName: 'asc' }],
          });

    const data = getDocumentsFromDriveOutputSchema.parse(
      documents
        .filter((doc) =>
          numerosDeCasoDeLaFila(doc).some((n) => numerosVisibles.has(n)),
        )
        .map((doc) => ({
          id: doc.id,
          googleDriveId: doc.googleDriveId,
          fileName: doc.fileName,
          mimeType: doc.mimeType,
          createdAt: doc.createdAt,
          updatedAt: doc.updatedAt,
          folderPath: doc.folderPath,
          isFolder: doc.isFolder,
          parentFolderId: doc.parentFolderId || undefined,
          size: doc.size || undefined,
        })),
    );
    return { success: true, data };
  } catch (error) {
    logger.error('Error getting documents from Drive', error, {
      action: 'getDocumentsFromDrive',
    });
    return {
      success: false,
      error: 'Error al obtener documentos de Google Drive',
    };
  }
}

/**
 * Los números de caso a los que puede pertenecer una fila del índice, según su
 * ruta. Los formatos que escriben la sincronización y
 * `registrarCarpetaV0EnIndice`:
 *  - lo de adentro de una carpeta de caso: `[centro, número, ...]`;
 *  - la carpeta del caso: `fileName` = número, con ruta `[centro]` (o
 *    `[centro, número]` en las filas que escribía la sincronización vieja);
 *  - filas antiguas sin el centro adelante: `[número, ...]`.
 * Si alguno es un caso visible lo decide el llamador, con los números exactos.
 */
function numerosDeCasoDeLaFila(doc: {
  folderPath: string[];
  fileName: string;
  isFolder: boolean;
}): string[] {
  const candidatos = [doc.folderPath[1], doc.folderPath[0]];
  if (doc.isFolder && doc.folderPath.length <= 1) candidatos.push(doc.fileName);
  return candidatos.filter((c): c is string => Boolean(c));
}

/**
 * Sincronización del árbol de Drive con la tabla `DocumentFromDrive`.
 *
 * Antes era un N+1 doble: por **cada** carpeta y por **cada** archivo del
 * árbol, un `findUnique` y después un `update` o un `create`, en serie. Para un
 * centro con 5.000 casos y ~10 documentos cada uno son ~50.000 ítems y del
 * orden de 100.000 round trips a la base, dentro de una server action con
 * techo de 60 s (hallazgo P-2 de `docs/AUDITORIA_BLOQUE3_2026-10-27.md`).
 *
 * Ahora son tres pasos, y ninguno crece con el número de ítems en round trips:
 *
 *   1. **Una lectura** de lo que ya está en la base, por lotes de ids.
 *   2. `createMany` de lo que falta, por lotes.
 *   3. `update` solo de las filas que **cambiaron**, agrupadas en
 *      `$transaction` (Prisma manda el arreglo en un solo viaje).
 *
 * El paso 3 es el que más rinde en la práctica: una sincronización que se
 * corre dos veces seguidas no escribe nada la segunda vez, cuando antes
 * reescribía las 50.000 filas.
 */

/** Ids por consulta al leer lo que ya existe. */
const SYNC_LECTURA_LOTE = 500;
/** Filas por lote de escritura. */
const SYNC_ESCRITURA_LOTE = 200;

/**
 * Tiempo que la sincronización dedica a leer Drive antes de escribir lo que
 * ya leyó. La página tiene `maxDuration = 60`: deja margen para escribir y
 * responder. Lo que no se alcanzó a leer queda para la próxima corrida.
 */
const SYNC_TOPE_MS = 45_000;

/** Los campos de `DocumentFromDrive` que la sincronización escribe. */
interface FilaDeDrive {
  googleDriveId: string;
  fileName: string;
  mimeType: string;
  folderPath: string[];
  parentFolderId: string | null;
  isFolder: boolean;
  size: string | null;
  createdAt: Date;
  updatedAt: Date;
  /**
   * Solo se crea; si ya está, no se reescribe. Es la fila de la carpeta de un
   * caso, de la que el listado no trae fechas: con la hora actual se
   * reescribiría en cada corrida sin que nada cambiara.
   */
  soloCrear?: boolean;
}

/** Lo que hace falta de una fila ya guardada para decidir si cambió. */
interface FilaGuardada {
  id: string;
  fileName: string;
  mimeType: string;
  folderPath: string[];
  parentFolderId: string | null;
  isFolder: boolean;
  size: string | null;
  updatedAt: Date;
}

/**
 * Las filas del índice para las carpetas de caso que el recorrido del centro no
 * cubrió: una por cada caso del centro con `driveFolderId` que no esté ya en
 * `yaIndexadas`.
 *
 * Mismo formato que las v0, para que la pestaña las agrupe igual: la carpeta
 * del caso va con el nombre del caso y la ruta `[centro]`; lo de adentro, con
 * `[centro, número de caso, ...subcarpetas]`. Si dos casos del centro guardan
 * la misma carpeta, se indexa una vez.
 *
 * Las carpetas se leen todas juntas, por niveles (`listar`). Primero las de
 * los casos que todavía no tienen fila en el índice: si el tope de tiempo
 * corta la lectura, la próxima corrida empieza por lo que falta. Solo se
 * devuelven las filas de las carpetas que se leyeron completas; las otras
 * cuentan en `pendientes`. Entre las que ya tienen fila, van primero las que
 * hace más que no se leen completas (`syncedAt`), así ninguna queda sin leerse
 * aunque no quepan todas en una corrida.
 */
async function filasDeCarpetasDeCaso(params: {
  tenantId: string;
  centerFolderName: string;
  yaIndexadas: Set<string>;
  listar: (raices: string[]) => Promise<{
    arboles: Map<string, ArbolDeCarpeta>;
    incompletas: Set<string>;
  }>;
}): Promise<{ filas: FilaDeDrive[]; pendientes: number; leidas: string[] }> {
  const { tenantId, centerFolderName, yaIndexadas, listar } = params;
  const casos = await prisma.case.findMany({
    where: { tenantId, driveFolderId: { not: null } },
    select: { caseNumber: true, driveFolderId: true },
    orderBy: { caseNumber: 'asc' },
  });

  // Una carpeta por caso, sin las que ya cubrió el árbol del centro.
  const porCarpeta = new Map<string, string>();
  for (const { caseNumber, driveFolderId } of casos) {
    if (!driveFolderId || yaIndexadas.has(driveFolderId)) continue;
    if (!porCarpeta.has(driveFolderId))
      porCarpeta.set(driveFolderId, caseNumber);
  }
  const carpetas = [...porCarpeta.keys()];

  // Cuándo se leyó completa cada carpeta que ya está en el índice. Sin
  // esto, una vez indexados todos los casos se leerían siempre en el mismo
  // orden, y los que no caben en el tope no se volverían a leer nunca.
  const leidaEl = new Map<string, number>();
  for (const lote of enLotes(carpetas, SYNC_LECTURA_LOTE)) {
    const filas = await prisma.documentFromDrive.findMany({
      where: { tenantId, googleDriveId: { in: lote } },
      select: { googleDriveId: true, syncedAt: true },
    });
    for (const fila of filas) {
      // NULL (fila de antes de `syncedAt`) cuenta como la más antigua.
      leidaEl.set(fila.googleDriveId, fila.syncedAt?.getTime() ?? 0);
    }
  }
  const ordenadas = [
    ...carpetas.filter((id) => !leidaEl.has(id)),
    ...carpetas
      .filter((id) => leidaEl.has(id))
      .sort((a, b) => leidaEl.get(a)! - leidaEl.get(b)!),
  ];

  const { arboles, incompletas } = await listar(ordenadas);

  const filas: FilaDeDrive[] = [];
  const leidas: string[] = [];
  let pendientes = 0;
  for (const driveFolderId of ordenadas) {
    if (incompletas.has(driveFolderId)) {
      pendientes++;
      continue;
    }
    const caseNumber = porCarpeta.get(driveFolderId)!;
    const arbol = arboles.get(driveFolderId) ?? { folders: [], files: [] };
    yaIndexadas.add(driveFolderId);
    leidas.push(driveFolderId);

    const ahora = new Date();
    filas.push({
      googleDriveId: driveFolderId,
      fileName: caseNumber,
      mimeType: 'application/vnd.google-apps.folder',
      folderPath: [centerFolderName],
      parentFolderId: null,
      isFolder: true,
      size: null,
      createdAt: ahora,
      updatedAt: ahora,
      soloCrear: true,
    });

    for (const carpeta of arbol.folders) {
      if (yaIndexadas.has(carpeta.id)) continue;
      yaIndexadas.add(carpeta.id);
      filas.push({
        googleDriveId: carpeta.id,
        fileName: carpeta.name,
        mimeType: 'application/vnd.google-apps.folder',
        folderPath: [centerFolderName, caseNumber, ...carpeta.path],
        parentFolderId: carpeta.parentId ?? null,
        isFolder: true,
        size: null,
        createdAt: fechaDeDrive(carpeta.createdTime),
        updatedAt: fechaDeDrive(carpeta.modifiedTime),
      });
    }
    for (const archivo of arbol.files) {
      if (!archivo.mimeType || archivo.mimeType.includes('folder')) continue;
      if (yaIndexadas.has(archivo.id)) continue;
      yaIndexadas.add(archivo.id);
      filas.push({
        googleDriveId: archivo.id,
        fileName: archivo.name,
        mimeType: archivo.mimeType,
        folderPath: [centerFolderName, caseNumber, ...archivo.path],
        parentFolderId: archivo.parentId ?? null,
        isFolder: false,
        size: archivo.size ?? null,
        createdAt: fechaDeDrive(archivo.createdTime),
        updatedAt: fechaDeDrive(archivo.modifiedTime),
      });
    }
  }
  return { filas, pendientes, leidas };
}

function enLotes<T>(items: T[], tamanio: number): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < items.length; i += tamanio) {
    lotes.push(items.slice(i, i + tamanio));
  }
  return lotes;
}

/**
 * `true` si la fila guardada ya dice exactamente lo que trae Drive.
 *
 * Es lo que permite no escribir nada cuando nada cambió. `updatedAt` entra en
 * la comparación porque la sincronización lo escribe con el `modifiedTime` de
 * Drive, no con la hora actual.
 */
function filaSinCambios(guardada: FilaGuardada, deseada: FilaDeDrive): boolean {
  return (
    guardada.fileName === deseada.fileName &&
    guardada.mimeType === deseada.mimeType &&
    (guardada.parentFolderId ?? null) === deseada.parentFolderId &&
    guardada.isFolder === deseada.isFolder &&
    (guardada.size ?? null) === deseada.size &&
    guardada.updatedAt.getTime() === deseada.updatedAt.getTime() &&
    guardada.folderPath.length === deseada.folderPath.length &&
    guardada.folderPath.every((parte, i) => parte === deseada.folderPath[i])
  );
}

/** Una fecha de Drive, o ahora si Drive no la trae (igual que antes). */
function fechaDeDrive(valor: string | null | undefined): Date {
  return valor ? new Date(valor) : new Date();
}

/**
 * ¿Hay que conservar la ruta que ya está guardada, en vez de reescribirla?
 *
 * Sí cuando la ruta guardada ya identifica el caso: con el prefijo del centro
 * (`[centro, 'INS-2026-001', ...]`) o sin él (`['INS-2026-001', ...]`). Una
 * ruta vacía o que no nombra ningún caso se reescribe con la de Drive.
 *
 * Es la misma condición que tenía el `update` de archivos, extraída para que
 * se pueda leer y probar aparte.
 */
function conservarRutaGuardada(folderPath: string[]): boolean {
  const patronNumeroDeCaso = /(CON|INS|ACU)-\d{4}-\d{3}/;
  const conPrefijoDeCentro =
    folderPath.length > 1 && patronNumeroDeCaso.test(folderPath[1]);
  const rutaVieja =
    folderPath.length > 0 && patronNumeroDeCaso.test(folderPath[0]);
  return conPrefijoDeCentro || rutaVieja;
}

export async function syncDocumentsWithGoogleDrive() {
  try {
    const { user, tenantId, tenantSlug } = await authenticateUser();

    if (!user.permissions.includes(P.VER_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para sincronizar documentos',
      };
    }

    logger.info('Sincronizacion de documentos de Drive: arranca', {
      action: 'syncDocumentsWithGoogleDrive',
      tenantId,
    });
    const { googleDriveService } = await import('@/lib/google-drive');

    // Resolve the center folder for this tenant. No hay caso cargado acá
    // (sincroniza TODO el Drive del tenant) — el slug sale de la sesión.
    const centerFolderName = resolveCenterFolderName(tenantSlug);

    // Find or create the documentos-generados root folder
    let docGenFolderId: string;
    try {
      docGenFolderId = await findOrCreateDocumentosGeneradosFolder();
    } catch (error) {
      // Devolvia `{ synced: 0, ... }` sin `success`, asi que el llamador
      // —que desestructura `{ success, data }`— lo trataba como error por
      // casualidad, sin mensaje. Ahora lo dice.
      logger.error(
        'No se pudo resolver la carpeta documentos-generados en Drive',
        error,
        { action: 'syncDocumentsWithGoogleDrive', tenantId },
      );
      return {
        success: false,
        error: 'No se pudo acceder a la carpeta de documentos en Google Drive',
      };
    }

    // Find or create the center subfolder: documentos-generados/{centerFolderName}/
    const centerFolderId = await googleDriveService.createFolderHierarchy(
      [centerFolderName],
      docGenFolderId,
      { tenantId },
    );

    // Todo lo que sigue lee Drive con un tope: al pasarlo, se escribe lo que
    // se leyó completo y el resto queda para la próxima corrida.
    const hasta = Date.now() + SYNC_TOPE_MS;
    let pendientes = 0;

    const centro = await googleDriveService.listarArbolesPorNiveles(
      [centerFolderId],
      { hasta },
    );
    const centroCompleto = !centro.incompletas.has(centerFolderId);
    if (!centroCompleto) pendientes++;
    const driveData: ArbolDeCarpeta = centroCompleto
      ? (centro.arboles.get(centerFolderId) ?? { folders: [], files: [] })
      : { folders: [], files: [] };
    logger.debug('Sincronizacion de documentos: arbol de Drive leido', {
      action: 'syncDocumentsWithGoogleDrive',
      centerFolderName,
      completo: centroCompleto,
      carpetas: driveData.folders.length,
      archivos: driveData.files.length,
    });

    const documentFiles = driveData.files.filter(
      (file) => file.mimeType && !file.mimeType.includes('folder'),
    );

    // Todas las rutas se guardan con el nombre de la carpeta del centro
    // adelante, igual que antes.
    const carpetas: FilaDeDrive[] = driveData.folders.map((folder) => ({
      googleDriveId: folder.id,
      fileName: folder.name,
      mimeType: 'application/vnd.google-apps.folder',
      folderPath: [centerFolderName, ...folder.path],
      parentFolderId: folder.parentId ?? null,
      isFolder: true,
      size: null,
      createdAt: fechaDeDrive(folder.createdTime),
      updatedAt: fechaDeDrive(folder.modifiedTime),
    }));

    const archivos: FilaDeDrive[] = documentFiles.map((file) => ({
      googleDriveId: file.id,
      fileName: file.name,
      mimeType: file.mimeType || 'application/octet-stream',
      folderPath: [centerFolderName, ...file.path],
      parentFolderId: file.parentId ?? null,
      isFolder: false,
      size: file.size ?? null,
      createdAt: fechaDeDrive(file.createdTime),
      updatedAt: fechaDeDrive(file.modifiedTime),
    }));

    // La carpeta de cada caso sale de su `driveFolderId`. Las v0 cuelgan del
    // árbol del centro y ya están arriba; las v1 (`Insolventic/...`) no. Si el
    // árbol del centro quedó a medias, las v0 se leen también por caso.
    const yaIndexadas = new Set([
      centerFolderId,
      ...carpetas.map((c) => c.googleDriveId),
    ]);
    const deCasos = await filasDeCarpetasDeCaso({
      tenantId,
      centerFolderName,
      yaIndexadas,
      listar: (raices) =>
        googleDriveService.listarArbolesPorNiveles(raices, { hasta }),
    });
    pendientes += deCasos.pendientes;
    if (pendientes > 0) {
      logger.warn('Sincronizacion de documentos: quedaron carpetas por leer', {
        action: 'syncDocumentsWithGoogleDrive',
        tenantId,
        pendientes,
      });
    }

    const deseadas = [...carpetas, ...archivos, ...deCasos.filas];

    // PASO 1 — una lectura por lote de ids, en vez de un `findUnique` por
    // ítem. Solo las columnas que hacen falta para decidir si algo cambió.
    const guardadas = new Map<string, FilaGuardada>();
    for (const lote of enLotes(
      deseadas.map((fila) => fila.googleDriveId),
      SYNC_LECTURA_LOTE,
    )) {
      const filas = await prisma.documentFromDrive.findMany({
        where: { tenantId, googleDriveId: { in: lote } },
        select: {
          id: true,
          googleDriveId: true,
          fileName: true,
          mimeType: true,
          folderPath: true,
          parentFolderId: true,
          isFolder: true,
          size: true,
          updatedAt: true,
        },
      });
      for (const fila of filas) {
        guardadas.set(fila.googleDriveId, fila);
      }
    }

    const aCrear: FilaDeDrive[] = [];
    const aActualizar: { id: string; data: Omit<FilaDeDrive, 'createdAt'> }[] =
      [];
    let sinCambios = 0;

    for (const deseada of deseadas) {
      const guardada = guardadas.get(deseada.googleDriveId);

      if (!guardada) {
        aCrear.push(deseada);
        continue;
      }
      if (deseada.soloCrear) {
        sinCambios++;
        continue;
      }

      // La ruta de un archivo ya guardado no siempre se reescribe: si la que
      // está en la base ya tiene el número de caso (con o sin el prefijo del
      // centro), se respeta. Esta regla venía de una migración de rutas y se
      // conserva tal cual; para las carpetas nunca aplicó.
      const folderPath = deseada.isFolder
        ? deseada.folderPath
        : conservarRutaGuardada(guardada.folderPath)
          ? guardada.folderPath
          : deseada.folderPath;

      const conRuta: FilaDeDrive = { ...deseada, folderPath };

      if (filaSinCambios(guardada, conRuta)) {
        sinCambios++;
        continue;
      }

      aActualizar.push({
        id: guardada.id,
        data: {
          googleDriveId: conRuta.googleDriveId,
          fileName: conRuta.fileName,
          mimeType: conRuta.mimeType,
          folderPath: conRuta.folderPath,
          parentFolderId: conRuta.parentFolderId,
          isFolder: conRuta.isFolder,
          size: conRuta.size,
          updatedAt: conRuta.updatedAt,
        },
      });
    }

    // PASO 2 — `createMany` por lotes. `skipDuplicates` cubre la carrera de
    // dos sincronizaciones simultáneas: la segunda no revienta por la unique
    // de (googleDriveId, tenantId).
    for (const lote of enLotes(aCrear, SYNC_ESCRITURA_LOTE)) {
      await prisma.documentFromDrive.createMany({
        data: lote.map((fila) => {
          const paraGuardar = { ...fila, tenantId };
          delete paraGuardar.soloCrear;
          return paraGuardar;
        }),
        skipDuplicates: true,
      });
    }

    // PASO 3 — updates agrupados. Cada `update` lleva datos distintos, así
    // que `updateMany` no sirve; `$transaction` con un arreglo manda el lote
    // en un solo viaje.
    for (const lote of enLotes(aActualizar, SYNC_ESCRITURA_LOTE)) {
      await prisma.$transaction(
        lote.map(({ id, data }) =>
          prisma.documentFromDrive.update({ where: { id }, data }),
        ),
      );
    }

    // PASO 4 — cuándo se leyó completa cada carpeta de caso. Solo las que se
    // leyeron enteras en esta corrida: la próxima empieza por las demás. Va
    // después de escribir sus filas, para no marcar como leída una carpeta
    // cuyas filas no llegaron a guardarse.
    const leidaAhora = new Date();
    for (const lote of enLotes(deCasos.leidas, SYNC_ESCRITURA_LOTE)) {
      await prisma.documentFromDrive.updateMany({
        where: { tenantId, googleDriveId: { in: lote } },
        data: { syncedAt: leidaAhora },
      });
    }

    const created = aCrear.length;
    const updated = aActualizar.length;
    const folders = deseadas.filter((f) => f.isFolder).length;

    const syncResult = syncDocumentsWithGoogleDriveOutputSchema.parse({
      synced: deseadas.length,
      created,
      updated,
      unchanged: sinCambios,
      folders,
      pendientes,
    });

    logger.info('Sincronizacion de documentos de Drive: completada', {
      action: 'syncDocumentsWithGoogleDrive',
      tenantId,
      ...syncResult,
    });
    revalidatePath('/documents');
    return { success: true, data: syncResult };
  } catch (error) {
    logger.error('Fallo la sincronizacion de documentos con Drive', error, {
      action: 'syncDocumentsWithGoogleDrive',
    });
    return {
      success: false,
      error: 'Error al sincronizar documentos con Google Drive',
    };
  }
}

/**
 * Reúne los campos obligatorios que faltan para una plantilla (C-3).
 *
 * Dos fuentes, deliberadamente distintas:
 *  1. `unresolved` — placeholders que la plantilla referencia y el mapper no
 *     produce en absoluto. Es un desajuste plantilla↔mapper: hueco garantizado.
 *  2. `DOCUMENT_REQUIRED_FIELDS` (vía `canGenerateDocument`) — campos que el
 *     mapper sí conoce pero que vienen vacíos o con relleno manual (`____`,
 *     `N/A`) y que ese tipo de documento no admite en blanco.
 *
 * Un placeholder conocido y vacío que NO esté en la lista de obligatorios se
 * considera opcional y no bloquea: así se respeta el render de las plantillas
 * que dejan campos en blanco a propósito.
 */
function collectMissingData(
  template: DocumentTemplate,
  unresolved: string[],
  placeholders: Record<string, string>,
  htmlContent: string,
): string[] {
  const missing = new Set(unresolved);

  const { missingFields } = canGenerateDocument(template.id, placeholders);
  missingFields.forEach((f) => missing.add(f));

  // Solo se exigen los obligatorios que la plantilla realmente usa.
  const usedInTemplate = new Set(
    [...htmlContent.matchAll(/\{\{([A-Za-z0-9_]+)\}\}/g)].map((m) => m[1]),
  );

  return [...missing].filter(
    (field) => usedInTemplate.has(field) || unresolved.includes(field),
  );
}

/**
 * GD-A1 (issue #3) — el plan de tandas para un lote.
 *
 * Solo resuelve qué plantillas corresponden a la selección (ids explícitos,
 * paquete, o todas) y las parte en tandas de `TANDA_TEMPLATE_COUNT` — no
 * genera nada. El cliente (`/documents`) la llama una vez antes de arrancar,
 * y después invoca `batchGenerateDocuments` una vez por tanda, en orden,
 * encadenando el `requestId` que devuelve la primera.
 *
 * Lee el caso, acotado por `tenantId` y con la visibilidad por rol de
 * `assertCaseAccessOnRow`, igual que `batchGenerateDocuments`: el plan depende
 * de su tipo. Antes recibía el `caseId` sin leerlo, así que el plan era el
 * mismo para cualquier id (no exponía datos de ningún caso, pero tampoco
 * rechazaba uno ajeno o inexistente).
 */
export async function planBatchGeneration(input: {
  caseId: string;
  templateIds?: string[];
  packageNumber?: 1 | 2 | 3 | 4 | 5;
}): Promise<{
  success: boolean;
  message: string;
  data: { tandas: string[][] } | null;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.GENERAR_DOCUMENTOS)) {
      return {
        success: false,
        message: 'No tienes permisos para generar documentos',
        data: null,
      };
    }

    const { caseId, templateIds, packageNumber } =
      planBatchGenerationInputSchema.parse(input);

    const caseRow = await prisma.case.findUnique({
      where: { id: caseId, tenantId },
      select: { id: true, operatorId: true, debtorId: true, type: true },
    });
    if (!caseRow) {
      throw new CaseAccessError('not-found');
    }
    await assertCaseAccessOnRow({ caseRow, user, tenantId });
    if (!isCaseType(caseRow.type)) {
      throw new Error(`Tipo de caso desconocido: ${caseRow.type}`);
    }

    const { resolveTemplatesToProcess } = await import('./templates-config');
    const templatesToProcess = resolveTemplatesToProcess({
      caseType: caseRow.type,
      templateIds,
      packageNumber,
    });

    const tandas = chunkIntoTandas(
      templatesToProcess.map((t) => t.id),
      TANDA_TEMPLATE_COUNT,
    );

    return { success: true, message: 'Plan generado', data: { tandas } };
  } catch (error) {
    if (isCaseAccessError(error)) {
      logger.info('Plan de generación denegado', {
        action: 'plan-batch-generation',
        reason: error.reason,
      });
    } else if (isPlantillasDeOtroTipoError(error)) {
      logger.warn('Plan con plantillas de otro tipo de caso', {
        action: 'plan-batch-generation',
        caseType: error.caseType,
        templateIds: error.templateIds,
      });
    } else {
      logger.error('Error planificando la generación por lotes', error, {
        action: 'plan-batch-generation',
      });
    }
    return {
      success: false,
      message:
        error instanceof Error ? error.message : 'Error planificando el lote',
      data: null,
    };
  }
}

export async function batchGenerateDocuments(input: {
  caseId: string;
  templateIds?: string[];
  packageNumber?: 1 | 2 | 3 | 4 | 5;
  outputFormat?: 'pdf' | 'docx' | 'both';
  requestId?: string;
  isFinalTanda?: boolean;
}) {
  // Fuera del try: el catch necesita poder liberar el lock (C-4).
  let generationRequestId: string | null = null;

  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.GENERAR_DOCUMENTOS)) {
      return {
        success: false,
        message: 'No tienes permisos para generar documentos',
        data: null,
      };
    }

    const validatedInput = batchGenerateDocumentsInputSchema.parse(input);
    const { caseId, templateIds, packageNumber, requestId, isFinalTanda } =
      validatedInput;
    const outputFormat = validatedInput.outputFormat || 'pdf';

    // Rate limit batch generation per user (expensive operation). GD-A1
    // (issue #3): con un lote troceado en tandas, cada tanda es su propia
    // invocación — contarlas todas chocaría con el límite (5 cada 10 min) a
    // mitad de un lote grande. Solo la PRIMERA tanda (sin `requestId`) paga
    // el costo del límite; continuar una solicitud ya reclamada no es una
    // solicitud nueva.
    if (!requestId) {
      const rlKey = getRateLimitKey('batchDocumentGeneration', user.id);
      const rl = await checkRateLimit(
        rlKey,
        RATE_LIMIT_CONFIGS.batchDocumentGeneration,
      );
      if (!rl.allowed) {
        return {
          success: false,
          message: `Demasiadas solicitudes de generación masiva. Intente en ${Math.ceil(rl.resetInMs / 60000)} minutos.`,
          data: null,
        };
      }
    }

    // Load case with ALL relations needed for placeholder mapping. Misma
    // fuente que actions-generation.ts y case/actions.ts: antes esta función
    // tenía su propia copia del include, sin `professionalCard` en `operator`
    // (hallazgo A6 — TP_CONCILIADORA salía vacío) y con `creditor: true`
    // completo en vez del `select` acotado.
    const caseData = await fetchCaseForGeneration(caseId, tenantId);

    if (!caseData) {
      throw new Error('Caso no encontrado');
    }

    // GD-M4 — esta era la quinta copia a mano de la regla de visibilidad por
    // rol (y la única que vivía en una mutación). Ahora sale del módulo
    // compartido: mismo comportamiento, una sola definición. El mensaje cambia
    // de "...para generar documentos para este caso" al genérico del guard.
    await assertCaseAccessOnRow({ caseRow: caseData, user, tenantId });

    // Las plantillas se resuelven dentro del tipo del caso y ANTES del lock:
    // un pedido con ids de otro tipo (PlantillasDeOtroTipoError) o sin
    // plantillas se rechaza sin crear una fila de lock.
    if (!isCaseType(caseData.type)) {
      throw new Error(`Tipo de caso desconocido: ${caseData.type}`);
    }
    const {
      getTemplatePath,
      getTemplateAssetsBaseDir,
      resolveTemplatesToProcess,
    } = await import('./templates-config');

    const templatesToProcess: DocumentTemplate[] = resolveTemplatesToProcess({
      caseType: caseData.type,
      templateIds,
      packageNumber,
    });

    if (templatesToProcess.length === 0) {
      throw new Error('No se encontraron plantillas para procesar');
    }

    // C-4: esta era la única ruta de generación sin el lock anti-duplicados
    // (solo tenía rate limit). Dos operadores generando el mismo paquete a la
    // vez —o un doble click— duplicaban archivos en Drive y filas en BD.
    // Se reclama DESPUÉS del control de acceso para no crear filas de lock a
    // nombre de quien no puede generar.
    //
    // GD-A1: `requestId` presente = esta tanda CONTINÚA una solicitud que una
    // tanda anterior ya reclamó (o la RETOMA si esa tanda falló) — nunca
    // reclama una fila nueva, que es lo que mantiene el estado agregado en
    // una sola `DocumentGenerationRequest` en vez de una por tanda.
    if (requestId) {
      const resumed = await continueOrResumeGenerationRequest({
        tenantId,
        caseId,
        kind: 'BATCH',
        requestId,
      });
      if (!resumed.ok) {
        return { success: false, message: resumed.error, data: null };
      }
      generationRequestId = requestId;
    } else {
      const claim = await claimGenerationRequest({
        tenantId,
        caseId,
        kind: 'BATCH',
        requestedById: user.id,
      });

      if (!claim.claimed) {
        return {
          success: false,
          message: `Ya hay una generación en curso para este caso (estado: ${claim.request.status}). Espere a que termine antes de volver a generar.`,
          data: null,
          requestId: claim.request.id,
        };
      }

      generationRequestId = claim.request.id;
      await markGenerationProcessing(generationRequestId);
    }

    // Map case data to placeholders
    const { mapCaseToPlaceholders, buildTemplateContext } = await import(
      './placeholder-mapper'
    );

    // Transform ALL Decimal fields to numbers for the mapper
    // Prisma Decimal.valueOf() returns a string, causing reduce() string concatenation bugs
    const toNum = (v: unknown): number | null =>
      v != null ? Number(v) || 0 : null;
    const transformedCaseData = {
      ...caseData,
      // Case-level Decimal fields
      monthlyIncome: toNum(caseData.monthlyIncome),
      monthlyExpenses: toNum(caseData.monthlyExpenses),
      monthlyPaymentAmount: toNum(caseData.monthlyPaymentAmount),
      variablePayment: toNum(caseData.variablePayment),
      otherIncomeAmount: toNum(caseData.otherIncomeAmount),
      approvalPercentage: toNum(caseData.approvalPercentage),
      capitalReductionPercent: toNum(caseData.capitalReductionPercent),
      ingresoPrincipalMensual: toNum(caseData.ingresoPrincipalMensual),
      otrosIngresosMensuales: toNum(caseData.otrosIngresosMensuales),
      totalIngresosMensuales: toNum(caseData.totalIngresosMensuales),
      ingresosVariablesPromedio: toNum(caseData.ingresosVariablesPromedio),
      ingresosNoOperacionales: toNum(caseData.ingresosNoOperacionales),
      gastosVivienda: toNum(caseData.gastosVivienda),
      gastosAlimentacion: toNum(caseData.gastosAlimentacion),
      gastosServiciosPublicos: toNum(caseData.gastosServiciosPublicos),
      gastosTransporte: toNum(caseData.gastosTransporte),
      gastosEducacion: toNum(caseData.gastosEducacion),
      gastosSalud: toNum(caseData.gastosSalud),
      otrosGastos: toNum(caseData.otrosGastos),
      totalGastosMensuales: toNum(caseData.totalGastosMensuales),
      capacidadPagoEstimada: toNum(caseData.capacidadPagoEstimada),
      patrimonioTotalEstimado: toNum(caseData.patrimonioTotalEstimado),
      pasivoTotalEstimado: toNum(caseData.pasivoTotalEstimado),
      // Debt Decimal fields
      debts:
        caseData.debts?.map((debt) => ({
          ...debt,
          amount: Number(debt.amount) || 0,
          capitalAmount: toNum(debt.capitalAmount),
          interestAmount: toNum(debt.interestAmount),
          interestRate: debt.interestRate
            ? Number(debt.interestRate)
            : undefined,
        })) || [],
      // Asset Decimal fields
      assets:
        caseData.assets?.map((asset) => ({
          ...asset,
          value: asset.value ? Number(asset.value) : null,
          estimatedValue: asset.value ? Number(asset.value) : null,
        })) || [],
      // Debtor Decimal fields
      // Case.debtor es una relación obligatoria (FK requerida): nunca es null.
      debtor: {
        ...caseData.debtor,
        monthlyIncome: toNum(caseData.debtor.monthlyIncome),
        monthlyExpenses: toNum(caseData.debtor.monthlyExpenses),
        otherIncomeAmount: toNum(caseData.debtor.otherIncomeAmount),
      },
    };

    // Las firmas del centro se leen una vez para todo el lote y antes de tocar
    // Drive o convertir el primer documento: si falta una, el lote no empieza.
    const placeholders = aplicarImagenesPrivadas(
      mapCaseToPlaceholders(asCaseWithRelations(transformedCaseData)),
      await resolverImagenesPrivadas(
        caseData.tenantId,
        tiposRequeridos(
          tenantSlugDelCaso(asCaseWithRelations(transformedCaseData)),
        ),
      ),
    );

    // Read HTML templates, replace placeholders, generate PDFs
    // (la lectura la hace ahora `prepareTemplate`; acá solo quedan las
    // rutas de assets que la Fase 2 necesita).
    const path = await import('path');
    const { batchHtmlToPdf } = await import('@/lib/html-to-pdf');

    const projectRoot = process.cwd();
    const assetsBaseDir = path.join(projectRoot, 'templates/insolvency');

    // Resolve center folder name from case data or tenant. `caseData`
    // viene de fetchCaseForGeneration (CASE_GENERATION_INCLUDE trae
    // tenant.slug) — el cuid solo es fallback si por lo que sea faltara.
    const centerFolderName = resolveCenterFolderName(
      tenantSlugDelCaso(
        caseData as unknown as Parameters<typeof tenantSlugDelCaso>[0],
      ) ?? tenantId,
      caseData.centroConciliacionNombre,
    );

    // Note: Cross-center security is enforced by Prisma's tenantId filter
    // on the case query above. The resolveCenterFolderName function uses the
    // authoritative tenant→center mapping, so the folder is always correct.

    // La carpeta del caso la decide resolveCaseFolder: la guardada en
    // driveFolderId, o la v1 nueva. Antes /documents usaba SIEMPRE la ruta v0
    // (documentos-generados/{centro}/{N°}) aunque el caso tuviera otra
    // carpeta guardada, y el expediente quedaba repartido en dos.
    let caseFolderId = '';
    let caseFolderUrl = '';
    let layoutVersion = 0;
    /** Por qué no hay carpeta, para decirlo en cada documento que no se sube. */
    let errorDeCarpeta = '';

    try {
      const carpeta = await resolveCaseFolder(caseData.id, tenantId);
      caseFolderId = carpeta.folderId;
      layoutVersion = carpeta.layoutVersion;
      const { googleDriveService } = await import('@/lib/google-drive');
      caseFolderUrl = googleDriveService.getFolderUrl(caseFolderId);

      // La fila de la carpeta en el índice de la pestaña Drive de /documents
      // solo existió para las carpetas v0 (documentos-generados/...), que es lo
      // único que esa pestaña recorre. Se conserva para ellas.
      if (layoutVersion < 1) {
        await registrarCarpetaV0EnIndice(
          caseFolderId,
          caseData.caseNumber,
          centerFolderName,
          tenantId,
        );
      }
    } catch (driveError) {
      // Se sigue con el lote para que cada documento diga por qué no se
      // subió, pero ninguno puede quedar como generado sin estar en Drive.
      // Este bloque también registra la carpeta en BD: un error de Prisma
      // trae el ID de la carpeta y del centro, así que de ese no se muestra
      // el motivo (queda en el log de abajo).
      errorDeCarpeta = esErrorDePrisma(driveError)
        ? ''
        : driveError instanceof Error
          ? driveError.message
          : String(driveError);
      logger.error('Drive case folder resolution failed', driveError, {
        action: 'batch-generate-documents',
        caseId: caseData.id,
      });
    }

    const documents: Array<{
      templateId: string;
      templateName: string;
      documentId: string;
      documentName: string;
      documentUrl: string;
      status: 'success' | 'error' | 'skipped';
      error?: string;
      /** Campos obligatorios faltantes que bloquearon la generación (C-3). */
      missingFields?: string[];
    }> = [];

    // Phase 1: Read all templates and replace placeholders
    const htmlDocuments: Array<{
      html: string;
      uniqueKey: string;
      template: (typeof templatesToProcess)[number];
      documentName: string;
      /** Nombre a mostrar cuando la plantilla produjo varios documentos. */
      displayName: string;
      /** Plantilla, versión y datos; se registra con cada archivo subido. */
      procedencia: ProcedenciaDeEmision;
    }> = [];

    console.log(
      `[batchGenerateDocuments] Processing ${templatesToProcess.length} templates for package ${packageNumber || 'all'}`,
    );

    // Contexto de bloques ({{#each}} / {{#if}}), calculado una sola vez para
    // todo el lote.
    const batchExtraCtx = buildTemplateContext(
      asCaseWithRelations(transformedCaseData),
    );

    // Una plantilla puede producir MAS de un documento: el oficio de
    // suspension va dirigido a un juzgado, y un caso con procesos en tres
    // juzgados necesita tres oficios. Ver `template-variants.ts`.
    const jobs = templatesToProcess.flatMap((template) =>
      templateVariants(template, asCaseWithRelations(transformedCaseData)).map(
        (variant) => ({ template, variant }),
      ),
    );

    // La fecha que elige la versión de cada plantilla, una para todo el lote.
    const fechaVigencia = fechaDeReferenciaDeVigencia(caseData);

    for (const { template, variant } of jobs) {
      const displayName = variantDisplayName(template, variant);
      try {
        // Fase 1 compartida con la ruta automatica: leer, aplicar el overlay
        // de la variante, renderizar y medir. La validacion de abajo NO se
        // comparte: esta ruta corta por `collectMissingData` y la otra por el
        // gate de placeholders sin resolver.
        const {
          htmlContent,
          html: filledHtml,
          placeholders: variantPlaceholders,
          unresolved,
          procedencia,
        } = await prepareTemplate(
          template,
          placeholders,
          batchExtraCtx,
          variant,
          { caseId: caseData.id, fechaVigencia },
        );

        // C-3: esta ruta —la que más usan los operadores desde /documents— no
        // validaba absolutamente nada. Un documento con campos obligatorios
        // vacíos se subía a Drive indistinguible de uno correcto.
        const missing = collectMissingData(
          template,
          unresolved,
          variantPlaceholders,
          htmlContent,
        );
        if (missing.length > 0) {
          logger.warn('Documento bloqueado por datos incompletos', {
            action: 'batch-generate-documents',
            caseId: caseData.id,
            template: template.name,
            templateId: template.id,
            missing,
          });
          documents.push({
            templateId: template.id,
            templateName: displayName,
            documentId: '',
            documentName: '',
            documentUrl: '',
            status: 'skipped',
            error: mensajeDeDatosFaltantes(
              missing,
              variantPlaceholders,
              (resto) =>
                `No se generó por datos incompletos. Falta: ${resto.slice(0, 6).join(', ')}${resto.length > 6 ? ` y ${resto.length - 6} más` : ''}.`,
            ),
            missingFields: missing,
          });
          continue;
        }

        // El sufijo evita que los N documentos de una misma plantilla se
        // sobreescriban entre si en Drive. Con una sola variante es vacio, asi
        // que el nombre no cambia para ninguna plantilla existente.
        const documentName = `${template.name.replace(/\s+/g, '_')}_${caseData.caseNumber}${variant.suffix}.pdf`;

        htmlDocuments.push({
          html: filledHtml,
          // NO `template.id`: la Fase 2 indexa los buffers por esta clave y
          // con el id de la plantilla el segundo oficio habria subido el PDF
          // del primero.
          uniqueKey: jobKey(template, variant),
          template,
          documentName,
          displayName,
          procedencia,
        });
      } catch (readError) {
        // Un fallo de lectura ya quedo en el log, con codigo y expediente,
        // dentro de readTemplateFile. Aca solo falta lo que no es lectura.
        // Por nombre y no por instanceof: los tests mockean el modulo.
        if (
          !(readError instanceof Error) ||
          readError.name !== 'PlantillaNoDisponibleError'
        ) {
          logger.error('Error preparing template', readError, {
            action: 'batch-generate-documents',
            caseId: caseData.id,
            templateId: template.id,
            templatePath: getTemplatePath(template),
          });
        }
        documents.push({
          templateId: template.id,
          templateName: displayName,
          documentId: '',
          documentName: '',
          documentUrl: '',
          status: 'error',
          error:
            readError instanceof Error
              ? readError.message
              : 'Error leyendo plantilla',
        });
      }
    }

    console.log(
      `[batchGenerateDocuments] Phase 1 complete: ${htmlDocuments.length} templates read successfully, ${documents.length} failed`,
    );

    // Phase 2: Generate documents (PDF, DOCX, or both)
    const generatePdf = outputFormat === 'pdf' || outputFormat === 'both';
    const generateDocx = outputFormat === 'docx' || outputFormat === 'both';

    // Use template.id as unique filename key to avoid collisions
    // (multiple templates share the same fileName, e.g. "Remision Juzgado F.html" x12)
    const htmlInputs = htmlDocuments.map((d) => ({
      html: d.html,
      filename: `${d.uniqueKey}.html`,
      // Per-document asset resolution: conciliation / support-agreement
      // templates keep their CSS next to the template, not under insolvency.
      assetsBaseDir: path.join(
        projectRoot,
        getTemplateAssetsBaseDir(d.template),
      ),
      docDir: path.dirname(path.join(projectRoot, getTemplatePath(d.template))),
    }));

    // Generate PDFs if requested
    let pdfResults: Array<{ filename: string; buffer: Buffer }> = [];
    if (generatePdf) {
      console.log(
        `[batchGenerateDocuments] Phase 2a: Generating ${htmlDocuments.length} PDFs via batchHtmlToPdf...`,
      );
      const pdfBatch = await batchHtmlToPdf(htmlInputs, {}, assetsBaseDir);
      pdfResults = pdfBatch.ok;
      console.log(
        `[batchGenerateDocuments] Phase 2a complete: ${pdfResults.length} PDFs generated`,
      );
      // Un lote que genera 7 de 10 ya no se lee como un lote de 7: los 3 que
      // se cayeron quedan nombrados, con su motivo.
      if (pdfBatch.failed.length > 0) {
        logger.warn('Hubo documentos que no se pudieron convertir a PDF', {
          action: 'batch-generate-documents',
          pedidos: htmlInputs.length,
          generados: pdfResults.length,
          fallidos: pdfBatch.failed.map((f) => f.filename).join(', '),
          primerMotivo: pdfBatch.failed[0].reason,
        });
      }
    }

    // Generate DOCX if requested
    let docxResults: Array<{ filename: string; buffer: Buffer }> = [];
    if (generateDocx) {
      console.log(
        `[batchGenerateDocuments] Phase 2b: Generating ${htmlDocuments.length} DOCX files...`,
      );
      const { batchHtmlToDocx } = await import('@/lib/html-to-docx');
      docxResults = await batchHtmlToDocx(htmlInputs, {}, assetsBaseDir);
      console.log(
        `[batchGenerateDocuments] Phase 2b complete: ${docxResults.length} DOCX files generated`,
      );
    }

    // Log which files were generated vs missing
    const generatedPdfKeys = new Set(pdfResults.map((r) => r.filename));
    const generatedDocxKeys = new Set(docxResults.map((r) => r.filename));
    for (const htmlDoc of htmlDocuments) {
      if (generatePdf && !generatedPdfKeys.has(`${htmlDoc.uniqueKey}.pdf`)) {
        console.error(
          `[batchGenerateDocuments] PDF MISSING for template: ${htmlDoc.template.name} (key: ${htmlDoc.uniqueKey})`,
        );
      }
      if (generateDocx && !generatedDocxKeys.has(`${htmlDoc.uniqueKey}.docx`)) {
        console.error(
          `[batchGenerateDocuments] DOCX MISSING for template: ${htmlDoc.template.name} (key: ${htmlDoc.uniqueKey})`,
        );
      }
    }

    // Phase 3: Upload to Google Drive and save to DB
    //
    // Destino ya resuelto por ruta, para todo el lote. Muchas plantillas
    // comparten ruta (en un caso v1, todas las de `folderPath: []` van a
    // `01-Generados`) y con PDF y DOCX cada plantilla sube dos veces: sin esto
    // cada subida repetía la búsqueda en Drive. Mismo patrón que
    // `subfolderCache` en la ruta automática (generate-documents.ts). Un fallo
    // no se guarda: el siguiente documento vuelve a intentar la ruta.
    const destinoPorRuta = new Map<string, string>();
    // Revisiones que este lote reemplazó: se mueven a 04-Historial al final.
    const reemplazadas: string[] = [];
    for (const htmlDoc of htmlDocuments) {
      // Gather generated file variants for this template
      const variants: Array<{
        ext: 'pdf' | 'docx';
        buffer: Buffer;
        mimeType: string;
      }> = [];

      if (generatePdf) {
        const pdfResult = pdfResults.find(
          (r) => r.filename === `${htmlDoc.uniqueKey}.pdf`,
        );
        if (pdfResult) {
          variants.push({
            ext: 'pdf',
            buffer: pdfResult.buffer,
            mimeType: 'application/pdf',
          });
        }
      }
      if (generateDocx) {
        const docxResult = docxResults.find(
          (r) => r.filename === `${htmlDoc.uniqueKey}.docx`,
        );
        if (docxResult) {
          variants.push({
            ext: 'docx',
            buffer: docxResult.buffer,
            mimeType:
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          });
        }
      }

      if (variants.length === 0) {
        documents.push({
          templateId: htmlDoc.template.id,
          templateName: htmlDoc.displayName,
          documentId: '',
          documentName: htmlDoc.documentName,
          documentUrl: '',
          status: 'error',
          error: `Error generando ${outputFormat === 'both' ? 'PDF/DOCX' : outputFormat.toUpperCase()}`,
        });
        continue;
      }

      // Upload and save each variant (PDF, DOCX, or both)
      for (const variant of variants) {
        const variantDocName = htmlDoc.documentName.replace(
          /\.pdf$/,
          `.${variant.ext}`,
        );

        const registrarFallo = (error: string) =>
          documents.push({
            templateId: htmlDoc.template.id,
            templateName: htmlDoc.displayName,
            documentId: '',
            documentName: variantDocName,
            documentUrl: '',
            status: 'error',
            error,
          });

        // Sin carpeta del caso no hay dónde subir. Antes el documento se
        // registraba igual, como 'success' con URL vacía: el operador lo veía
        // generado y en Drive no estaba. El fallo ya quedó en el log arriba.
        if (!caseFolderId) {
          registrarFallo(
            `No se subió a Google Drive: no se pudo resolver la carpeta del caso${errorDeCarpeta ? ` (${errorDeCarpeta})` : ''}.`,
          );
          continue;
        }

        try {
          const { googleDriveService } = await import('@/lib/google-drive');

          // En un caso v1 los generados van dentro de 01-Generados, como en
          // la ruta automática; un caso v0 conserva su estructura.
          const rutaDestino =
            layoutVersion >= 1
              ? ['01-Generados', ...htmlDoc.template.folderPath]
              : htmlDoc.template.folderPath;
          const claveDeRuta = rutaDestino.join('/');
          let targetFolderId = destinoPorRuta.get(claveDeRuta) ?? caseFolderId;
          if (rutaDestino.length > 0 && !destinoPorRuta.has(claveDeRuta)) {
            // Con reintento, como la carpeta del caso y la subida. Antes un
            // fallo de Drive aquí (sin reintento) subía el documento a la
            // raíz de la carpeta del caso y lo daba por generado: quedaba
            // fuera de su subcarpeta sin que nadie lo viera. Ahora, agotado
            // el reintento, el documento es un error visible y no se sube.
            // Un fallo no se guarda en `destinoPorRuta`: el documento
            // siguiente vuelve a intentar la ruta.
            try {
              targetFolderId = await withRetry(
                () =>
                  googleDriveService.createFolderHierarchy(
                    rutaDestino,
                    caseFolderId,
                    { caseId: caseData.id, tenantId },
                  ),
                {
                  label: `subcarpeta:${claveDeRuta}`,
                  isRetryable: isRetryableDriveError,
                },
              );
              destinoPorRuta.set(claveDeRuta, targetFolderId);
            } catch (folderError) {
              const motivo =
                folderError instanceof Error
                  ? folderError.message
                  : String(folderError);
              logger.warn(
                'No se pudo crear la subcarpeta de destino; el documento no se sube',
                {
                  action: 'batch-generate-documents',
                  caseId: caseData.id,
                  templateId: htmlDoc.template.id,
                  folderPath: claveDeRuta,
                  reason: motivo,
                },
              );
              documents.push({
                templateId: htmlDoc.template.id,
                templateName: htmlDoc.displayName,
                documentId: '',
                documentName: variantDocName,
                documentUrl: '',
                status: 'error',
                error: `No se subió a Google Drive: no se pudo crear la subcarpeta ${claveDeRuta} (${motivo}).`,
              });
              continue;
            }
          }

          // Reintento con backoff (mismo patron que la ruta automatica,
          // src/features/document/generate-documents.ts): un fallo
          // transitorio de Drive no debe dejar el documento sin subir
          // cuando un reintento lo hubiera resuelto. Agotado el reintento,
          // el documento es un error: no se registra sin URL.
          let uploadResult: { fileId: string; fileUrl: string };
          try {
            uploadResult = await withRetry(
              () =>
                googleDriveService.uploadDocumentToCase(
                  variantDocName,
                  variant.buffer,
                  targetFolderId,
                ),
              {
                label: `upload:${variantDocName}`,
                isRetryable: isRetryableDriveError,
              },
            );
          } catch (uploadError) {
            // El motivo de Drive se muestra: le dice al operador qué revisar
            // y no trae datos del caso (`google-drive.ts` envuelve cada error
            // en un texto fijo). El fallo al guardar, abajo, no se muestra.
            const errorDeSubida = new Error(
              `No se subió a Google Drive: ${uploadError instanceof Error ? uploadError.message : String(uploadError)}`,
              { cause: uploadError },
            );
            logger.error('Error uploading or saving document', errorDeSubida, {
              action: 'batch-generate-documents',
              caseId: caseData.id,
              template: htmlDoc.template.name,
              variant: variant.ext,
            });
            registrarFallo(errorDeSubida.message);
            continue;
          }

          // Con su procedencia. Si el caso ya tenía este documento en este
          // formato, la revisión anterior queda enlazada, no sobrescrita.
          const { documentId, anteriorId } = await registrarEmision({
            tenantId,
            caseId: caseData.id,
            documento: {
              name: variantDocName,
              type: 'generated',
              status: 'Generado',
              url: uploadResult.fileUrl,
              googleDriveId: uploadResult.fileId,
              fileName: variantDocName,
              mimeType: variant.mimeType,
            },
            procedencia: procedenciaConSalida(
              htmlDoc.procedencia,
              variant.ext,
              variant.buffer,
            ),
            contexto: { generatedById: user.id, generationRequestId },
          });
          if (anteriorId) reemplazadas.push(anteriorId);

          documents.push({
            templateId: htmlDoc.template.id,
            templateName: htmlDoc.displayName,
            documentId,
            documentName: variantDocName,
            documentUrl: uploadResult.fileUrl,
            status: 'success',
          });
        } catch (saveError) {
          // El mensaje de Prisma imprime los datos de la operación (nombre
          // del documento, IDs de Drive): va completo al log y a Sentry, no
          // al usuario.
          logger.error('Error saving generated document', saveError, {
            action: 'batch-generate-documents',
            caseId: caseData.id,
            template: htmlDoc.template.name,
            variant: variant.ext,
          });
          registrarFallo(
            'No se pudo guardar el documento. Intenta generarlo de nuevo.',
          );
        }
      }
    }

    // Después de responder: ver `programarArchivoDeRevisiones`.
    await programarArchivoDeRevisiones({
      tenantId,
      caseId: caseData.id,
      anteriorIds: reemplazadas,
    });

    const successfulDocuments = documents.filter(
      (d) => d.status === 'success',
    ).length;
    // C-3: los bloqueados por datos incompletos no son fallos técnicos; se
    // cuentan aparte para que el usuario sepa que la acción es completar el
    // expediente, no reintentar.
    const skippedDocuments = documents.filter(
      (d) => d.status === 'skipped',
    ).length;
    const failedDocuments = documents.filter(
      (d) => d.status === 'error',
    ).length;

    revalidatePath('/documents');

    if (successfulDocuments > 0) {
      await createAuditLog({
        action: 'created',
        entityType: 'document',
        entityId: caseData.id,
        entityName: `${successfulDocuments} documentos para caso ${caseData.caseNumber}`,
        actor: {
          userId: user.id,
          userName: user.name,
          userCedula: user.professionalCard,
        },
        tenantId,
      });
    }

    // GD-A1: el discriminador es `isFinalTanda`, NO `requestId` — la PRIMERA
    // tanda de un lote troceado tampoco trae `requestId` (nada que
    // continuar todavía), pero sigue siendo una tanda intermedia si hay más
    // después. Un llamador que nunca manda `isFinalTanda` (todos los que
    // existían antes de GD-A1) cae siempre en la rama de siempre:
    // `completeGenerationRequest`, sin cambio de comportamiento.
    const thisRequestId = generationRequestId;
    if (isFinalTanda === undefined) {
      // C-4: libera el lock y deja el resultado consultable por el polling.
      await completeGenerationRequest(thisRequestId, {
        total: documents.length,
        success: successfulDocuments,
        errors: failedDocuments,
      });
    } else {
      await recordBatchTandaProgress(thisRequestId, {
        total: documents.length,
        success: successfulDocuments,
        errors: failedDocuments,
      });
      if (isFinalTanda) {
        await finalizeBatchGenerationRequest(thisRequestId);
      }
    }
    generationRequestId = null;

    return {
      success: true,
      message: `Generación completada: ${successfulDocuments} exitosos, ${failedDocuments} fallidos${skippedDocuments > 0 ? `, ${skippedDocuments} no generados por datos incompletos` : ''}`,
      data: {
        caseId: caseData.id,
        caseNumber: caseData.caseNumber,
        folderId: caseFolderId,
        folderUrl: caseFolderUrl,
        documents,
        generatedAt: new Date(),
        totalDocuments: documents.length,
        successfulDocuments,
        failedDocuments,
        skippedDocuments,
        // GD-A1: el cliente necesita este id para encadenar la siguiente
        // tanda (o para reintentar esta si falla más adelante).
        requestId: thisRequestId,
      },
    };
  } catch (error) {
    // La falta de una firma ya dejó su evento, con el centro y la firma, en
    // `resolverImagenesPrivadas`; repetirlo acá solo duplica la alerta.
    if (isPlantillasDeOtroTipoError(error)) {
      logger.warn('Lote con plantillas de otro tipo de caso', {
        action: 'batch-generate-documents',
        caseType: error.caseType,
        templateIds: error.templateIds,
      });
    } else if (!(error instanceof ImagenPrivadaFaltanteError)) {
      logger.error('Error in batch document generation', error, {
        action: 'batch-generate-documents',
      });
    }

    // C-4: liberar el lock para que el usuario pueda reintentar; si esto
    // fallara, el recuperador de huérfanos lo libera a los 10 min.
    if (generationRequestId) {
      await failGenerationRequest(generationRequestId, error).catch(() => {});
    }

    return {
      success: false,
      message:
        error instanceof Error
          ? error.message
          : 'Error en la generación por lotes',
      data: null,
    };
  }
}

// ============================================
// FILE UPLOAD SECURITY
// ============================================

const ALLOWED_UPLOAD_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const;

const MIME_TO_EXTENSIONS: Record<string, string[]> = {
  'application/pdf': ['.pdf'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
};

/**
 * Sanitizes a filename to prevent path traversal and script execution.
 * Removes special characters, limits length, preserves extension.
 */
function sanitizeFileName(fileName: string): string {
  // Remove path separators and null bytes
  let sanitized = fileName.replace(/[\\/\0]/g, '');
  // Remove leading dots (hidden files)
  sanitized = sanitized.replace(/^\.+/, '');
  // Only allow alphanumeric, hyphens, underscores, dots, spaces
  sanitized = sanitized.replace(/[^a-zA-Z0-9\-_.\sáéíóúñÁÉÍÓÚÑ()]/g, '_');
  // Collapse multiple underscores/spaces
  sanitized = sanitized.replace(/[_\s]+/g, '_');
  // Limit length (keep extension)
  const ext =
    sanitized.lastIndexOf('.') > 0
      ? sanitized.substring(sanitized.lastIndexOf('.'))
      : '';
  const name = sanitized.substring(
    0,
    sanitized.lastIndexOf('.') > 0
      ? sanitized.lastIndexOf('.')
      : sanitized.length,
  );
  const maxNameLen = 200 - ext.length;
  sanitized = name.substring(0, maxNameLen) + ext;
  // Fallback
  if (!sanitized || sanitized === ext) {
    sanitized = `documento_${Date.now()}${ext || '.pdf'}`;
  }
  return sanitized;
}

/**
 * Validates that a MIME type is in the allowed list and matches the file extension.
 */
function validateFileType(
  fileName: string,
  mimeType: string,
): { valid: boolean; error?: string } {
  if (
    !ALLOWED_UPLOAD_MIME_TYPES.includes(
      mimeType as (typeof ALLOWED_UPLOAD_MIME_TYPES)[number],
    )
  ) {
    return {
      valid: false,
      error: `Tipo de archivo no permitido: ${mimeType}. Solo se aceptan PDF, JPG y PNG.`,
    };
  }

  const ext = '.' + fileName.split('.').pop()?.toLowerCase();
  const allowedExtensions = MIME_TO_EXTENSIONS[mimeType];
  if (allowedExtensions && !allowedExtensions.includes(ext)) {
    return {
      valid: false,
      error: `La extensión ${ext} no coincide con el tipo ${mimeType}.`,
    };
  }

  return { valid: true };
}

/**
 * Sube un documento del caso (cédula, REDAM...) a su carpeta de Drive.
 *
 * Un archivo por llamada y como `File`: el cuerpo de una server action no
 * aguanta más (ver `limite-archivos.ts`), y así un archivo que falla no se lleva
 * a los demás. Cada error es un texto para el usuario: la UI lo muestra junto al
 * nombre del archivo.
 */
export async function uploadCaseDocument(input: {
  caseId: string;
  docName: string;
  file: File;
}): Promise<{ success: boolean; error?: string }> {
  let sesion: Awaited<ReturnType<typeof authenticateUser>>;
  try {
    sesion = await authenticateUser();
  } catch {
    return {
      success: false,
      error:
        'No se pudo confirmar tu sesión. Inicia sesión de nuevo y vuelve a adjuntar el archivo.',
    };
  }
  const { user, tenantId, tenantSlug } = sesion;

  try {
    if (!user.permissions.includes(P.GENERAR_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para subir documentos',
      };
    }

    const validacion = uploadCaseDocumentInputSchema.safeParse(input);
    if (!validacion.success) {
      return { success: false, error: validacion.error.issues[0].message };
    }
    const { caseId, docName, file } = validacion.data;

    const typeCheck = validateFileType(file.name, file.type);
    if (!typeCheck.valid) {
      return { success: false, error: typeCheck.error };
    }

    // El contenido real, no solo la extensión ni el tipo que declara el
    // navegador: un ejecutable renombrado a .pdf se rechaza aquí, antes de
    // tocar Drive.
    const buffer = Buffer.from(await file.arrayBuffer());
    const motivoContenido = motivoContenidoInvalido(
      new Uint8Array(buffer),
      file.type,
      file.name,
    );
    if (motivoContenido) {
      return { success: false, error: motivoContenido };
    }

    const { googleDriveService } = await import('@/lib/google-drive');

    const caseData = await prisma.case.findUnique({
      where: { id: caseId, tenantId },
      select: {
        caseNumber: true,
        id: true,
        centroConciliacionNombre: true,
      },
    });

    if (!caseData) {
      return { success: false, error: 'Caso no encontrado' };
    }

    // Resolve center folder name from case data or tenant. Este `caseData`
    // es un `select` acotado sin la relación `tenant` — el slug sale de la
    // sesión, no del caso.
    const centerFolderName = resolveCenterFolderName(
      tenantSlug,
      caseData.centroConciliacionNombre,
    );

    // Note: Cross-center security is enforced by Prisma's tenantId filter
    // on the case query above. The resolveCenterFolderName function uses the
    // authoritative tenant→center mapping, so the folder is always correct.

    // La carpeta del caso la decide resolveCaseFolder. Antes, sin carpeta v1
    // guardada, se recalculaba la ruta v0 por nombre y se guardaba: en el alta
    // los adjuntos llegaban antes que el job de generación, creaban la v0, y
    // el job guardaba encima la v1. Ahora quien llega primero crea la v1 con
    // su layoutVersion y el otro la usa.
    const carpeta = await resolveCaseFolder(caseId, tenantId);
    const caseFolderId = carpeta.folderId;

    // Adjuntos subfolder name depends on layout version
    const adjuntosFolderName =
      carpeta.layoutVersion >= 1 ? '02-Adjuntos' : 'Adjuntos';
    const adjuntosFolderId = await googleDriveService.createFolderHierarchy(
      [adjuntosFolderName],
      caseFolderId,
      { caseId, tenantId },
    );

    const safeFileName = sanitizeFileName(file.name);
    // Con reintento, como las dos rutas de generación: un 429 o un 5xx
    // transitorio de Drive dejaba el adjunto sin subir, y el usuario ya
    // eligió el archivo — no hay nada que reintentar del lado de él.
    const fileId = await withRetry(
      () =>
        googleDriveService.uploadFile(
          safeFileName,
          buffer,
          file.type,
          adjuntosFolderId,
        ),
      {
        label: `upload-adjunto:${safeFileName}`,
        isRetryable: isRetryableDriveError,
      },
    );

    const fileUrl = googleDriveService.getFileUrl(fileId);

    await prisma.document.create({
      data: {
        name: docName,
        type: docName,
        status: 'Cargado',
        uploadDate: new Date(),
        url: fileUrl,
        googleDriveId: fileId,
        fileName: safeFileName,
        mimeType: file.type,
        isGenerated: false,
        section: 'ADJUNTO',
        templateFolderPath: [adjuntosFolderName],
        caseId: caseId,
        tenantId,
      },
    });

    await prisma.documentFromDrive.upsert({
      where: {
        googleDriveId_tenantId: { googleDriveId: fileId, tenantId },
      },
      update: {
        fileName: safeFileName,
        mimeType: file.type,
        folderPath: [centerFolderName, caseData.caseNumber, adjuntosFolderName],
        parentFolderId: adjuntosFolderId,
        updatedAt: new Date(),
      },
      create: {
        googleDriveId: fileId,
        fileName: safeFileName,
        mimeType: file.type,
        folderPath: [centerFolderName, caseData.caseNumber, adjuntosFolderName],
        parentFolderId: adjuntosFolderId,
        isFolder: false,
        tenantId,
      },
    });

    await createAuditLog({
      action: 'created',
      entityType: 'document',
      entityId: caseId,
      entityName: `Documento adjunto "${safeFileName}" para caso ${caseData.caseNumber}`,
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId,
    });

    return { success: true };
  } catch (error) {
    logger.error('No se pudo subir un documento del caso', error, {
      action: 'upload-case-document',
      caseId: input.caseId,
    });
    return {
      success: false,
      error: 'No se pudo guardar el archivo. Inténtalo de nuevo más tarde.',
    };
  }
}

/**
 * Si el error viene del cliente de Prisma. Se mira el `name` (todas sus clases
 * de error empiezan por `PrismaClient`) y no `instanceof`, para no depender de
 * qué copia del runtime lanzó el error.
 */
function esErrorDePrisma(error: unknown): boolean {
  return error instanceof Error && error.name.startsWith('PrismaClient');
}

/**
 * Finds or creates the "documentos-generados" root folder in Google Drive.
 * Reusable helper to avoid duplicating this logic across functions.
 */
async function findOrCreateDocumentosGeneradosFolder(): Promise<string> {
  const { googleDriveService } = await import('@/lib/google-drive');
  const rootFolderId = process.env.GOOGLE_DRIVE_FOLDER_ID!;
  const rootContents =
    await googleDriveService.listFoldersAndFiles(rootFolderId);
  const documentsFolder = rootContents.folders.find(
    (folder) => folder.name?.toLowerCase() === 'documentos-generados',
  );

  if (documentsFolder?.id) {
    return documentsFolder.id;
  }

  console.log('Carpeta "documentos-generados" no encontrada. Creando...');
  const newFolderId = await googleDriveService.createFolder(
    'documentos-generados',
    rootFolderId,
  );
  console.log('Carpeta "documentos-generados" creada con ID:', newFolderId);
  return newFolderId;
}

/**
 * Fila de la carpeta de un caso v0 en el índice de la pestaña Drive de
 * `/documents` (`DocumentFromDrive`). La creaba `createCaseFolderInGoogleDrive`,
 * que ya no existe: la carpeta la decide `resolveCaseFolder`.
 *
 * Solo para carpetas v0, las que viven bajo `documentos-generados/{centro}`, que
 * es lo único que esa pestaña recorre. `parentFolderId` no se toca al actualizar
 * (lo dejó la sincronización o la creación original); al crear queda vacío,
 * porque el id de la carpeta del centro ya no se calcula aquí.
 */
async function registrarCarpetaV0EnIndice(
  caseFolderId: string,
  caseNumber: string,
  centerFolderName: string,
  tenantId: string,
): Promise<void> {
  await prisma.documentFromDrive.upsert({
    where: {
      googleDriveId_tenantId: { googleDriveId: caseFolderId, tenantId },
    },
    update: {
      fileName: caseNumber,
      folderPath: [centerFolderName],
      updatedAt: new Date(),
    },
    create: {
      googleDriveId: caseFolderId,
      fileName: caseNumber,
      mimeType: 'application/vnd.google-apps.folder',
      folderPath: [centerFolderName],
      parentFolderId: null,
      isFolder: true,
      tenantId,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
}

// Old DOCX/Google Drive pipeline functions removed (processTemplateForCase,
// generateWordDocument, generateExcelDocument, createPlaceholderData).
// Now using the HTML local pipeline via placeholder-mapper + html-to-pdf.
