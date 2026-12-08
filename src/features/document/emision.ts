/**
 * Registro de emisión: la fila `Document` de un documento generado, con su
 * procedencia, y la cadena de revisiones.
 *
 * Cierra las brechas P0 de docs/DIAGNOSTICO_PLANTILLAS_EDITABLES.md §5:
 *  - cada documento guarda con qué plantilla, versión, huellas, deploy, datos
 *    y usuario se produjo;
 *  - **un documento emitido nunca se sobrescribe**: regenerar crea una fila
 *    nueva y la anterior queda enlazada (`supersededById`) y accesible, con su
 *    PDF en Drive.
 *
 * Las tres rutas de generación pasan por `registrarEmision`: la automática
 * (`persistGeneratedDocuments`), el lote de /documents y la regeneración de un
 * documento suelto. Antes cada una escribía su fila a su manera, y la de
 * regenerar pisaba la existente.
 *
 * UNA SOLA REVISIÓN VIGENTE, GARANTIZADA POR LA BASE
 * ==================================================
 * `Document.currentKey` vale `"{caseId}:{templateKey}:{variantKey}:{formato}"`
 * mientras la fila es la vigente y NULL cuando otra la reemplaza, con un
 * índice único: el mismo patrón que `DocumentGenerationRequest.activeKey`
 * (docs/DECISIONES.md §Iteración 2), sin locks externos. Dos regeneraciones
 * simultáneas no pueden dejar dos vigentes: la segunda choca con el índice,
 * se reintenta y queda encadenada detrás de la primera.
 *
 * Archivo sin `'use server'`: lo importan módulos normales y server actions.
 */

import { Prisma } from '@prisma/client';

import prisma from '@/lib/prisma';
import { incluyendoPapelera } from '@/lib/papelera';

import { commitDelDeploy, sha256 } from './huella-plantilla';
import { comprimirDatos, type DatosDeEmision } from './datos-de-emision';

/** Formato del archivo subido. */
export type FormatoDeSalida = 'pdf' | 'docx' | 'html';

/**
 * Valores de `Document.provenance`.
 *
 * Un generado con `provenance` NULL es equivalente a `LEGACY`: lo escribió el
 * código anterior durante el deploy, entre la migración (que corre en el
 * build) y la activación del código nuevo, después del backfill. Tampoco
 * tiene `currentKey`, así que nunca entra en una cadena. Quien lea la
 * procedencia lo trata como `LEGACY`.
 */
export const PROCEDENCIA = {
  /** Generado con el registro de emisión: procedencia completa. */
  REGISTRADA: 'REGISTRADA',
  /** Generado antes de que existiera el registro. No se infiere nada. */
  LEGACY: 'LEGACY',
  /**
   * Generado por código, sin plantilla HTML (el consolidado en Excel). Tiene
   * deploy, usuario y solicitud, pero no plantilla ni versión.
   */
  SIN_PLANTILLA: 'SIN_PLANTILLA',
} as const;

/**
 * Lo que la Fase 1 sabe de un documento: qué plantilla y qué datos. La salida
 * (formato y huella del archivo) se agrega al subirlo.
 */
export interface ProcedenciaDeEmision {
  templateKey: string;
  /** Sufijo de la variante; '' si la plantilla produce un solo documento. */
  variantKey: string;
  templateVersion: string;
  vigenciaFecha: string;
  templateContentSha256: string;
  templatePresentationSha256: string;
  /** Datos con que se renderizó. Ver `datos-de-emision.ts`. */
  datos: DatosDeEmision;
}

/** La procedencia completa de un archivo ya generado. */
export interface ProcedenciaConSalida extends ProcedenciaDeEmision {
  outputFormat: FormatoDeSalida;
  outputSha256: string;
}

/** La procedencia de la Fase 1 con el formato y la huella del archivo. */
export function procedenciaConSalida(
  procedencia: ProcedenciaDeEmision,
  outputFormat: FormatoDeSalida,
  archivo: Uint8Array,
): ProcedenciaConSalida {
  return { ...procedencia, outputFormat, outputSha256: sha256(archivo) };
}

