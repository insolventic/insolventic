/**
 * Fase 1 de la generación de documentos, compartida por las dos rutas.
 *
 * Había dos implementaciones del mismo trabajo, en archivos distintos:
 *
 *   - la automática, `generateFromTemplates` → `prepareDocument`
 *     (creación del caso, admisión, acuerdo, fracaso);
 *   - la manual de `/documents`, `batchGenerateDocuments`, con su propio
 *     ciclo de 3 fases.
 *
 * No era duplicación accidental: las Fases 2 y 3 difieren por razones
 * legítimas (la manual produce DOCX además de PDF, sube con otro método y
 * persiste fila por fila en vez de en lote). Pero la Fase 1 —leer la
 * plantilla, aplicar el overlay de la variante, renderizar y medir cobertura—
 * es idéntica, y estaba escrita dos veces. Se notó al agregar el oficio por
 * juzgado: el mismo cambio hubo que hacerlo en los dos lugares, incluido el
 * string del nombre a mostrar.
 *
 * Lo que este módulo NO comparte, a propósito: **la política de validación**.
 * La ruta automática corta por `validateDocumentRequirements` y por el gate de
 * placeholders sin resolver; la manual corta por `collectMissingData`. Son
 * criterios distintos, cada uno con su mensaje y su estado de salida, y
 * unificarlos sería cambiar el comportamiento de las dos rutas en un refactor
 * que no debería cambiar nada. Cada llamador conserva el suyo y recibe de acá
 * lo que necesita para aplicarlo (`unresolved`, `placeholders`, `htmlContent`).
 *
 * Es un archivo sin `'use server'`, como `persistence.ts` o
 * `generation-request.ts`: lo importan una server action y un módulo normal.
 */

import path from 'path';
import { promises as fs } from 'fs';

import { logger } from '@/lib/logger';

import { datosDeEmision } from './datos-de-emision';
import type { ProcedenciaDeEmision } from './emision';
import { huellaDeContenido, huellaDePresentacion } from './huella-plantilla';
import {
  renderDocumentHtml,
  validatePlaceholderCoverage,
} from './placeholder-mapper';
import {
  getTemplateAssetsBaseDir,
  getTemplatePath,
  type DocumentTemplate,
} from './templates-config';
import type { TemplateVariant } from './template-variants';
import { versionDePlantilla } from './template-versions';

/**
 * La variante vacía: una plantilla que produce un solo documento.
 *
 * La usan las rutas que no manejan variantes (regenerar un documento suelto),
 * para no tener que escribir el literal en cada llamada.
 */
export const SIN_VARIANTE: TemplateVariant = {
  suffix: '',
  label: '',
  overlay: {},
};

/** Lo que la Fase 1 deja listo para la Fase 2. */
export interface PreparedTemplate {
  /** La plantilla sin rellenar, que `collectMissingData` necesita. */
  htmlContent: string;
  /** La plantilla ya rellenada. */
  html: string;
  /** Placeholders del caso con el overlay de la variante ya aplicado. */
  placeholders: Record<string, string>;
  /** Claves que la plantilla referencia y el mapper no produjo. */
  unresolved: string[];
  coveragePercentage: number;
  /** Claves que la plantilla usa y el mapper no produjo. */
  missing: string[];
  /** Claves que el mapper produjo, pero vacías. */
  empty: string[];
  /**
   * De dónde sale el documento: plantilla, variante, versión elegida por la
   * fecha de vigencia, huellas del contenido y de la presentación
   * (`huella-plantilla.ts`) y los datos que recibió el render
   * (`datos-de-emision.ts`). Cada ruta le agrega la huella del archivo que
   * produce y lo registra con `registrarEmision` (`emision.ts`).
   */
  procedencia: ProcedenciaDeEmision;
}

/**
 * Directorios contra los que se resuelven los assets de una plantilla: los
 * mismos que reciben `htmlToPdf` / `inlineAssets` en las dos rutas.
 */
export function directoriosDeAssets(template: DocumentTemplate): {
  assetsBaseDir: string;
  docDir: string;
} {
  const raiz = process.cwd();
  return {
    assetsBaseDir: path.join(raiz, getTemplateAssetsBaseDir(template)),
    docDir: path.dirname(path.join(raiz, getTemplatePath(template))),
  };
}

/**
 * Nombre con el que mostrar un documento cuando su plantilla produjo varios.
 *
 * Único lugar donde se arma. Antes se construía en las dos rutas por separado,
 * así que el formato podía divergir sin que nada avisara.
 */
export function variantDisplayName(
  template: DocumentTemplate,
  variant: TemplateVariant,
): string {
  return variant.label ? `${template.name} — ${variant.label}` : template.name;
}

/** Datos del expediente que la Fase 1 necesita además de los placeholders. */
export interface ContextoDePlantilla {
  /** Para ubicar un fallo de lectura en los logs. */
  caseId?: string;
  /**
   * Fecha (`YYYY-MM-DD`) que elige la versión de la plantilla: la de
   * `fechaDeReferenciaDeVigencia(caso)`. Obligatoria a propósito: una ruta
   * que la olvidara generaría con la versión de hoy sin avisar, que es lo que
   * el registro de versiones existe para evitar. Quien de verdad quiera la de
   * hoy la pide: `fechaDeReferenciaDeVigencia({})`.
   */
  fechaVigencia: string;
}

