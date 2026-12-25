/**
 * Document Generation Service
 * Generates PDF documents from HTML templates and uploads to Google Drive
 */

import path from 'path';
import { googleDriveService, type ContextoDeCarpeta } from '@/lib/google-drive';
import { withRetry } from '@/lib/retry';
import { isRetryableDriveError } from '@/lib/drive-errors';
import { logger } from '@/lib/logger';
import { htmlToPdf, batchHtmlToPdf } from '@/lib/html-to-pdf';
import {
  aplicarImagenesPrivadas,
  resolverImagenesPrivadas,
  tiposRequeridos,
  type ImagenesPrivadas,
} from '@/lib/imagenes-privadas';
import { tenantSlugDelCaso } from './placeholders/tenant-slug';
import {
  mapCaseToPlaceholders,
  buildTemplateContext,
  type PlaceholderMap,
} from './placeholder-mapper';
import {
  templateVariants,
  jobKey,
  type TemplateVariant,
} from './template-variants';
import {
  prepareTemplate,
  variantDisplayName,
  SIN_VARIANTE,
  type ContextoDePlantilla,
} from './prepare-template';
import { fechaDeReferenciaDeVigencia } from './template-versions';
import {
  procedenciaConSalida,
  type ProcedenciaConSalida,
  type ProcedenciaDeEmision,
} from './emision';
import {
  getTemplatesForCaseCreation,
  getTemplatesForAdmission,
  getTemplatesForAgreement,
  getTemplatesForFailure,
  getTemplatePath,
  getTemplateAssetsBaseDir,
  type DocumentTemplate,
} from './templates-config';
import { generateAndUploadExcel } from './generate-excel';
import { resolveCaseFolder } from './case-folder';
import { mensajeDeDatosFaltantes } from './datos-faltantes';
import type { CaseWithRelations } from '../case/schemas';

/**
 * Los placeholders del expediente con las firmas de su centro ya resueltas.
 *
 * Va al principio de cada punto de entrada, antes de crear carpetas o de
 * convertir el primer documento: si al centro le falta una firma, la
 * generación no empieza (`ImagenPrivadaFaltanteError`). `imagenes` permite
 * reusar las que el llamador ya resolvió para no leerlas dos veces.
 */
async function placeholdersConFirmas(
  caseData: CaseWithRelations,
  imagenes?: ImagenesPrivadas,
): Promise<PlaceholderMap> {
  const firmas = imagenes ?? (await firmasDelCentro(caseData));
  return aplicarImagenesPrivadas(mapCaseToPlaceholders(caseData), firmas);
}

/**
 * Las firmas del centro dueño del expediente. `CaseWithRelations` no declara
 * `tenantId`, pero la fila de `Case` siempre lo trae (FK obligatoria).
 */
function firmasDelCentro(
  caseData: CaseWithRelations,
): Promise<ImagenesPrivadas> {
  const { tenantId } = caseData as { tenantId?: unknown };
  return resolverImagenesPrivadas(
    typeof tenantId === 'string' ? tenantId : '',
    tiposRequeridos(tenantSlugDelCaso(caseData)),
  );
}

/**
 * Lo que la Fase 1 necesita del expediente además de sus placeholders: el id
 * para los logs y la fecha que elige la versión de cada plantilla.
 */
function contextoDePlantilla(caseData: CaseWithRelations): ContextoDePlantilla {
  return {
    caseId: caseData.id,
    fechaVigencia: fechaDeReferenciaDeVigencia(caseData),
  };
}

/** Esta ruta sube PDF o, si `generatePdf` es falso, el HTML tal cual. */
function formatoPorMime(mimeType: string): 'pdf' | 'html' {
  return mimeType === 'application/pdf' ? 'pdf' : 'html';
}

/**
 * Result of document generation
 */
export interface GeneratedDocument {
  templateId: string;
  templateName: string;
  fileName: string;
  googleDriveId: string;
  googleDriveUrl: string;
  status: 'success' | 'error' | 'skipped';
  error?: string;
  /** Variables that were missing or empty */
  missingVariables?: string[];
  /** Coverage percentage */
  coveragePercentage?: number;
  /**
   * Nombre con el que mostrar este documento cuando la plantilla produjo
   * varios (un oficio por juzgado). `persistGeneratedDocuments` lo usa para
   * `Document.name`, que si no repetiría el nombre de la plantilla en las N
   * filas. Ausente = se usa `templateName`, el comportamiento de siempre.
   */
  displayName?: string;
  /**
   * Con qué plantilla, versión y datos se produjo, y la huella del archivo
   * subido. Solo en los `success` que salen de una plantilla;
   * `persistGeneratedDocuments` la registra con `registrarEmision`.
   */
  procedencia?: ProcedenciaConSalida;
}

/**
 * Document requirements by category
 * Defines which data must exist for each document type to generate
 */
