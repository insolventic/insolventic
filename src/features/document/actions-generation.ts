'use server';

import { authenticateUser } from '@/features/auth/actions';
import prisma from '@/lib/prisma';
import { P } from '@/lib/permissions';
// GD-M4: estas actions comprobaban el permiso (GENERAR_DOCUMENTOS /
// VER_DOCUMENTOS) y el `tenantId`, pero no sobre QUE expediente. Un rol con
// `Ver casos propios` podia generar y leer los documentos de cualquier
// expediente del centro pasando el caseId directo.
import {
  assertCaseAccess,
  assertCaseAccessOnRow,
  isCaseAccessError,
} from '@/features/case/case-access';
import {
  generateDocumentsForNewCase,
  generateDocumentsForAdmission,
  generateDocumentsForAgreement,
  generateDocumentsForFailure,
  regenerateDocument,
  type GeneratedDocument,
} from './generate-documents';
import { getAllTemplates, resolveTemplatesToProcess } from './templates-config';
import { isCaseType, isPlantillasDeOtroTipoError } from './tipo-de-caso';
import { logger } from '@/lib/logger';
import { resolveCaseFolder } from './case-folder';
import {
  asCaseWithRelations,
  fetchCaseForGeneration,
  persistGeneratedDocuments,
} from './persistence';
import {
  getGenerationRequests,
  runWithGenerationLock,
  type GenerationRequestSummary,
} from './generation-request';
import {
  checkRateLimit,
  getRateLimitKey,
  RATE_LIMIT_CONFIGS,
} from '@/lib/rate-limit';

/**
 * Per-user rate limit shared by every generation action. Returns an error
 * string when the limit is exceeded, null otherwise.
 */
async function checkGenerationRateLimit(
  userId: string,
): Promise<string | null> {
  const rlKey = getRateLimitKey('documentGeneration', userId);
  const rl = await checkRateLimit(rlKey, RATE_LIMIT_CONFIGS.documentGeneration);
  if (!rl.allowed) {
    return `Demasiadas solicitudes de generación. Intente en ${Math.ceil(rl.resetInMs / 60000)} minutos.`;
  }
  return null;
}

/**
 * Get all available document templates
 */
export async function getDocumentTemplates(): Promise<{
  success: boolean;
  data?: Array<{
    id: string;
    name: string;
    category: string;
    description: string;
  }>;
  error?: string;
}> {
  try {
    const { user } = await authenticateUser();

    if (!user.permissions.includes(P.VER_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para ver documentos',
      };
    }

    const templates = getAllTemplates().map((t) => ({
      id: t.id,
      name: t.name,
      category: t.category,
      description: t.description,
    }));

    return { success: true, data: templates };
  } catch (error) {
    console.error('Error getting document templates:', error);
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al obtener plantillas',
    };
  }
}

/**
 * Regenera un documento suelto de un caso.
 *
 * Hoy ninguna pantalla la llama (solo los tests): las regeneraciones reales
 * salen del lote de /documents y de las rutas por fase. Se conserva porque
 * registra como las demás (`registrarEmision`). Si se le pone UI, ojo: no
 * recibe variante y registra con `variantKey` vacío, así que en una plantilla
 * con variantes (un oficio por juzgado) no se encadena con las que generó la
 * ruta automática.
 */
