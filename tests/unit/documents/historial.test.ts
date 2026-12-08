/**
 * Archivo de la revisión reemplazada en 04-Historial (`historial.ts`).
 *
 * Lo que tiene que valer: el archivo se mueve (no se copia ni se borra), la
 * fila se marca HISTORIAL solo si el movimiento salió, un caso v0 no se toca,
 * un fallo de Drive nunca lanza ni frena a los demás, y un lote lee el caso,
 * las filas y la carpeta una sola vez.
 */
import mockPrisma, { resetAllMocks } from '../../__mocks__/prisma';
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: require('../../__mocks__/prisma').default,
}));

const mockCreateFolderHierarchy = jest.fn();
const mockMoveFile = jest.fn();
const mockDeleteFile = jest.fn();
jest.mock('@/lib/google-drive', () => ({
  googleDriveService: {
    createFolderHierarchy: (...a: unknown[]) => mockCreateFolderHierarchy(...a),
    moveFile: (...a: unknown[]) => mockMoveFile(...a),
    deleteFile: (...a: unknown[]) => mockDeleteFile(...a),
  },
}));
jest.mock('@/lib/retry', () => ({
  withRetry: (fn: () => Promise<unknown>) => fn(),
}));

import {
  archivarRevisionesAnteriores,
  CARPETA_HISTORIAL,
  CONCURRENCIA_HISTORIAL,
  nombreEnHistorial,
  programarArchivoDeRevisiones,
} from '@/features/document/historial';
import { logger } from '@/lib/logger';

const CASO_V1 = { driveFolderId: 'carpeta-caso', layoutVersion: 1 };
const ANTERIOR = {
  id: 'doc-viejo',
  googleDriveId: 'drive-viejo',
  fileName: 'C-1_Solicitud_de_Insolvencia.pdf',
  section: 'GENERADO',
};

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
  mockCreateFolderHierarchy.mockResolvedValue('carpeta-historial');
  mockMoveFile.mockResolvedValue(undefined);
});

describe('nombreEnHistorial', () => {
  it('conserva el nombre y la extensión y agrega la fecha del reemplazo', () => {
    expect(
      nombreEnHistorial(
        'C-1_Solicitud.pdf',
        new Date('2026-12-07T15:04:05.678Z'),
      ),
    ).toBe('C-1_Solicitud__reemplazado-2026-12-07T15-04-05-678Z.pdf');
    expect(
      nombreEnHistorial('sin-extension', new Date('2026-12-07T00:00:00Z')),
    ).toBe('sin-extension__reemplazado-2026-12-07T00-00-00-000Z');
  });
});

const archivar = (anteriorIds: string[] = ['doc-viejo']) =>
  archivarRevisionesAnteriores({ tenantId: 't1', caseId: 'c1', anteriorIds });