const DOCUMENT_REQUIREMENTS: Record<
  string,
  {
    requiresCreditors?: boolean;
    requiresAssets?: boolean;
    requiresLegalProcesses?: boolean;
    requiresPaymentProposal?: boolean;
    minCoveragePercentage?: number;
    criticalVariables?: string[];
  }
> = {
  // Solicitud documents
  'solicitud-insolvencia': {
    requiresCreditors: true,
    minCoveragePercentage: 70,
    criticalVariables: ['NOMBRE_DEUDOR', 'CEDULA_DEUDOR', 'TOTAL_ACREENCIAS'],
  },
  'check-list': {
    minCoveragePercentage: 50,
  },
  // Edicto
  'edicto-emplazatorio': {
    requiresCreditors: true,
    criticalVariables: ['NOMBRE_DEUDOR', 'LISTA_ACREEDORES'],
  },
  // Acuerdo documents
  'acuerdo-pago': {
    requiresCreditors: true,
    requiresPaymentProposal: true,
    minCoveragePercentage: 80,
    criticalVariables: [
      'NOMBRE_DEUDOR',
      'CUADRO_CALIFICACION_GRADUACION',
      'PROYECCION_PAGOS',
    ],
  },
  'acuerdo-bilateral': {
    requiresCreditors: true,
    criticalVariables: ['NOMBRE_DEUDOR', 'NOMBRE_ACREEDOR_BILATERAL'],
  },
  // Fracaso documents
  'fracaso-tramite': {
    requiresCreditors: true,
    criticalVariables: [
      'NOMBRE_DEUDOR',
      'ACREEDOR_MAYORITARIO',
      'TOTAL_CAPITAL_ADEUDADO',
    ],
  },
  // Suspensión documents
  'suspension-juzgados': {
    requiresLegalProcesses: true,
    criticalVariables: ['NOMBRE_DEUDOR', 'TIPO_PROCESO', 'NOMBRE_DEMANDANTE'],
  },
  'suspension-garantia': {
    requiresLegalProcesses: true,
    criticalVariables: ['NOMBRE_DEUDOR', 'NOMBRE_DEMANDANTE'],
  },
  // Remisión
  'remision-juzgado': {
    criticalVariables: ['NOMBRE_DEUDOR', 'CEDULA_DEUDOR'],
  },
  'remision-resultado': {
    requiresLegalProcesses: true,
  },
};

/**
 * Validates if a document can be generated based on case data
 */
function validateDocumentRequirements(
  template: DocumentTemplate,
  caseData: CaseWithRelations,
  placeholders: Record<string, string>,
): { canGenerate: boolean; reason?: string; missingVariables?: string[] } {
  // Get template ID without extension for matching
  const templateKey = template.id.toLowerCase().replace(/[^a-z0-9-]/g, '-');

  // Find matching requirement
  const requirements = Object.entries(DOCUMENT_REQUIREMENTS).find(
    ([key]) =>
      templateKey.includes(key) ||
      template.name.toLowerCase().includes(key.replace(/-/g, ' ')),
  )?.[1];

  if (!requirements) {
    // No specific requirements, allow generation
    return { canGenerate: true };
  }

  const missingVariables: string[] = [];

  // Check creditor requirement
  if (requirements.requiresCreditors && caseData.debts.length === 0) {
    return {
      canGenerate: false,
      reason: 'Este documento requiere al menos un acreedor registrado',
      missingVariables: ['ACREEDORES'],
    };
  }

  // Check assets requirement
  if (requirements.requiresAssets && caseData.assets.length === 0) {
    return {
      canGenerate: false,
      reason: 'Este documento requiere al menos un bien registrado',
      missingVariables: ['BIENES'],
    };
  }

  // Check legal processes requirement
  if (
    requirements.requiresLegalProcesses &&
    (!caseData.legalProcesses || caseData.legalProcesses.length === 0)
  ) {
    return {
      canGenerate: false,
      reason: 'Este documento requiere al menos un proceso judicial registrado',
      missingVariables: ['PROCESOS_JUDICIALES'],
    };
  }

  // Check payment proposal requirement
  if (requirements.requiresPaymentProposal) {
    if (!caseData.paymentTermMonths || !caseData.monthlyPaymentAmount) {
      return {
        canGenerate: false,
        reason:
          'Este documento requiere una propuesta de pago definida (plazo y cuota mensual)',
        missingVariables: ['PROPUESTA_PAGO'],
      };
    }
  }

  // Check critical variables
  if (requirements.criticalVariables) {
    for (const variable of requirements.criticalVariables) {
      const value = placeholders[variable];
      if (
        !value ||
        value.trim() === '' ||
        value.includes('____') ||
        value === 'N/A'
      ) {
        missingVariables.push(variable);
      }
    }

    if (missingVariables.length > 0) {
      return {
        canGenerate: false,
        reason: `Faltan variables críticas: ${missingVariables.join(', ')}`,
        missingVariables,
      };
    }
  }

  return { canGenerate: true };
}

/**
 * Options for document generation
 */