export async function regenerateCaseDocument(input: {
  caseId: string;
  templateId: string;
}): Promise<{
  success: boolean;
  data?: GeneratedDocument;
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.GENERAR_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para generar documentos',
      };
    }

    const rateLimitError = await checkGenerationRateLimit(user.id);
    if (rateLimitError) {
      return { success: false, error: rateLimitError };
    }

    const { caseId, templateId } = input;

    // Fetch the case with all relations
    const caseData = await fetchCaseForGeneration(caseId, tenantId);

    if (!caseData) {
      return { success: false, error: 'Caso no encontrado' };
    }

    // GD-M4 — visibilidad por fila. Sobre la fila ya cargada: no hace falta
    // una segunda consulta.
    await assertCaseAccessOnRow({ caseRow: caseData, user, tenantId });

    // La plantilla tiene que ser del tipo del caso, como en la generación
    // manual (`resolveTemplatesToProcess`). Se comprueba antes de
    // resolveCaseFolder, que puede crear la carpeta en Drive. Un id que no
    // existe sigue llegando a regenerateDocument, que responde "Plantilla no
    // encontrada".
    if (!isCaseType(caseData.type)) {
      return {
        success: false,
        error: `Tipo de caso desconocido: ${caseData.type}`,
      };
    }
    resolveTemplatesToProcess({
      caseType: caseData.type,
      templateIds: [templateId],
    });

    // Sin carpeta, se crea (resolveCaseFolder) en vez de rechazar la
    // generación. El layout guardado decide si se anida en 01-Generados.
    const carpeta = await resolveCaseFolder(caseId, tenantId);
    caseData.layoutVersion = carpeta.layoutVersion;

    const result = await regenerateDocument(
      asCaseWithRelations(caseData),
      templateId,
      carpeta.folderId,
    );

    // Regenerar no pisa la fila anterior: registra una revisión nueva y la
    // anterior queda enlazada (`supersededById`) con su PDF. Ver `emision.ts`.
    await persistGeneratedDocuments([result], caseId, tenantId, {
      generatedById: user.id,
    });

    return { success: true, data: result };
  } catch (error) {
    // Mismo reparto que planBatchGeneration: el acceso denegado es esperado
    // (info, no va a Sentry); solo lo inesperado va a error.
    if (isCaseAccessError(error)) {
      logger.info('Regeneración de documento denegada', {
        action: 'regenerate-case-document',
        caseId: input.caseId,
        reason: error.reason,
      });
    } else if (isPlantillasDeOtroTipoError(error)) {
      logger.warn('Regenerar con una plantilla de otro tipo de caso', {
        action: 'regenerate-case-document',
        caseType: error.caseType,
        templateIds: error.templateIds,
      });
    } else {
      logger.error('Error regenerando el documento', error, {
        action: 'regenerate-case-document',
        caseId: input.caseId,
        templateId: input.templateId,
      });
    }
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al regenerar documento',
    };
  }
}

/**
 * Generate all initial documents for a case
 */
export async function generateInitialDocuments(caseId: string): Promise<{
  success: boolean;
  data?: {
    caseFolderId: string;
    caseFolderUrl: string;
    documents: GeneratedDocument[];
  };
  requestId?: string;
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.GENERAR_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para generar documentos',
      };
    }

    const rateLimitError = await checkGenerationRateLimit(user.id);
    if (rateLimitError) {
      return { success: false, error: rateLimitError };
    }

    const caseData = await fetchCaseForGeneration(caseId, tenantId);

    if (!caseData) {
      return { success: false, error: 'Caso no encontrado' };
    }

    // GD-M4 — visibilidad por fila. Sobre la fila ya cargada: no hace falta
    // una segunda consulta.
    await assertCaseAccessOnRow({ caseRow: caseData, user, tenantId });

    const caseWithRelations = asCaseWithRelations(caseData);

    let folderInfo = { caseFolderId: '', caseFolderUrl: '' };
    const lock = await runWithGenerationLock(
      { tenantId, caseId, kind: 'INITIAL', userId: user.id },
      async (requestId) => {
        // La carpeta (y su layoutVersion) la resuelve y la guarda
        // resolveCaseFolder. Antes aquí se guardaba driveFolderId sin
        // layoutVersion, pisando la carpeta que el caso ya tuviera.
        const result = await generateDocumentsForNewCase(
          caseWithRelations,
          {},
          tenantId,
        );
        folderInfo = {
          caseFolderId: result.caseFolderId,
          caseFolderUrl: result.caseFolderUrl,
        };

        // Create document records
        await persistGeneratedDocuments(result.documents, caseId, tenantId, {
          generatedById: user.id,
          generationRequestId: requestId,
        });
        return result.documents;
      },
    );

    if (!lock.ok) {
      return { success: false, error: lock.error, requestId: lock.requestId };
    }

    return {
      success: true,
      data: { ...folderInfo, documents: lock.documents },
      requestId: lock.requestId,
    };
  } catch (error) {
    console.error('Error generating initial documents:', error);
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al generar documentos',
    };
  }
}