/** Los campos de la fila `Document` que no son procedencia. */
export interface FilaDeDocumento {
  name: string;
  type: string;
  status: string;
  url: string;
  googleDriveId: string;
  fileName: string;
  mimeType: string;
  section?: string | null;
}

/** Quién y en el marco de qué solicitud se generó. */
export interface ContextoDeEmision {
  generatedById?: string | null;
  generationRequestId?: string | null;
}

/** La clave de revisión vigente de un documento. */
export function claveVigente(
  caseId: string,
  templateKey: string,
  variantKey: string,
  formato: FormatoDeSalida,
): string {
  return `${caseId}:${templateKey}:${variantKey}:${formato}`;
}

/**
 * Reintentos ante el choque con un índice único de la emisión. Con N
 * emisiones simultáneas del mismo documento, la última puede necesitar N−1:
 * 5 cubre el lote, el cambio de fase y el job inicial solapados con margen.
 */
const MAX_INTENTOS = 5;

/** Espera antes de reintentar, con jitter para que los choques no se repitan. */
function esperaAntesDeReintentar(intento: number): Promise<void> {
  const ms = 20 * intento + Math.floor(Math.random() * 30);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Los índices únicos que una emisión concurrente puede pisar: la revisión
 * vigente (`current_key`) y los datos de la emisión (`caseId`, `sha256`). Un
 * choque con cualquier otro no se resuelve reintentando.
 */
const INDICES_REINTENTABLES = ['current_key', 'currentKey', 'sha256'];

function esChoqueReintentable(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  ) {
    return false;
  }
  // Prisma informa los campos (`['current_key']`) o el nombre del índice. Sin
  // esa información no se puede descartar que sea el de `currentKey`.
  const target = error.meta?.target;
  if (target === undefined || target === null) return true;
  const campos = Array.isArray(target) ? target.map(String) : [String(target)];
  return campos.some((campo) =>
    INDICES_REINTENTABLES.some((indice) => campo.includes(indice)),
  );
}

/**
 * El caso no existe en el centro que registra. Es una precondición de los
 * llamadores, que cargan el caso acotado por centro; si se rompe, se falla
 * antes de escribir nada.
 */
export class CasoFueraDelCentroError extends Error {
  constructor(readonly caseId: string) {
    super(`El caso ${caseId} no pertenece al centro que registra la emisión`);
    this.name = 'CasoFueraDelCentroError';
  }
}

export interface EmisionRegistrada {
  documentId: string;
  /** La revisión que esta reemplazó, o null si es la primera. */
  anteriorId: string | null;
}

/**
 * Registra un documento generado con su procedencia y lo deja como revisión
 * vigente. Si había una vigente para el mismo documento (plantilla, variante y
 * formato del mismo caso), queda reemplazada: pierde `currentKey` y apunta a la
 * nueva por `supersededById`. No se modifica nada más de ella.
 *
 * Todo ocurre en una transacción: la fila nueva, el enlace y los datos de la
 * emisión se guardan juntos o no se guarda nada. Las filas LEGACY no tienen
 * `currentKey`, así que nunca se encadenan: la primera emisión registrada de un
 * documento abre su cadena y la legacy queda como estaba.
 *
 * Antes de escribir comprueba que el caso sea del centro (`tenantId`): sin
 * eso, un llamador equivocado podría colgar filas de su centro del caso de
 * otro. Lanza `CasoFueraDelCentroError` y no escribe nada.
 */