export interface GenerationOptions {
  generatePdf?: boolean; // If false, saves as HTML
  generateDocx?: boolean; // If true, also generates DOCX
  uploadToGoogleDrive?: boolean;
  caseFolderId?: string; // Google Drive folder ID for the case
}

const defaultOptions: GenerationOptions = {
  generatePdf: true,
  generateDocx: false,
  uploadToGoogleDrive: true,
};

/** De qué caso y centro es una carpeta, para el log de duplicadas. */
function contextoDelCaso(caseData: CaseWithRelations): ContextoDeCarpeta {
  return {
    caseId: caseData.id,
    tenantId: (caseData as { tenantId?: string }).tenantId,
  };
}

/**
 * Create subfolder structure within case folder.
 * For layout v1, all generated documents are nested inside `01-Generados/`.
 */
async function createDocumentSubfolder(
  caseFolderId: string,
  folderPath: string[],
  layoutVersion: number = 0,
  cache?: Map<string, string>,
  contexto: ContextoDeCarpeta = {},
): Promise<string> {
  const effectivePath =
    layoutVersion >= 1 ? ['01-Generados', ...folderPath] : folderPath;

  if (effectivePath.length === 0) {
    return caseFolderId;
  }

  // Many templates share the same folderPath within a run; resolving the
  // hierarchy once per unique path avoids N redundant Drive round-trips.
  const cacheKey = `${caseFolderId}::${effectivePath.join('/')}`;
  const cached = cache?.get(cacheKey);
  if (cached) return cached;

  // Con reintento, como `/documents`. Antes un fallo aquí devolvía la carpeta
  // del caso: el documento se subía fuera de su subcarpeta y quedaba como
  // generado sin que nadie lo viera. Agotado el reintento, el documento es un
  // error visible. Un fallo no se guarda en la caché: el documento siguiente
  // vuelve a intentar la ruta.
  const ruta = effectivePath.join('/');
  try {
    const folderId = await withRetry(
      () =>
        googleDriveService.createFolderHierarchy(
          effectivePath,
          caseFolderId,
          contexto,
        ),
      { label: `subcarpeta:${ruta}`, isRetryable: isRetryableDriveError },
    );
    cache?.set(cacheKey, folderId);
    return folderId;
  } catch (error) {
    const motivo = error instanceof Error ? error.message : String(error);
    logger.warn(
      'No se pudo crear la subcarpeta de destino; el documento no se sube',
      { action: 'generate-documents', folderPath: ruta, reason: motivo },
    );
    throw new Error(
      `No se subió a Google Drive: no se pudo crear la subcarpeta ${ruta} (${motivo}).`,
      { cause: error },
    );
  }
}

/**
 * Generate a single document from template
 */