/**
 * Generate admission documents for a case
 */
export async function generateAdmissionDocuments(caseId: string): Promise<{
  success: boolean;
  data?: GeneratedDocument[];
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.GENERAR_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para generar documentos',
      };
    }

    const rateLimitError = await checkGenerationRateLimit(user.id);
    if (rateLimitError) {
      return { success: false, error: rateLimitError };
    }

    const caseData = await fetchCaseForGeneration(caseId, tenantId);

    if (!caseData) {
      return { success: false, error: 'Caso no encontrado' };
    }

    // GD-M4 — visibilidad por fila. Sobre la fila ya cargada: no hace falta
    // una segunda consulta.
    await assertCaseAccessOnRow({ caseRow: caseData, user, tenantId });

    // Sin carpeta, se crea (resolveCaseFolder) en vez de rechazar la
    // generación. El layout guardado decide si se anida en 01-Generados.
    const carpeta = await resolveCaseFolder(caseId, tenantId);
    caseData.layoutVersion = carpeta.layoutVersion;
    const driveFolderId = carpeta.folderId;
    const lock = await runWithGenerationLock(
      { tenantId, caseId, kind: 'ADMISSION', userId: user.id },
      async (requestId) => {
        const result = await generateDocumentsForAdmission(
          asCaseWithRelations(caseData),
          driveFolderId,
        );
        await persistGeneratedDocuments(result, caseId, tenantId, {
          generatedById: user.id,
          generationRequestId: requestId,
        });
        return result;
      },
    );

    if (!lock.ok) {
      return { success: false, error: lock.error };
    }

    return { success: true, data: lock.documents };
  } catch (error) {
    console.error('Error generating admission documents:', error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'Error al generar documentos de admisión',
    };
  }
}

/**
 * Generate agreement documents for a case
 */
export async function generateAgreementDocuments(caseId: string): Promise<{
  success: boolean;
  data?: GeneratedDocument[];
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.GENERAR_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para generar documentos',
      };
    }

    const rateLimitError = await checkGenerationRateLimit(user.id);
    if (rateLimitError) {
      return { success: false, error: rateLimitError };
    }

    const caseData = await fetchCaseForGeneration(caseId, tenantId);

    if (!caseData) {
      return { success: false, error: 'Caso no encontrado' };
    }

    // GD-M4 — visibilidad por fila. Sobre la fila ya cargada: no hace falta
    // una segunda consulta.
    await assertCaseAccessOnRow({ caseRow: caseData, user, tenantId });

    // Sin carpeta, se crea (resolveCaseFolder) en vez de rechazar la
    // generación. El layout guardado decide si se anida en 01-Generados.
    const carpeta = await resolveCaseFolder(caseId, tenantId);
    caseData.layoutVersion = carpeta.layoutVersion;
    const driveFolderId = carpeta.folderId;
    const lock = await runWithGenerationLock(
      { tenantId, caseId, kind: 'AGREEMENT', userId: user.id },
      async (requestId) => {
        const result = await generateDocumentsForAgreement(
          asCaseWithRelations(caseData),
          driveFolderId,
        );
        await persistGeneratedDocuments(result, caseId, tenantId, {
          generatedById: user.id,
          generationRequestId: requestId,
        });
        return result;
      },
    );

    if (!lock.ok) {
      return { success: false, error: lock.error };
    }

    return { success: true, data: lock.documents };
  } catch (error) {
    console.error('Error generating agreement documents:', error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'Error al generar documentos de acuerdo',
    };
  }
}

/**
 * Generate failure (fracaso) documents for a case
 */
