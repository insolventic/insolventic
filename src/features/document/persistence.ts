/**
 * Document Persistence Helpers
 *
 * Shared, non-action utilities used by the server actions in
 * `actions-generation.ts` and by the case-creation flow in
 * `features/case/actions.ts`. Centralizes:
 *   1. The Prisma `include` needed to build a CaseWithRelations for generation.
 *   2. Persisting GeneratedDocument results as Document rows (single source
 *      of truth for mimeType inference and record shape).
 */

import type { Prisma } from '@prisma/client';

import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import {
  registrarEmision,
  registrarEmisionSinPlantilla,
  type ContextoDeEmision,
  type FilaDeDocumento,
} from './emision';
import { archivarRevisionesAnteriores } from './historial';
import type { GeneratedDocument } from './generate-documents';
import type { CaseWithRelations } from '../case/schemas';

/**
 * Relations required by mapCaseToPlaceholders / document generation.
 * Keep in sync with CaseWithRelations (features/case/schemas).
 */
export const CASE_GENERATION_INCLUDE = {
  debtor: true,
  /**
   * El SLUG del centro (`armonia` | `constructores-paz`), que es la clave de
   * los mapas por tenant (`branding-assets.ts`, y el membrete cuando entre).
   *
   * NO alcanza con `Case.tenantId`: ese campo guarda el **`Tenant.id`**, que es
   * un cuid. El recorrido real es: el JWT lleva el slug → `authenticateUser()`
   * resuelve el tenant con `where: { slug }` y devuelve `tenant.id` →
   * `createCase` persiste **ese cuid** en `Case.tenantId`, y la FK
   * `Case_tenantId_fkey` apunta a `Tenant("id")`, así que no puede ser otra
   * cosa.
   *
   * Sin este `select`, los mapas por tenant reciben un cuid, nunca encuentran
   * la fila y caen siempre al valor por defecto. Es lo que hacía que el
   * branding por centro **no funcionara** aunque sus tests pasaran: los
   * fixtures le pasaban `'constructores-paz'` a mano, un valor que producción
   * nunca produce.
   */
  tenant: { select: { slug: true } },
  operator: {
    // `professionalCard` alimenta TP_CONCILIADORA en los documentos de
    // conciliacion: sin pedirla aca el fallback seria `undefined` en
    // produccion aunque el tipo lo permita (hallazgo A6).
    select: { id: true, name: true, email: true, professionalCard: true },
  },
  documents: true,
  debts: {
    include: {
      creditor: { select: { name: true, representative: true } },
    },
  },
  assets: true,
  libranzas: true,
  suspendedServices: true,
  dependents: true,
  legalProcesses: true,
  apoderados: { orderBy: { orden: 'asc' } },
  _count: { select: { documents: true } },
} as const;

/**
 * Fetch a case with every relation needed for document generation,
 * scoped to the tenant.
 */
export async function fetchCaseForGeneration(caseId: string, tenantId: string) {
  return prisma.case.findUnique({
    where: { id: caseId, tenantId },
    include: CASE_GENERATION_INCLUDE,
  });
}

/**
 * Columnas `Json?` de Prisma que el schema Zod (`CaseWithRelations`) tipa como
 * filas estructuradas: en Prisma son `JsonValue` (forma desconocida), en el
 * schema son arrays de objetos con claves concretas. Son la ÚNICA diferencia
 * de tipos entre el payload de Prisma y `CaseWithRelations` (medido comparando
 * las ~280 claves y sus relaciones), y por eso antes hacía falta un doble
 * cast a través de `unknown` en cada sitio.
 */
type JsonRowKey =
  | 'concMenoresAlimentos'
  | 'concMenoresUnion'
  | 'concClausulasAdicionalesAlimentos'
  | 'concClausulasAdicionalesUnion'
  | 'concClausulasAdicionalesDisolucion'
  | 'concClausulasAcuerdo'
  | 'apoyoClausulas'
  | 'serviciosManutencion';

/**
 * Lo que `asCaseWithRelations` acepta: todo `CaseWithRelations` salvo las 7
 * columnas JSON, que se admiten con su tipo real de Prisma. Cualquier otra
 * clave o relación cuyo tipo deje de coincidir con el schema hace FALLAR LA
 * COMPILACIÓN aquí, en vez de pasar en silencio como con el doble cast.
 */
type CaseFromPrisma = Omit<CaseWithRelations, JsonRowKey> & {
  [K in JsonRowKey]?: Prisma.JsonValue | null;
};

/**
 * Puente único entre el payload de Prisma (o el objeto armado a mano a partir
 * de él) y el tipo `CaseWithRelations` que consume el mapper de placeholders.
 *
 * Reemplaza el doble cast a través de `unknown` que se repetía en cada
 * llamador: ese cast apagaba toda la comprobación de tipos. Aquí solo
 * quedan 7 aserciones explícitas y con nombre (las columnas JSON de arriba); el
 * resto lo verifica el compilador.
 *
 * NO cambia ningún valor: las 7 columnas se devuelven tal cual las entrega
 * Prisma, sin validar su forma, igual que antes. Decidir si esa forma se valida
 * en tiempo de ejecución (y qué hacer con un JSON mal formado en un documento
 * legal) es una decisión de diseño pendiente; ver el resumen del PR. Tampoco
 * convierte Decimal: los campos Decimal están tipados `any` en el schema
 * (`decimalToNumber = z.any().transform(...)`), por lo que el compilador no
 * puede vigilarlos.
 */