async function generateDocument(
  template: DocumentTemplate,
  caseData: CaseWithRelations,
  placeholders: Record<string, string>,
  caseFolderId: string,
  options: GenerationOptions & { skipValidation?: boolean },
  subfolderCache?: Map<string, string>,
): Promise<GeneratedDocument> {
  try {
    // Validate document requirements before generation
    if (!options.skipValidation) {
      const validation = validateDocumentRequirements(
        template,
        caseData,
        placeholders,
      );
      if (!validation.canGenerate) {
        return {
          templateId: template.id,
          templateName: template.name,
          fileName: '',
          googleDriveId: '',
          googleDriveUrl: '',
          status: 'skipped',
          error: validation.reason,
          missingVariables: validation.missingVariables,
        };
      }
    }

    // Misma Fase 1 compartida que usa `prepareDocument`. Esta ruta no tiene
    // variantes —regenera un documento suelto—, asi que pasa la variante
    // vacia y el resultado es identico al de antes.
    const coverage = await prepareTemplate(
      template,
      placeholders,
      buildTemplateContext(caseData),
      SIN_VARIANTE,
      contextoDePlantilla(caseData),
    );
    const { html: filledHtml, unresolved } = coverage;

    // C-3: un placeholder que el mapper no produce es un hueco silencioso en un
    // documento legal. Se bloquea la generación en vez de subir el PDF a Drive
    // con el campo en blanco.
    if (!options.skipValidation && unresolved.length > 0) {
      logger.error(
        'Generación bloqueada: la plantilla referencia variables que el mapper no produce',
        new Error('unresolved-placeholders'),
        {
          action: 'generate-documents',
          template: template.name,
          templateId: template.id,
          unresolved,
        },
      );
      return {
        templateId: template.id,
        templateName: template.name,
        fileName: '',
        googleDriveId: '',
        googleDriveUrl: '',
        status: 'error',
        error: mensajeDeDatosFaltantes(
          unresolved,
          placeholders,
          (resto) =>
            `No se generó: faltan datos para ${resto.length} campo(s) de la plantilla (${resto.slice(0, 5).join(', ')}${resto.length > 5 ? '…' : ''}). Complete la información del expediente y reintente.`,
        ),
        missingVariables: unresolved,
        coveragePercentage: coverage.coveragePercentage,
      };
    }

    if (coverage.coveragePercentage < 80) {
      logger.warn('Cobertura de placeholders baja', {
        action: 'generate-documents',
        template: template.name,
        coveragePercentage: coverage.coveragePercentage,
        missingVariables: coverage.missing,
        emptyVariables: coverage.empty,
      });
    }

    // Generate file name
    const baseFileName = `${caseData.caseNumber}_${template.name.replace(/\s+/g, '_')}`;
    const fileName = options.generatePdf
      ? `${baseFileName}.pdf`
      : `${baseFileName}.html`;

    // Generate PDF or keep as HTML
    let fileBuffer: Buffer;
    let mimeType: string;

    if (options.generatePdf) {
      const projectRoot = process.cwd();
      // Root-relative asset refs ("/CSS/...") resolve against the case-type
      // base dir; relative refs ("./", "../") against the template's own dir.
      const assetsBaseDir = path.join(
        projectRoot,
        getTemplateAssetsBaseDir(template),
      );
      const docDir = path.dirname(
        path.join(projectRoot, getTemplatePath(template)),
      );
      fileBuffer = await htmlToPdf(filledHtml, {}, assetsBaseDir, docDir);
      mimeType = 'application/pdf';
    } else {
      fileBuffer = Buffer.from(filledHtml, 'utf-8');
      mimeType = 'text/html';
    }

    // Upload to Google Drive if enabled
    let googleDriveId = '';
    let googleDriveUrl = '';

    // Si había que subirlo y no hay carpeta, el documento no está en Drive:
    // es un error, no un 'success' con URL vacía.
    if (options.uploadToGoogleDrive && !caseFolderId) {
      throw new Error(
        'No se subió a Google Drive: el caso no tiene carpeta en Drive.',
      );
    }

    if (options.uploadToGoogleDrive) {
      // Create subfolder if template has folder path
      const targetFolderId = await createDocumentSubfolder(
        caseFolderId,
        template.folderPath,
        (caseData as { layoutVersion?: number }).layoutVersion ?? 0,
        subfolderCache,
        contextoDelCaso(caseData),
      );

      googleDriveId = await withRetry(
        () =>
          googleDriveService.uploadFile(
            fileName,
            fileBuffer,
            mimeType,
            targetFolderId,
          ),
        { label: `upload:${fileName}`, isRetryable: isRetryableDriveError },
      );
      googleDriveUrl = googleDriveService.getFileUrl(googleDriveId);
    }

    return {
      templateId: template.id,
      templateName: template.name,
      fileName,
      googleDriveId,
      googleDriveUrl,
      status: 'success',
      coveragePercentage: coverage.coveragePercentage,
      missingVariables:
        coverage.missing.length > 0 ? coverage.missing : undefined,
      procedencia: procedenciaConSalida(
        coverage.procedencia,
        formatoPorMime(mimeType),
        fileBuffer,
      ),
    };
  } catch (error) {
    logger.error('Error generating document', error, {
      action: 'generate-documents',
      template: template.name,
      templateId: template.id,
    });
    return {
      templateId: template.id,
      templateName: template.name,
      fileName: '',
      googleDriveId: '',
      googleDriveUrl: '',
      status: 'error',
      error: error instanceof Error ? error.message : 'Error desconocido',
    };
  }
}

/** Resultado de la Fase 1 para una plantilla que sí llega a renderizarse. */
interface PreparedDocument {
  template: DocumentTemplate;
  /**
   * Clave unica del trabajo (plantilla + variante). La Fase 2 indexa los
   * buffers por esta clave y NO por `template.id`: una plantilla con variantes
   * produce varios documentos, y con `template.id` el segundo habria subido el
   * PDF del primero.
   */
  jobKey: string;
  /** Ver `GeneratedDocument.displayName`. */
  displayName?: string;
  html: string;
  fileName: string;
  coveragePercentage: number;
  missingVariables?: string[];
  procedencia: ProcedenciaDeEmision;
}

function isPreparedDocument(
  outcome: PreparedDocument | GeneratedDocument,
): outcome is PreparedDocument {
  return 'html' in outcome;
}

/**
 * Fase 1: validar requisitos, leer la plantilla y rellenar los placeholders.
 * No toca Chromium ni Drive — así una plantilla que falla acá (datos
 * incompletos, placeholder sin resolver) nunca llega a ocupar un navegador ni
 * una subida.
 */