/**
 * La plantilla no se pudo leer del disco.
 *
 * Conserva lo que hace falta para diagnosticar sin reproducir: el código del
 * sistema (`ENOENT` cuando el archivo no está en el bundle o el disco), la
 * ruta relativa que se intentó, la plantilla y el expediente. El mensaje es el
 * que llega a la UI, así que nombra la plantilla y dice qué hacer.
 */
export class PlantillaNoDisponibleError extends Error {
  readonly code: string | undefined;
  readonly templatePath: string;
  readonly templateId: string;
  readonly caseId: string | undefined;

  constructor(
    template: DocumentTemplate,
    templatePath: string,
    code: string | undefined,
    caseId: string | undefined,
    cause: unknown,
  ) {
    const motivo =
      code === 'ENOENT'
        ? 'no está disponible en el servidor'
        : 'no se pudo leer en el servidor';
    super(
      `La plantilla "${template.name}" ${motivo} (${templatePath}${code ? `, ${code}` : ''}). ` +
        'El documento no se generó; avise al administrador del sistema.',
      { cause },
    );
    this.name = 'PlantillaNoDisponibleError';
    this.code = code;
    this.templatePath = templatePath;
    this.templateId = template.id;
    this.caseId = caseId;
  }
}

function codigoDeError(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Lee la plantilla del disco.
 *
 * Las dos rutas resolvían la misma ruta de la misma forma
 * (`path.join(process.cwd(), getTemplatePath(template))`), una con un helper
 * privado y la otra a mano.
 *
 * En Vercel la ruta solo existe porque `next.config.ts` incluye `templates/`
 * en el bundle (`outputFileTracingIncludes`): @vercel/nft no sigue una ruta
 * armada en runtime. Un `ENOENT` acá en producción casi siempre es eso.
 */
export async function readTemplateFile(
  template: DocumentTemplate,
  contexto: Pick<Partial<ContextoDePlantilla>, 'caseId'> = {},
): Promise<string> {
  const templatePath = getTemplatePath(template);
  const resolvedPath = path.join(process.cwd(), templatePath);
  try {
    return await fs.readFile(resolvedPath, 'utf-8');
  } catch (error) {
    const code = codigoDeError(error);
    logger.error('Error reading template', error, {
      action: 'prepare-template',
      code,
      templatePath,
      resolvedPath,
      templateId: template.id,
      templateName: template.name,
      caseId: contexto.caseId,
    });
    throw new PlantillaNoDisponibleError(
      template,
      templatePath,
      code,
      contexto.caseId,
      error,
    );
  }
}

/**
 * Fase 1: leer, aplicar el overlay de la variante, renderizar y medir.
 *
 * No valida ni decide si el documento sigue adelante: eso es política de cada
 * ruta. Tampoco atrapa el error de lectura — el llamador ya tiene su propio
 * manejo, con su propio formato de resultado.
 *
 * El overlay se aplica ANTES de medir cobertura y de renderizar, para que las
 * dos cosas vean exactamente el mismo contexto que el documento final. Es lo
 * que hace que el oficio N vaya dirigido al juzgado N y no siempre al primero.
 */
export async function prepareTemplate(
  template: DocumentTemplate,
  placeholders: Record<string, string>,
  extraContext: Record<string, unknown> | undefined,
  variant: TemplateVariant,
  contexto: ContextoDePlantilla,
): Promise<PreparedTemplate> {
  // La versión vigente para el expediente decide qué archivo se lee. Mientras
  // una plantilla no tenga más de una versión, es su archivo de siempre.
  const vigenciaFecha = contexto.fechaVigencia;
  const version = versionDePlantilla(template, vigenciaFecha);
  const plantillaVigente =
    version.archivo === template.fileName
      ? template
      : { ...template, fileName: version.archivo };
  const htmlContent = await readTemplateFile(plantillaVigente, contexto);

  const variantPlaceholders =
    Object.keys(variant.overlay).length > 0
      ? { ...placeholders, ...variant.overlay }
      : placeholders;

  const coverage = validatePlaceholderCoverage(
    htmlContent,
    variantPlaceholders,
  );
  const { html, unresolved } = renderDocumentHtml(
    htmlContent,
    variantPlaceholders,
    extraContext,
  );

  return {
    htmlContent,
    html,
    placeholders: variantPlaceholders,
    unresolved,
    coveragePercentage: coverage.coveragePercentage,
    missing: coverage.missing,
    empty: coverage.empty,
    procedencia: procedenciaDeEmision(
      plantillaVigente,
      htmlContent,
      variant,
      version.version,
      vigenciaFecha,
      datosDeEmision({
        placeholders: variantPlaceholders,
        contexto: extraContext,
      }),
    ),
  };
}

function procedenciaDeEmision(
  template: DocumentTemplate,
  htmlContent: string,
  variant: TemplateVariant,
  templateVersion: string,
  vigenciaFecha: string,
  datos: ProcedenciaDeEmision['datos'],
): ProcedenciaDeEmision {
  const huellas = huellasDePlantilla(template, htmlContent);
  return {
    templateKey: template.id,
    variantKey: variant.suffix,
    templateVersion,
    vigenciaFecha,
    templateContentSha256: huellas.contenido,
    templatePresentationSha256: huellas.presentacion,
    datos,
  };
}

/** Huellas de contenido y presentación de la plantilla leída. */
export function huellasDePlantilla(
  template: DocumentTemplate,
  htmlContent: string,
): { contenido: string; presentacion: string } {
  const { assetsBaseDir, docDir } = directoriosDeAssets(template);
  return {
    contenido: huellaDeContenido(htmlContent),
    presentacion: huellaDePresentacion(htmlContent, assetsBaseDir, docDir),
  };
}
