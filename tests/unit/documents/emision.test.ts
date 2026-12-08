/**
 * Registro de emisión y cadena de revisiones (`emision.ts`, `persistence.ts`).
 *
 * Lo que tiene que valer:
 *  - cada documento se registra con su procedencia completa;
 *  - regenerar crea una fila nueva y enlaza la anterior, sin tocar su PDF;
 *  - ninguna consulta sale del centro y del caso;
 *  - el caso tiene que ser del centro que registra;
 *  - el choque con el índice único de `currentKey` se reintenta, otro no;
 *  - un documento que no se puede registrar no deja sin fila a los demás.
 *
 * La garantía de la base (una sola vigente, cascada al purgar) está en
 * tests/db/emision-documentos.db.test.ts, contra Postgres real.
 */
import { Prisma } from '@prisma/client';

import mockPrisma, { resetAllMocks } from '../../__mocks__/prisma';
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: require('../../__mocks__/prisma').default,
}));

const mockArchivar = jest.fn();
jest.mock('@/features/document/historial', () => ({
  archivarRevisionesAnteriores: (...a: unknown[]) => mockArchivar(...a),
}));

import {
  CasoFueraDelCentroError,
  claveVigente,
  PROCEDENCIA,
  procedenciaConSalida,
  registrarEmision,
  registrarEmisionSinPlantilla,
  type FilaDeDocumento,
} from '@/features/document/emision';
import { gunzipSync } from 'zlib';

import { sha256 } from '@/features/document/huella-plantilla';
import { persistGeneratedDocuments } from '@/features/document/persistence';
import type { GeneratedDocument } from '@/features/document/generate-documents';
import { logger } from '@/lib/logger';

import { PROCEDENCIA_DE_PRUEBA } from '../../helpers/procedencia';

const p2002 = (target?: unknown) =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    ...(target === undefined ? {} : { meta: { target } }),
  });

const FILA: FilaDeDocumento = {
  name: 'Solicitud de Insolvencia',
  type: 'generated',
  status: 'completed',
  url: 'https://drive.example/file/f2',
  googleDriveId: 'f2',
  fileName: 'C-1_Solicitud_de_Insolvencia.pdf',
  mimeType: 'application/pdf',
  section: 'GENERADO',
};

const PDF = Buffer.from('%PDF-1.7 contenido');
const SALIDA = procedenciaConSalida(PROCEDENCIA_DE_PRUEBA, 'pdf', PDF);

/** Las llamadas a Prisma en orden, para verificar la secuencia. */
function registrarOrden(): string[] {
  const orden: string[] = [];
  mockPrisma.case.findFirst.mockImplementation(async () => {
    orden.push('case.findFirst');
    return { id: 'c1' };
  });
  mockPrisma.documentDataSnapshot.upsert.mockImplementation(async () => {
    orden.push('snapshot.upsert');
    return { id: 'snap-1' };
  });
  mockPrisma.document.findFirst.mockImplementation(async () => {
    orden.push('document.findFirst');
    return null;
  });
  mockPrisma.document.update.mockImplementation(async (arg: never) => {
    const { data } = arg as { data: Record<string, unknown> };
    orden.push(`document.update:${Object.keys(data).join(',')}`);
    return {};
  });
  mockPrisma.document.create.mockImplementation(async () => {
    orden.push('document.create');
    return { id: 'doc-nuevo' };
  });
  return orden;
}

beforeEach(() => {
  // Restaura también `$transaction`, que algunos tests hacen fallar.
  resetAllMocks();
  mockArchivar.mockReset();
  delete process.env.VERCEL_GIT_COMMIT_SHA;
});