export async function registrarEmision(params: {
  tenantId: string;
  caseId: string;
  documento: FilaDeDocumento;
  procedencia: ProcedenciaConSalida;
  contexto?: ContextoDeEmision;
}): Promise<EmisionRegistrada> {
  const { tenantId, caseId, documento, procedencia, contexto } = params;
  const currentKey = claveVigente(
    caseId,
    procedencia.templateKey,
    procedencia.variantKey,
    procedencia.outputFormat,
  );
  const datosComprimidos = comprimirDatos(procedencia.datos);

  for (let intento = 1; ; intento++) {
    try {
      return await prisma.$transaction(async (tx) => {
        // `incluyendoPapelera`: la comprobación es de centro, no de estado.
        // Un job que termina después de que el caso pasó a la papelera
        // registra igual, y restaurar el caso devuelve sus documentos.
        const caso = await tx.case.findFirst({
          where: { id: caseId, tenantId, ...incluyendoPapelera },
          select: { id: true },
        });
        if (!caso) throw new CasoFueraDelCentroError(caseId);

        const snapshot = await tx.documentDataSnapshot.upsert({
          where: {
            caseId_sha256: { caseId, sha256: procedencia.datos.sha256 },
          },
          create: {
            tenantId,
            caseId,
            sha256: procedencia.datos.sha256,
            format: datosComprimidos.formato,
            data: datosComprimidos.bytes,
            sizeBytes: datosComprimidos.tamanoOriginal,
          },
          update: {},
          select: { id: true },
        });

        // La anterior se busca dentro del centro y del caso, aunque la clave
        // ya incluye el caso: ninguna consulta de este módulo cruza centros.
        const anterior = await tx.document.findFirst({
          where: { tenantId, caseId, currentKey },
          select: { id: true },
        });
        // Dos `update` sobre la anterior y no uno: la clave se libera antes
        // del `create`, que la toma; el enlace necesita el id de la nueva.
        if (anterior) {
          await tx.document.update({
            where: { id: anterior.id, tenantId },
            data: { currentKey: null },
          });
        }

        const nuevo = await tx.document.create({
          data: {
            ...documento,
            caseId,
            tenantId,
            uploadDate: new Date(),
            isGenerated: true,
            provenance: PROCEDENCIA.REGISTRADA,
            templateKey: procedencia.templateKey,
            variantKey: procedencia.variantKey,
            templateVersion: procedencia.templateVersion,
            vigenciaFecha: procedencia.vigenciaFecha,
            templateContentSha256: procedencia.templateContentSha256,
            templatePresentationSha256: procedencia.templatePresentationSha256,
            releaseSha: commitDelDeploy(),
            outputFormat: procedencia.outputFormat,
            outputSha256: procedencia.outputSha256,
            generatedById: contexto?.generatedById ?? null,
            generationRequestId: contexto?.generationRequestId ?? null,
            dataSnapshotId: snapshot.id,
            currentKey,
          },
          select: { id: true },
        });

        if (anterior) {
          await tx.document.update({
            where: { id: anterior.id, tenantId },
            data: { supersededById: nuevo.id },
          });
        }

        return { documentId: nuevo.id, anteriorId: anterior?.id ?? null };
      });
    } catch (error) {
      if (esChoqueReintentable(error) && intento < MAX_INTENTOS) {
        await esperaAntesDeReintentar(intento);
        continue;
      }
      throw error;
    }
  }
}

/**
 * Registra un documento generado por código, sin plantilla (el consolidado en
 * Excel). No entra en la cadena de revisiones: no tiene plantilla ni versión.
 */
export async function registrarEmisionSinPlantilla(params: {
  tenantId: string;
  caseId: string;
  documento: FilaDeDocumento;
  contexto?: ContextoDeEmision;
}): Promise<{ documentId: string }> {
  const { tenantId, caseId, documento, contexto } = params;
  const nuevo = await prisma.document.create({
    data: {
      ...documento,
      caseId,
      tenantId,
      uploadDate: new Date(),
      isGenerated: true,
      provenance: PROCEDENCIA.SIN_PLANTILLA,
      releaseSha: commitDelDeploy(),
      generatedById: contexto?.generatedById ?? null,
      generationRequestId: contexto?.generationRequestId ?? null,
    },
    select: { id: true },
  });
  return { documentId: nuevo.id };
}