async function prepareDocument(
  template: DocumentTemplate,
  caseData: CaseWithRelations,
  placeholders: Record<string, string>,
  extraContext: Record<string, unknown> | undefined,
  options: GenerationOptions & { skipValidation?: boolean },
  variant: TemplateVariant = { suffix: '', label: '', overlay: {} },
): Promise<PreparedDocument | GeneratedDocument> {
  // Con una sola variante el label es vacio y displayName queda indefinido:
  // las filas de Document siguen nombrandose con template.name igual que antes.
  const displayName = variant.label
    ? variantDisplayName(template, variant)
    : undefined;

  if (!options.skipValidation) {
    const validation = validateDocumentRequirements(
      template,
      caseData,
      placeholders,
    );
    if (!validation.canGenerate) {
      return {
        templateId: template.id,
        templateName: template.name,
        displayName,
        fileName: '',
        googleDriveId: '',
        googleDriveUrl: '',
        status: 'skipped',
        error: validation.reason,
        missingVariables: validation.missingVariables,
      };
    }
  }

  // Fase 1 compartida con la ruta manual de /documents: leer, aplicar el
  // overlay de la variante, renderizar y medir cobertura. Lo que NO comparte
  // es la politica de validacion de abajo, que en cada ruta es distinta.
  let prepared;
  try {
    prepared = await prepareTemplate(
      template,
      placeholders,
      extraContext,
      variant,
      contextoDePlantilla(caseData),
    );
  } catch (error) {
    return {
      templateId: template.id,
      templateName: template.name,
      displayName,
      fileName: '',
      googleDriveId: '',
      googleDriveUrl: '',
      status: 'error',
      error: error instanceof Error ? error.message : 'Error desconocido',
    };
  }

  const { html: filledHtml, unresolved } = prepared;

  // C-3: un placeholder que el mapper no produce es un hueco silencioso en un
  // documento legal. Se bloquea la generación en vez de subir el PDF a Drive
  // con el campo en blanco.
  if (!options.skipValidation && unresolved.length > 0) {
    logger.error(
      'Generación bloqueada: la plantilla referencia variables que el mapper no produce',
      new Error('unresolved-placeholders'),
      {
        action: 'generate-documents',
        template: template.name,
        templateId: template.id,
        unresolved,
      },
    );
    return {
      templateId: template.id,
      templateName: template.name,
      displayName,
      fileName: '',
      googleDriveId: '',
      googleDriveUrl: '',
      status: 'error',
      error: mensajeDeDatosFaltantes(
        unresolved,
        prepared.placeholders,
        (resto) =>
          `No se generó: faltan datos para ${resto.length} campo(s) de la plantilla (${resto.slice(0, 5).join(', ')}${resto.length > 5 ? '…' : ''}). Complete la información del expediente y reintente.`,
      ),
      missingVariables: unresolved,
      coveragePercentage: prepared.coveragePercentage,
    };
  }

  if (prepared.coveragePercentage < 80) {
    logger.warn('Cobertura de placeholders baja', {
      action: 'generate-documents',
      template: template.name,
      coveragePercentage: prepared.coveragePercentage,
      missingVariables: prepared.missing,
      emptyVariables: prepared.empty,
    });
  }

  // El sufijo evita que N documentos de la misma plantilla se sobreescriban
  // entre si en Drive. Con una sola variante es vacio, asi que el nombre no
  // cambia para ninguna plantilla existente.
  const baseFileName = `${caseData.caseNumber}_${template.name.replace(/\s+/g, '_')}${variant.suffix}`;
  const fileName = options.generatePdf
    ? `${baseFileName}.pdf`
    : `${baseFileName}.html`;

  return {
    template,
    jobKey: jobKey(template, variant),
    displayName,
    html: filledHtml,
    fileName,
    coveragePercentage: prepared.coveragePercentage,
    missingVariables:
      prepared.missing.length > 0 ? prepared.missing : undefined,
    procedencia: prepared.procedencia,
  };
}

/**
 * Fase 3: sube a Drive el buffer que produjo la Fase 2 (o el HTML plano si
 * `generatePdf` es falso) y arma el resultado final. Comparte
 * `subfolderCache` con el resto del lote para no repetir la resolución de
 * carpetas cuando varias plantillas comparten `folderPath`.
 */
async function uploadGeneratedDocument(
  prepared: PreparedDocument,
  fileBuffer: Buffer,
  mimeType: string,
  caseFolderId: string,
  layoutVersion: number,
  options: GenerationOptions,
  subfolderCache: Map<string, string>,
  contexto: ContextoDeCarpeta,
): Promise<GeneratedDocument> {
  try {
    let googleDriveId = '';
    let googleDriveUrl = '';

    // Si había que subirlo y no hay carpeta, el documento no está en Drive:
    // es un error, no un 'success' con URL vacía.
    if (options.uploadToGoogleDrive && !caseFolderId) {
      throw new Error(
        'No se subió a Google Drive: el caso no tiene carpeta en Drive.',
      );
    }

    if (options.uploadToGoogleDrive) {
      const targetFolderId = await createDocumentSubfolder(
        caseFolderId,
        prepared.template.folderPath,
        layoutVersion,
        subfolderCache,
        contexto,
      );

      googleDriveId = await withRetry(
        () =>
          googleDriveService.uploadFile(
            prepared.fileName,
            fileBuffer,
            mimeType,
            targetFolderId,
          ),
        {
          label: `upload:${prepared.fileName}`,
          isRetryable: isRetryableDriveError,
        },
      );
      googleDriveUrl = googleDriveService.getFileUrl(googleDriveId);
    }

    return {
      templateId: prepared.template.id,
      templateName: prepared.template.name,
      displayName: prepared.displayName,
      fileName: prepared.fileName,
      googleDriveId,
      googleDriveUrl,
      status: 'success',
      coveragePercentage: prepared.coveragePercentage,
      missingVariables: prepared.missingVariables,
      procedencia: procedenciaConSalida(
        prepared.procedencia,
        formatoPorMime(mimeType),
        fileBuffer,
      ),
    };
  } catch (error) {
    logger.error('Error generating document', error, {
      action: 'generate-documents',
      template: prepared.template.name,
      templateId: prepared.template.id,
    });
    return {
      templateId: prepared.template.id,
      templateName: prepared.template.name,
      displayName: prepared.displayName,
      fileName: '',
      googleDriveId: '',
      googleDriveUrl: '',
      status: 'error',
      error: error instanceof Error ? error.message : 'Error desconocido',
    };
  }
}