describe('archivarRevisionesAnteriores', () => {
  it('mueve el archivo a 04-Historial y marca la fila', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(CASO_V1);
    mockPrisma.document.findMany.mockResolvedValue([ANTERIOR]);

    const resultado = await archivar();

    expect(resultado.get('doc-viejo')).toBe('archivado');
    expect(mockCreateFolderHierarchy).toHaveBeenCalledWith(
      [CARPETA_HISTORIAL],
      'carpeta-caso',
      { caseId: 'c1', tenantId: 't1' },
    );
    expect(mockMoveFile).toHaveBeenCalledWith(
      'drive-viejo',
      'carpeta-historial',
      expect.stringMatching(
        /^C-1_Solicitud_de_Insolvencia__reemplazado-.+\.pdf$/,
      ),
    );
    expect(mockDeleteFile).not.toHaveBeenCalled();
    expect(mockPrisma.document.update).toHaveBeenCalledWith({
      where: { id: 'doc-viejo', tenantId: 't1' },
      data: { section: 'HISTORIAL' },
    });
  });

  it('lee el caso y las revisiones dentro del centro', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(CASO_V1);
    mockPrisma.document.findMany.mockResolvedValue([ANTERIOR]);
    await archivar();
    expect(mockPrisma.case.findFirst.mock.calls[0][0].where).toEqual({
      id: 'c1',
      tenantId: 't1',
    });
    expect(mockPrisma.document.findMany.mock.calls[0][0].where).toEqual({
      id: { in: ['doc-viejo'] },
      tenantId: 't1',
      caseId: 'c1',
    });
  });

  it('sin revisiones no consulta nada', async () => {
    expect((await archivar([])).size).toBe(0);
    expect(mockPrisma.case.findFirst).not.toHaveBeenCalled();
  });

  it('un caso v0 no tiene historial: no toca Drive ni la fila', async () => {
    mockPrisma.case.findFirst.mockResolvedValue({
      driveFolderId: 'carpeta-caso',
      layoutVersion: 0,
    });
    expect((await archivar()).get('doc-viejo')).toBe('layout-v0');
    expect(mockMoveFile).not.toHaveBeenCalled();
    expect(mockPrisma.document.update).not.toHaveBeenCalled();
  });

  it('una revisión ya archivada no se mueve dos veces, y una sin archivo tampoco', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(CASO_V1);
    mockPrisma.document.findMany.mockResolvedValue([
      { ...ANTERIOR, section: 'HISTORIAL' },
      { ...ANTERIOR, id: 'sin-drive', googleDriveId: null },
    ]);
    const resultado = await archivar(['doc-viejo', 'sin-drive', 'ajena']);
    expect(Object.fromEntries(resultado)).toEqual({
      'doc-viejo': 'ya-archivado',
      'sin-drive': 'sin-archivo',
      // No apareció dentro del centro y del caso.
      ajena: 'sin-archivo',
    });
    expect(mockMoveFile).not.toHaveBeenCalled();
    expect(mockCreateFolderHierarchy).not.toHaveBeenCalled();
  });

  it('si Drive falla, no lanza, la fila sigue diciendo dónde está el archivo y los demás se mueven', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(CASO_V1);
    mockPrisma.document.findMany.mockResolvedValue([
      ANTERIOR,
      { ...ANTERIOR, id: 'otro', googleDriveId: 'drive-otro' },
    ]);
    mockMoveFile.mockImplementation(async (id: string) => {
      if (id === 'drive-viejo') throw new Error('Drive no respondió');
    });
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {});

    const resultado = await archivar(['doc-viejo', 'otro']);

    expect(Object.fromEntries(resultado)).toEqual({
      'doc-viejo': 'fallo-drive',
      otro: 'archivado',
    });
    expect(mockPrisma.document.update).toHaveBeenCalledTimes(1);
    expect(mockPrisma.document.update.mock.calls[0][0].where.id).toBe('otro');
    expect(warn).toHaveBeenCalledWith(
      'No se pudo mover la revisión anterior a 04-Historial',
      expect.objectContaining({ anteriorId: 'doc-viejo', caseId: 'c1' }),
    );
    warn.mockRestore();
  });

  it('si no se puede crear la carpeta, ninguna se marca y no lanza', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(CASO_V1);
    mockPrisma.document.findMany.mockResolvedValue([ANTERIOR]);
    mockCreateFolderHierarchy.mockRejectedValue(new Error('sin cuota'));
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    expect((await archivar()).get('doc-viejo')).toBe('fallo-drive');
    expect(mockPrisma.document.update).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('un lote lee el caso y busca la carpeta una vez, y mueve de a pocos', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(CASO_V1);
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    mockPrisma.document.findMany.mockResolvedValue(
      ids.map((id) => ({ ...ANTERIOR, id, googleDriveId: `drive-${id}` })),
    );
    let enCurso = 0;
    let maximo = 0;
    mockMoveFile.mockImplementation(async () => {
      enCurso++;
      maximo = Math.max(maximo, enCurso);
      await new Promise((r) => setTimeout(r, 1));
      enCurso--;
    });

    const resultado = await archivar([...ids, 'a']);

    expect(mockPrisma.case.findFirst).toHaveBeenCalledTimes(1);
    expect(mockPrisma.document.findMany).toHaveBeenCalledTimes(1);
    expect(mockCreateFolderHierarchy).toHaveBeenCalledTimes(1);
    expect(mockMoveFile).toHaveBeenCalledTimes(ids.length);
    expect(maximo).toBe(CONCURRENCIA_HISTORIAL);
    expect([...resultado.values()].every((r) => r === 'archivado')).toBe(true);
  });
});

describe('programarArchivoDeRevisiones', () => {
  it('fuera de una petición (sin after) mueve en el momento', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(CASO_V1);
    mockPrisma.document.findMany.mockResolvedValue([ANTERIOR]);
    await programarArchivoDeRevisiones({
      tenantId: 't1',
      caseId: 'c1',
      anteriorIds: ['doc-viejo'],
    });
    expect(mockMoveFile).toHaveBeenCalledTimes(1);
  });

  it('sin revisiones no hace nada', async () => {
    await programarArchivoDeRevisiones({
      tenantId: 't1',
      caseId: 'c1',
      anteriorIds: [],
    });
    expect(mockPrisma.case.findFirst).not.toHaveBeenCalled();
  });
});

describe('programarArchivoDeRevisiones dentro de una petición', () => {
  it('lo deja para después de responder con after()', async () => {
    jest.resetModules();
    const programadas: Array<() => unknown> = [];
    jest.doMock('next/server', () => ({
      after: (fn: () => unknown) => programadas.push(fn),
    }));
    const mod = await import('@/features/document/historial');
    await mod.programarArchivoDeRevisiones({
      tenantId: 't1',
      caseId: 'c1',
      anteriorIds: ['doc-viejo'],
    });
    expect(programadas).toHaveLength(1);
    expect(mockMoveFile).not.toHaveBeenCalled();
    jest.dontMock('next/server');
  });
});