export async function generateFailureDocuments(
  caseId: string,
  failureType: string,
): Promise<{
  success: boolean;
  data?: GeneratedDocument[];
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.GENERAR_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para generar documentos',
      };
    }

    const rateLimitError = await checkGenerationRateLimit(user.id);
    if (rateLimitError) {
      return { success: false, error: rateLimitError };
    }

    const caseData = await fetchCaseForGeneration(caseId, tenantId);

    if (!caseData) {
      return { success: false, error: 'Caso no encontrado' };
    }

    // GD-M4 — visibilidad por fila. Sobre la fila ya cargada: no hace falta
    // una segunda consulta.
    await assertCaseAccessOnRow({ caseRow: caseData, user, tenantId });

    // Sin carpeta, se crea (resolveCaseFolder) en vez de rechazar la
    // generación. El layout guardado decide si se anida en 01-Generados.
    const carpeta = await resolveCaseFolder(caseId, tenantId);
    caseData.layoutVersion = carpeta.layoutVersion;
    const driveFolderId = carpeta.folderId;
    const lock = await runWithGenerationLock(
      { tenantId, caseId, kind: 'FAILURE', userId: user.id },
      async (requestId) => {
        const result = await generateDocumentsForFailure(
          asCaseWithRelations(caseData),
          driveFolderId,
          failureType,
        );
        await persistGeneratedDocuments(result, caseId, tenantId, {
          generatedById: user.id,
          generationRequestId: requestId,
        });
        return result;
      },
    );

    if (!lock.ok) {
      return { success: false, error: lock.error };
    }

    return { success: true, data: lock.documents };
  } catch (error) {
    console.error('Error generating failure documents:', error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'Error al generar documentos de fracaso',
    };
  }
}

/**
 * Get available failure types for document generation
 */
export async function getFailureTypes(): Promise<{
  success: boolean;
  data?: Array<{ id: string; name: string; description: string }>;
  error?: string;
}> {
  try {
    const { user } = await authenticateUser();

    if (!user.permissions.includes(P.VER_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para ver documentos',
      };
    }

    const { getFailureTypes: getTypes } = await import('./templates-config');
    return { success: true, data: getTypes() };
  } catch (error) {
    console.error('Error getting failure types:', error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'Error al obtener tipos de fracaso',
    };
  }
}

/**
 * Get document generation status for a case
 */
export async function getCaseDocumentStatus(caseId: string): Promise<{
  success: boolean;
  data?: {
    hasFolder: boolean;
    folderUrl?: string;
    generatedDocuments: number;
    lastGeneratedAt?: Date;
  };
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.VER_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para ver documentos',
      };
    }

    const caseData = await prisma.case.findUnique({
      where: { id: caseId, tenantId },
      select: {
        // GD-M4: las dos que pide el guard de visibilidad por fila.
        operatorId: true,
        debtorId: true,
        driveFolderId: true,
        documents: {
          where: { isGenerated: true },
          orderBy: { uploadDate: 'desc' },
          take: 1,
        },
        // Solo las revisiones vigentes: regenerar agrega una fila y deja la
        // anterior enlazada, pero sigue siendo un solo documento.
        _count: {
          select: {
            documents: {
              where: { isGenerated: true, supersededById: null },
            },
          },
        },
      },
    });

    if (!caseData) {
      return { success: false, error: 'Caso no encontrado' };
    }

    await assertCaseAccessOnRow({ caseRow: caseData, user, tenantId });

    const { googleDriveService } = await import('@/lib/google-drive');

    return {
      success: true,
      data: {
        hasFolder: !!caseData.driveFolderId,
        folderUrl: caseData.driveFolderId
          ? googleDriveService.getFolderUrl(caseData.driveFolderId)
          : undefined,
        generatedDocuments: caseData._count.documents,
        lastGeneratedAt: caseData.documents[0]?.uploadDate,
      },
    };
  } catch (error) {
    console.error('Error getting document status:', error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'Error al obtener estado de documentos',
    };
  }
}

/**
 * Polling del estado de las solicitudes de generación de un caso (P4).
 * Devuelve las últimas solicitudes (más reciente primero), scoped al tenant.
 */
export async function getGenerationRequestStatus(caseId: string): Promise<{
  success: boolean;
  data?: GenerationRequestSummary[];
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.VER_DOCUMENTOS)) {
      return {
        success: false,
        error: 'No tienes permisos para ver documentos',
      };
    }

    // GD-M4 — el estado de generacion de un expediente es informacion del
    // expediente: mismo alcance que verlo.
    await assertCaseAccess({ caseId, user, tenantId });

    const requests = await getGenerationRequests(tenantId, caseId);
    return { success: true, data: requests };
  } catch (error) {
    console.error('Error getting generation request status:', error);
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'Error al consultar el estado de generación',
    };
  }
}
