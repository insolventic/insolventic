/**
 * Archivo de la revisión reemplazada en 04-Historial (`historial.ts`).
 *
 * Lo que tiene que valer: el archivo se mueve (no se copia ni se borra), la
 * fila se marca HISTORIAL solo si el movimiento salió, un caso v0 no se toca,
 * y un fallo de Drive nunca lanza.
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
  archivarRevisionAnterior,
  CARPETA_HISTORIAL,
  nombreEnHistorial,
} from '@/features/document/historial';
import { logger } from '@/lib/logger';

const CASO_V1 = { driveFolderId: 'carpeta-caso', layoutVersion: 1 };
const ANTERIOR = {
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

describe('archivarRevisionAnterior', () => {
  it('mueve el archivo a 04-Historial y marca la fila', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(CASO_V1);
    mockPrisma.document.findFirst.mockResolvedValue(ANTERIOR);

    const resultado = await archivarRevisionAnterior({
      tenantId: 't1',
      caseId: 'c1',
      anteriorId: 'doc-viejo',
    });

    expect(resultado).toBe('archivado');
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

  it('lee el caso y la revisión dentro del centro', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(CASO_V1);
    mockPrisma.document.findFirst.mockResolvedValue(ANTERIOR);
    await archivarRevisionAnterior({
      tenantId: 't1',
      caseId: 'c1',
      anteriorId: 'doc-viejo',
    });
    expect(mockPrisma.case.findFirst.mock.calls[0][0].where).toEqual({
      id: 'c1',
      tenantId: 't1',
    });
    expect(mockPrisma.document.findFirst.mock.calls[0][0].where).toEqual({
      id: 'doc-viejo',
      tenantId: 't1',
      caseId: 'c1',
    });
  });

  it('un caso v0 no tiene historial: no toca Drive ni la fila', async () => {
    mockPrisma.case.findFirst.mockResolvedValue({
      driveFolderId: 'carpeta-caso',
      layoutVersion: 0,
    });
    expect(
      await archivarRevisionAnterior({
        tenantId: 't1',
        caseId: 'c1',
        anteriorId: 'doc-viejo',
      }),
    ).toBe('layout-v0');
    expect(mockMoveFile).not.toHaveBeenCalled();
    expect(mockPrisma.document.update).not.toHaveBeenCalled();
  });

  it('una revisión ya archivada no se mueve dos veces', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(CASO_V1);
    mockPrisma.document.findFirst.mockResolvedValue({
      ...ANTERIOR,
      section: 'HISTORIAL',
    });
    expect(
      await archivarRevisionAnterior({
        tenantId: 't1',
        caseId: 'c1',
        anteriorId: 'doc-viejo',
      }),
    ).toBe('ya-archivado');
    expect(mockMoveFile).not.toHaveBeenCalled();
  });

  it('si Drive falla, no lanza y la fila sigue diciendo dónde está el archivo', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(CASO_V1);
    mockPrisma.document.findFirst.mockResolvedValue(ANTERIOR);
    mockMoveFile.mockRejectedValue(new Error('Drive no respondió'));
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {});

    expect(
      await archivarRevisionAnterior({
        tenantId: 't1',
        caseId: 'c1',
        anteriorId: 'doc-viejo',
      }),
    ).toBe('fallo-drive');
    expect(mockPrisma.document.update).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      'No se pudo mover la revisión anterior a 04-Historial',
      expect.objectContaining({ anteriorId: 'doc-viejo', caseId: 'c1' }),
    );
    warn.mockRestore();
  });

  it('en un lote, la carpeta del historial se busca una sola vez', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(CASO_V1);
    mockPrisma.document.findFirst.mockResolvedValue(ANTERIOR);
    const cacheHistorial = new Map<string, string>();
    for (const anteriorId of ['a', 'b', 'c']) {
      await archivarRevisionAnterior({
        tenantId: 't1',
        caseId: 'c1',
        anteriorId,
        cacheHistorial,
      });
    }
    expect(mockCreateFolderHierarchy).toHaveBeenCalledTimes(1);
    expect(mockMoveFile).toHaveBeenCalledTimes(3);
  });
});