/**
 * Corre un lote de plantillas en 3 fases (P1 de la auditoría de documentos,
 * docs/AUDITORIA_MODULO_GENERACION_2026-07.md): 1) validar + rellenar HTML,
 * 2) convertir a PDF con `batchHtmlToPdf` (un solo Chromium para todo el
 * lote), 3) subir a Drive. Antes, cada documento lanzaba y cerraba su propio
 * navegador (`generateDocument` → `htmlToPdf`) — el mismo patrón que
 * `batchGenerateDocuments` (features/document/actions.ts) ya usa para la
 * ruta manual de /documents.
 *
 * El orden del array de salida coincide con `templates` de entrada (cada
 * plantilla llena su propia posición, sin importar en qué fase termine).
 */
async function generateFromTemplates(
  templates: DocumentTemplate[],
  caseData: CaseWithRelations,
  caseFolderId: string,
  options: GenerationOptions,
  imagenes?: ImagenesPrivadas,
): Promise<GeneratedDocument[]> {
  const placeholders = await placeholdersConFirmas(caseData, imagenes);
  const extraContext = buildTemplateContext(caseData);
  const subfolderCache = new Map<string, string>();
  const layoutVersion =
    (caseData as { layoutVersion?: number }).layoutVersion ?? 0;

  // Una plantilla puede producir varios documentos: el oficio de suspension
  // sale uno por juzgado distinto del caso. Se expande a trabajos ANTES de la
  // Fase 1 para que las tres fases cuenten lo mismo.
  const jobs = templates.flatMap((template) =>
    templateVariants(template, caseData).map((variant) => ({
      template,
      variant,
    })),
  );

  const results: GeneratedDocument[] = new Array(jobs.length);
  const prepared: Array<PreparedDocument & { index: number }> = [];

  // Fase 1
  for (let i = 0; i < jobs.length; i++) {
    const outcome = await prepareDocument(
      jobs[i].template,
      caseData,
      placeholders,
      extraContext,
      options,
      jobs[i].variant,
    );
    if (isPreparedDocument(outcome)) {
      prepared.push({ ...outcome, index: i });
    } else {
      results[i] = outcome;
    }
  }

  // Fase 2: un solo navegador para todo el lote que pasó la Fase 1.
  const projectRoot = process.cwd();
  const buffers = new Map<string, { buffer: Buffer; mimeType: string }>();
  /** jobKey -> motivo, para los PDFs que `batchHtmlToPdf` no pudo generar. */
  const motivosDeFallo = new Map<string, string>();

  if (options.generatePdf) {
    if (prepared.length > 0) {
      const htmlInputs = prepared.map((p) => ({
        html: p.html,
        filename: `${p.jobKey}.html`,
        assetsBaseDir: path.join(
          projectRoot,
          getTemplateAssetsBaseDir(p.template),
        ),
        docDir: path.dirname(
          path.join(projectRoot, getTemplatePath(p.template)),
        ),
      }));
      const pdfResults = await batchHtmlToPdf(htmlInputs);
      for (const r of pdfResults.ok) {
        buffers.set(r.filename.replace(/\.pdf$/, ''), {
          buffer: r.buffer,
          mimeType: 'application/pdf',
        });
      }
      // El motivo de cada fallo, indexado por jobKey, para que la Fase 3
      // pueda decir qué pasó en vez de un 'Error al generar el PDF' a secas.
      for (const f of pdfResults.failed) {
        motivosDeFallo.set(f.filename.replace(/\.html$/, ''), f.reason);
      }
    }
  } else {
    for (const p of prepared) {
      buffers.set(p.jobKey, {
        buffer: Buffer.from(p.html, 'utf-8'),
        mimeType: 'text/html',
      });
    }
  }

  // Fase 3
  for (const p of prepared) {
    const generated = buffers.get(p.jobKey);
    if (!generated) {
      // `batchHtmlToPdf` siguió con el resto del lote a propósito, y ahora
      // además dice por qué se cayó esta plantilla. Antes el operador veía
      // 'Error al generar el PDF' sin nada más y el motivo quedaba solo en la
      // consola del servidor.
      const motivo = motivosDeFallo.get(p.jobKey);
      results[p.index] = {
        templateId: p.template.id,
        templateName: p.template.name,
        fileName: p.fileName,
        googleDriveId: '',
        googleDriveUrl: '',
        status: 'error',
        error: motivo
          ? `Error al generar el PDF: ${motivo}`
          : 'Error al generar el PDF',
        coveragePercentage: p.coveragePercentage,
        missingVariables: p.missingVariables,
      };
      continue;
    }

    results[p.index] = await uploadGeneratedDocument(
      p,
      generated.buffer,
      generated.mimeType,
      caseFolderId,
      layoutVersion,
      options,
      subfolderCache,
      contextoDelCaso(caseData),
    );
  }

  return results;
}