export function asCaseWithRelations(
  caseData: CaseFromPrisma,
): CaseWithRelations {
  return {
    ...caseData,
    concMenoresAlimentos:
      caseData.concMenoresAlimentos as CaseWithRelations['concMenoresAlimentos'],
    concMenoresUnion:
      caseData.concMenoresUnion as CaseWithRelations['concMenoresUnion'],
    concClausulasAdicionalesAlimentos:
      caseData.concClausulasAdicionalesAlimentos as CaseWithRelations['concClausulasAdicionalesAlimentos'],
    concClausulasAdicionalesUnion:
      caseData.concClausulasAdicionalesUnion as CaseWithRelations['concClausulasAdicionalesUnion'],
    concClausulasAdicionalesDisolucion:
      caseData.concClausulasAdicionalesDisolucion as CaseWithRelations['concClausulasAdicionalesDisolucion'],
    concClausulasAcuerdo:
      caseData.concClausulasAcuerdo as CaseWithRelations['concClausulasAcuerdo'],
    apoyoClausulas:
      caseData.apoyoClausulas as CaseWithRelations['apoyoClausulas'],
    serviciosManutencion:
      caseData.serviciosManutencion as CaseWithRelations['serviciosManutencion'],
  };
}

/**
 * Infer the MIME type from a generated file name.
 * Previously every record was stored as 'application/pdf' even for HTML/XLSX.
 */
export function inferMimeType(fileName: string): string {
  const ext = fileName.toLowerCase().split('.').pop();
  switch (ext) {
    case 'pdf':
      return 'application/pdf';
    case 'html':
      return 'text/html';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    default:
      return 'application/octet-stream';
  }
}

/**
 * Registra como filas `Document` los documentos que se generaron y subieron,
 * cada uno con su procedencia (`registrarEmision`). Si el caso ya tenía una
 * revisión vigente del mismo documento, queda reemplazada y enlazada, no
 * sobrescrita. Omite los que fallaron o la validación saltó.
 *
 * Las revisiones reemplazadas se mueven a `04-Historial/` en Drive al final,
 * todas juntas y después de registrar el lote, al mejor esfuerzo
 * (`historial.ts`): un fallo ahí no afecta el registro.
 *
 * Cada documento se registra en su propia transacción: el PDF ya está en
 * Drive, así que un fallo en uno no debe dejar sin fila a los demás. Si
 * alguno falla, se registran los otros y al final se lanza el primer error.
 * Devuelve cuántos se registraron.
 */
export async function persistGeneratedDocuments(
  docs: GeneratedDocument[],
  caseId: string,
  tenantId: string,
  contexto: ContextoDeEmision = {},
): Promise<number> {
  const successful = docs.filter(
    (d) => d.status === 'success' && d.googleDriveId,
  );

  let registrados = 0;
  let primerError: unknown;
  const reemplazadas: string[] = [];
  for (const doc of successful) {
    const documento: FilaDeDocumento = {
      // `displayName` distingue los N documentos de una plantilla con
      // variantes (un oficio por juzgado): sin el, las N filas se llamarian
      // igual y el operador no sabria cual es cual. Ver `template-variants.ts`.
      name: doc.displayName ?? doc.templateName,
      type: 'generated',
      status: 'completed',
      url: doc.googleDriveUrl,
      googleDriveId: doc.googleDriveId,
      fileName: doc.fileName,
      mimeType: inferMimeType(doc.fileName),
      section: 'GENERADO',
    };
    try {
      if (doc.procedencia) {
        const { anteriorId } = await registrarEmision({
          tenantId,
          caseId,
          documento,
          procedencia: doc.procedencia,
          contexto,
        });
        if (anteriorId) reemplazadas.push(anteriorId);
      } else {
        // Solo el consolidado en Excel llega sin procedencia: no sale de una
        // plantilla HTML.
        await registrarEmisionSinPlantilla({
          tenantId,
          caseId,
          documento,
          contexto,
        });
      }
      registrados++;
    } catch (error) {
      logger.error('No se pudo registrar un documento generado', error, {
        action: 'persist-generated-documents',
        caseId,
        templateId: doc.templateId,
        googleDriveId: doc.googleDriveId,
      });
      primerError ??= error;
    }
  }

  // Nunca lanza: un fallo de Drive no tapa el error de registro de arriba.
  await archivarRevisionesAnteriores({
    tenantId,
    caseId,
    anteriorIds: reemplazadas,
  });

  if (primerError !== undefined) throw primerError;
  return registrados;
}