describe('claveVigente y procedenciaConSalida', () => {
  it('la clave separa caso, plantilla, variante y formato', () => {
    expect(claveVigente('c1', 'oficio', '-2', 'pdf')).toBe('c1:oficio:-2:pdf');
    // El PDF y el DOCX del mismo documento son revisiones independientes.
    expect(claveVigente('c1', 'oficio', '', 'pdf')).not.toBe(
      claveVigente('c1', 'oficio', '', 'docx'),
    );
  });

  it('la huella de salida es el sha256 del archivo subido', () => {
    expect(SALIDA.outputSha256).toBe(sha256(PDF));
    expect(SALIDA.outputFormat).toBe('pdf');
    expect(
      procedenciaConSalida(PROCEDENCIA_DE_PRUEBA, 'pdf', Buffer.from('otro'))
        .outputSha256,
    ).not.toBe(SALIDA.outputSha256);
  });
});

describe('registrarEmision', () => {
  it('primera emisión: abre la cadena con la procedencia completa', async () => {
    const orden = registrarOrden();
    process.env.VERCEL_GIT_COMMIT_SHA = 'abc123';

    const resultado = await registrarEmision({
      tenantId: 't1',
      caseId: 'c1',
      documento: FILA,
      procedencia: SALIDA,
      contexto: { generatedById: 'u1', generationRequestId: 'r1' },
    });

    expect(resultado).toEqual({ documentId: 'doc-nuevo', anteriorId: null });
    expect(orden).toEqual([
      'case.findFirst',
      'snapshot.upsert',
      'document.findFirst',
      'document.create',
    ]);
    expect(mockPrisma.document.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        ...FILA,
        caseId: 'c1',
        tenantId: 't1',
        isGenerated: true,
        provenance: PROCEDENCIA.REGISTRADA,
        templateKey: 'solicitud-insolvencia',
        variantKey: '',
        templateVersion: '1.0.0',
        vigenciaFecha: '2026-01-15',
        templateContentSha256: 'a'.repeat(64),
        templatePresentationSha256: 'b'.repeat(64),
        releaseSha: 'abc123',
        outputFormat: 'pdf',
        outputSha256: sha256(PDF),
        generatedById: 'u1',
        generationRequestId: 'r1',
        dataSnapshotId: 'snap-1',
        currentKey: 'c1:solicitud-insolvencia::pdf',
      }),
      select: { id: true },
    });
  });

  it('guarda los datos comprimidos, deduplicados por caso y huella', async () => {
    registrarOrden();
    await registrarEmision({
      tenantId: 't1',
      caseId: 'c1',
      documento: FILA,
      procedencia: SALIDA,
    });

    const arg = mockPrisma.documentDataSnapshot.upsert.mock.calls[0][0];
    expect(arg.where).toEqual({
      caseId_sha256: { caseId: 'c1', sha256: 'c'.repeat(64) },
    });
    expect(arg.update).toEqual({});
    expect(arg.create).toMatchObject({
      tenantId: 't1',
      caseId: 'c1',
      format: 'json-canonico-v1+gzip',
      sizeBytes: Buffer.byteLength('{"formato":1}'),
    });
    expect(gunzipSync(arg.create.data).toString()).toBe('{"formato":1}');
  });

  it('regenerar: fila nueva y la anterior enlazada, sin tocar su archivo', async () => {
    const orden = registrarOrden();
    mockPrisma.document.findFirst.mockImplementation(async () => {
      orden.push('document.findFirst');
      return { id: 'doc-viejo' };
    });

    const resultado = await registrarEmision({
      tenantId: 't1',
      caseId: 'c1',
      documento: FILA,
      procedencia: SALIDA,
    });

    expect(resultado).toEqual({
      documentId: 'doc-nuevo',
      anteriorId: 'doc-viejo',
    });
    // Primero libera la clave (índice único), después crea, después enlaza.
    expect(orden).toEqual([
      'case.findFirst',
      'snapshot.upsert',
      'document.findFirst',
      'document.update:currentKey',
      'document.create',
      'document.update:supersededById',
    ]);
    expect(mockPrisma.document.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'doc-viejo', tenantId: 't1' },
      data: { currentKey: null },
    });
    expect(mockPrisma.document.update).toHaveBeenNthCalledWith(2, {
      where: { id: 'doc-viejo', tenantId: 't1' },
      data: { supersededById: 'doc-nuevo' },
    });
    // La anterior conserva url, googleDriveId y todo lo demás.
    expect(mockPrisma.document.delete).not.toHaveBeenCalled();
    expect(mockPrisma.document.deleteMany).not.toHaveBeenCalled();
  });

  it('busca la vigente dentro del centro y del caso', async () => {
    registrarOrden();
    await registrarEmision({
      tenantId: 't1',
      caseId: 'c1',
      documento: FILA,
      procedencia: SALIDA,
    });
    expect(mockPrisma.document.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: 't1',
        caseId: 'c1',
        currentKey: 'c1:solicitud-insolvencia::pdf',
      },
      select: { id: true },
    });
  });

  it('todo ocurre en una sola transacción', async () => {
    registrarOrden();
    await registrarEmision({
      tenantId: 't1',
      caseId: 'c1',
      documento: FILA,
      procedencia: SALIDA,
    });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(typeof mockPrisma.$transaction.mock.calls[0][0]).toBe('function');
  });

  it('un choque con la clave vigente (regeneración simultánea) se reintenta', async () => {
    registrarOrden();
    const original = mockPrisma.$transaction.getMockImplementation()!;
    mockPrisma.$transaction
      .mockRejectedValueOnce(p2002())
      .mockImplementation(original);

    const resultado = await registrarEmision({
      tenantId: 't1',
      caseId: 'c1',
      documento: FILA,
      procedencia: SALIDA,
    });

    expect(resultado.documentId).toBe('doc-nuevo');
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('también se reintenta cuando Prisma nombra el índice de la clave o de los datos', async () => {
    registrarOrden();
    const original = mockPrisma.$transaction.getMockImplementation()!;
    mockPrisma.$transaction
      .mockRejectedValueOnce(p2002(['current_key']))
      .mockRejectedValueOnce(p2002('document_data_snapshots_caseId_sha256_key'))
      .mockImplementation(original);

    await registrarEmision({
      tenantId: 't1',
      caseId: 'c1',
      documento: FILA,
      procedencia: SALIDA,
    });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it('un choque con otro índice único no se reintenta', async () => {
    mockPrisma.$transaction.mockRejectedValue(p2002(['googleDriveId']));
    await expect(
      registrarEmision({
        tenantId: 't1',
        caseId: 'c1',
        documento: FILA,
        procedencia: SALIDA,
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('un caso de otro centro se rechaza antes de escribir nada', async () => {
    const orden = registrarOrden();
    mockPrisma.case.findFirst.mockResolvedValue(null);

    await expect(
      registrarEmision({
        tenantId: 't2',
        caseId: 'c1',
        documento: FILA,
        procedencia: SALIDA,
      }),
    ).rejects.toBeInstanceOf(CasoFueraDelCentroError);

    expect(mockPrisma.case.findFirst).toHaveBeenCalledWith({
      where: { id: 'c1', tenantId: 't2', deletedAt: undefined },
      select: { id: true },
    });
    expect(orden).toEqual([]);
    expect(mockPrisma.documentDataSnapshot.upsert).not.toHaveBeenCalled();
    expect(mockPrisma.document.create).not.toHaveBeenCalled();
    // No es un choque: no se reintenta.
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('agotados los reintentos, el choque sube', async () => {
    mockPrisma.$transaction.mockRejectedValue(p2002());
    await expect(
      registrarEmision({
        tenantId: 't1',
        caseId: 'c1',
        documento: FILA,
        procedencia: SALIDA,
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(5);
  });

  it('otro error no se reintenta', async () => {
    mockPrisma.$transaction.mockRejectedValue(new Error('conexión perdida'));
    await expect(
      registrarEmision({
        tenantId: 't1',
        caseId: 'c1',
        documento: FILA,
        procedencia: SALIDA,
      }),
    ).rejects.toThrow('conexión perdida');
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });
});

describe('registrarEmisionSinPlantilla', () => {
  it('el consolidado en Excel: sin plantilla, sin versión y fuera de la cadena', async () => {
    mockPrisma.document.create.mockResolvedValue({ id: 'xlsx-1' });
    await registrarEmisionSinPlantilla({
      tenantId: 't1',
      caseId: 'c1',
      documento: { ...FILA, fileName: 'Consolidado.xlsx' },
      contexto: { generatedById: 'u1' },
    });
    const { data } = mockPrisma.document.create.mock.calls[0][0];
    expect(data).toMatchObject({
      provenance: PROCEDENCIA.SIN_PLANTILLA,
      generatedById: 'u1',
      generationRequestId: null,
      tenantId: 't1',
      caseId: 'c1',
    });
    expect(data).not.toHaveProperty('currentKey');
    expect(data).not.toHaveProperty('templateVersion');
  });
});

describe('persistGeneratedDocuments', () => {
  const generado = (
    id: string,
    extra: Partial<GeneratedDocument> = {},
  ): GeneratedDocument => ({
    templateId: id,
    templateName: `Plantilla ${id}`,
    fileName: `${id}.pdf`,
    googleDriveId: `drive-${id}`,
    googleDriveUrl: `https://drive.example/${id}`,
    status: 'success',
    procedencia: { ...SALIDA, templateKey: id },
    ...extra,
  });

  it('registra los exitosos con procedencia, el Excel sin plantilla y omite el resto', async () => {
    registrarOrden();
    const n = await persistGeneratedDocuments(
      [
        generado('a'),
        generado('b', { status: 'skipped', googleDriveId: '' }),
        generado('excel', {
          fileName: 'Consolidado.xlsx',
          procedencia: undefined,
        }),
      ],
      'c1',
      't1',
      { generatedById: 'u1', generationRequestId: 'r1' },
    );

    expect(n).toBe(2);
    const filas = mockPrisma.document.create.mock.calls.map(
      ([arg]: [{ data: Record<string, unknown> }]) => arg.data,
    );
    expect(filas).toEqual([
      expect.objectContaining({
        templateKey: 'a',
        provenance: PROCEDENCIA.REGISTRADA,
        section: 'GENERADO',
        mimeType: 'application/pdf',
        generationRequestId: 'r1',
      }),
      expect.objectContaining({
        provenance: PROCEDENCIA.SIN_PLANTILLA,
        mimeType:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        generationRequestId: 'r1',
      }),
    ]);
  });

  it('una regeneración mueve la revisión reemplazada al historial', async () => {
    const orden = registrarOrden();
    mockPrisma.document.findFirst.mockImplementation(async () => {
      orden.push('document.findFirst');
      return { id: 'doc-viejo' };
    });
    mockArchivar.mockResolvedValue('archivado');

    await persistGeneratedDocuments([generado('a')], 'c1', 't1');

    // Una sola vez, al final, con todas las reemplazadas del lote.
    expect(mockArchivar).toHaveBeenCalledTimes(1);
    expect(mockArchivar).toHaveBeenCalledWith({
      tenantId: 't1',
      caseId: 'c1',
      anteriorIds: ['doc-viejo'],
    });
  });

  it('la primera emisión no mueve nada al historial', async () => {
    registrarOrden();
    await persistGeneratedDocuments([generado('a')], 'c1', 't1');
    expect(mockArchivar).toHaveBeenCalledWith(
      expect.objectContaining({ anteriorIds: [] }),
    );
  });

  it('un documento que falla no deja sin fila a los demás; el error sube al final', async () => {
    registrarOrden();
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
    const original = mockPrisma.$transaction.getMockImplementation()!;
    mockPrisma.$transaction
      .mockRejectedValueOnce(new Error('fallo en a'))
      .mockImplementation(original);

    await expect(
      persistGeneratedDocuments([generado('a'), generado('b')], 'c1', 't1'),
    ).rejects.toThrow('fallo en a');

    expect(mockPrisma.document.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.document.create.mock.calls[0][0].data.templateKey).toBe(
      'b',
    );
    expect(errorSpy).toHaveBeenCalledWith(
      'No se pudo registrar un documento generado',
      expect.any(Error),
      expect.objectContaining({ templateId: 'a', caseId: 'c1' }),
    );
    errorSpy.mockRestore();
  });
});