/**
 * Generate all documents for a new case (on case creation)
 */
export async function generateDocumentsForNewCase(
  caseData: CaseWithRelations,
  options: GenerationOptions = {},
  tenantId?: string,
): Promise<{
  caseFolderId: string;
  caseFolderUrl: string;
  documents: GeneratedDocument[];
}> {
  const mergedOptions = { ...defaultOptions, ...options };
  const caseType =
    (caseData.type as 'INSOLVENCY' | 'CONCILIATION' | 'SUPPORT_AGREEMENT') ||
    'INSOLVENCY';
  const templates = getTemplatesForCaseCreation(caseType);

  // Las firmas se resuelven antes de crear la carpeta: sin ellas no se genera
  // nada y no debe quedar una carpeta vacía en Drive.
  const imagenes = await firmasDelCentro(caseData);

  // La carpeta del caso la decide resolveCaseFolder: la guardada si ya tiene
  // (los adjuntos del alta pueden haberla creado antes), o la v1 nueva, que
  // queda guardada con su layoutVersion. Antes se recalculaba aquí con el año
  // y el apellido del momento y el job la guardaba encima de la que hubiera.
  let caseFolderId = mergedOptions.caseFolderId || '';
  let caseFolderUrl = '';

  if (mergedOptions.uploadToGoogleDrive && !caseFolderId) {
    if (!tenantId) {
      throw new Error('Falta el tenant para resolver la carpeta del caso');
    }
    const carpeta = await resolveCaseFolder(caseData.id, tenantId);
    caseFolderId = carpeta.folderId;
    caseFolderUrl = googleDriveService.getFolderUrl(caseFolderId);
    // createDocumentSubfolder anida en 01-Generados según el layout GUARDADO:
    // un caso v0 conserva su estructura.
    (caseData as { layoutVersion?: number }).layoutVersion =
      carpeta.layoutVersion;
  }

  const documents = await generateFromTemplates(
    templates,
    caseData,
    caseFolderId,
    mergedOptions,
    imagenes,
  );

  // Generate consolidated Excel and upload
  if (mergedOptions.uploadToGoogleDrive && caseFolderId) {
    try {
      const excelResult = await generateAndUploadExcel(caseData, caseFolderId);
      documents.push({
        templateId: 'consolidado-excel',
        templateName: 'Consolidado Excel',
        fileName: excelResult.fileName,
        googleDriveId: excelResult.googleDriveId,
        googleDriveUrl: excelResult.googleDriveUrl,
        status: 'success',
      });
    } catch (error) {
      logger.error('Error generating consolidated Excel', error, {
        action: 'generate-documents',
      });
      documents.push({
        templateId: 'consolidado-excel',
        templateName: 'Consolidado Excel',
        fileName: 'Consolidado.xlsx',
        googleDriveId: '',
        googleDriveUrl: '',
        status: 'error',
        error: error instanceof Error ? error.message : 'Error generando Excel',
      });
    }
  }

  return {
    caseFolderId,
    caseFolderUrl,
    documents,
  };
}

/**
 * Generate admission documents (when case is admitted)
 */
export async function generateDocumentsForAdmission(
  caseData: CaseWithRelations,
  caseFolderId: string,
  options: GenerationOptions = {},
): Promise<GeneratedDocument[]> {
  const mergedOptions = { ...defaultOptions, ...options, caseFolderId };
  const caseType =
    (caseData.type as 'INSOLVENCY' | 'CONCILIATION' | 'SUPPORT_AGREEMENT') ||
    'INSOLVENCY';
  const templates = getTemplatesForAdmission(caseType);
  return generateFromTemplates(
    templates,
    caseData,
    caseFolderId,
    mergedOptions,
  );
}

/**
 * Generate agreement documents (when agreement is reached)
 */
export async function generateDocumentsForAgreement(
  caseData: CaseWithRelations,
  caseFolderId: string,
  options: GenerationOptions = {},
): Promise<GeneratedDocument[]> {
  const mergedOptions = { ...defaultOptions, ...options, caseFolderId };
  const caseType =
    (caseData.type as 'INSOLVENCY' | 'CONCILIATION' | 'SUPPORT_AGREEMENT') ||
    'INSOLVENCY';
  const templates = getTemplatesForAgreement(caseType);
  return generateFromTemplates(
    templates,
    caseData,
    caseFolderId,
    mergedOptions,
  );
}

/**
 * Generate failure (fracaso) documents based on failure type
 */
export async function generateDocumentsForFailure(
  caseData: CaseWithRelations,
  caseFolderId: string,
  failureType: string,
  options: GenerationOptions = {},
): Promise<GeneratedDocument[]> {
  const mergedOptions = { ...defaultOptions, ...options, caseFolderId };
  const caseType =
    (caseData.type as 'INSOLVENCY' | 'CONCILIATION' | 'SUPPORT_AGREEMENT') ||
    'INSOLVENCY';
  const templates = getTemplatesForFailure(failureType, caseType);

  if (templates.length === 0) {
    logger.warn('No templates found for failure type', {
      action: 'generate-documents',
      failureType,
    });
    return [];
  }

  return generateFromTemplates(
    templates,
    caseData,
    caseFolderId,
    mergedOptions,
  );
}

/**
 * Regenerate a specific document
 */
export async function regenerateDocument(
  caseData: CaseWithRelations,
  templateId: string,
  caseFolderId: string,
  options: GenerationOptions = {},
): Promise<GeneratedDocument> {
  const { getTemplateById } = await import('./templates-config');
  const template = getTemplateById(templateId);

  if (!template) {
    return {
      templateId,
      templateName: 'Unknown',
      fileName: '',
      googleDriveId: '',
      googleDriveUrl: '',
      status: 'error',
      error: `Plantilla no encontrada: ${templateId}`,
    };
  }

  const mergedOptions = { ...defaultOptions, ...options, caseFolderId };
  const placeholders = await placeholdersConFirmas(caseData);

  return generateDocument(
    template,
    caseData,
    placeholders,
    caseFolderId,
    mergedOptions,
  );
}

/**
 * Generate batch of specific documents
 */
export async function generateSpecificDocuments(
  caseData: CaseWithRelations,
  templateIds: string[],
  caseFolderId: string,
  options: GenerationOptions = {},
): Promise<GeneratedDocument[]> {
  const { getTemplateById } = await import('./templates-config');
  const mergedOptions = { ...defaultOptions, ...options, caseFolderId };
  const placeholders = await placeholdersConFirmas(caseData);
  const subfolderCache = new Map<string, string>();
  const documents: GeneratedDocument[] = [];

  for (const templateId of templateIds) {
    const template = getTemplateById(templateId);

    if (!template) {
      documents.push({
        templateId,
        templateName: 'Unknown',
        fileName: '',
        googleDriveId: '',
        googleDriveUrl: '',
        status: 'error',
        error: `Plantilla no encontrada: ${templateId}`,
      });
      continue;
    }

    const result = await generateDocument(
      template,
      caseData,
      placeholders,
      caseFolderId,
      mergedOptions,
      subfolderCache,
    );
    documents.push(result);
  }

  return documents;
}

/**
 * Preview document without uploading (returns HTML or PDF buffer)
 */
export async function previewDocument(
  caseData: CaseWithRelations,
  templateId: string,
  format: 'html' | 'pdf' = 'html',
): Promise<{ content: string | Buffer; mimeType: string }> {
  const { getTemplateById } = await import('./templates-config');
  const template = getTemplateById(templateId);

  if (!template) {
    throw new Error(`Plantilla no encontrada: ${templateId}`);
  }

  // Misma Fase 1 compartida. Sin variantes: se previsualiza un documento.
  const placeholders = await placeholdersConFirmas(caseData);
  const { html: filledHtml, unresolved } = await prepareTemplate(
    template,
    placeholders,
    buildTemplateContext(caseData),
    SIN_VARIANTE,
    contextoDePlantilla(caseData),
  );

  // C-3: mismo bloqueo que en la generación por lotes — regenerar no puede
  // ser la puerta por la que sale un documento con huecos.
  if (unresolved.length > 0) {
    throw new Error(
      mensajeDeDatosFaltantes(
        unresolved,
        placeholders,
        (resto) =>
          `No se puede regenerar "${template.name}": faltan datos para ${resto.length} campo(s) (${resto.slice(0, 5).join(', ')}${resto.length > 5 ? '…' : ''}).`,
      ),
    );
  }

  if (format === 'pdf') {
    const projectRoot = process.cwd();
    const assetsBaseDir = path.join(
      projectRoot,
      getTemplateAssetsBaseDir(template),
    );
    const docDir = path.dirname(
      path.join(projectRoot, getTemplatePath(template)),
    );
    const pdfBuffer = await htmlToPdf(filledHtml, {}, assetsBaseDir, docDir);
    return { content: pdfBuffer, mimeType: 'application/pdf' };
  }

  return { content: filledHtml, mimeType: 'text/html' };
}
