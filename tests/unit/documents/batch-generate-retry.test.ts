/**
 * Unit test: reintentos en la ruta manual de generación de documentos
 * (`batchGenerateDocuments`, la que usan los operadores desde /documents).
 *
 * Backlog anotado en CLAUDE.md (sección "Next Sessions" / Fase 2): la ruta
 * automática envuelve la subida a Drive en `withRetry` (backoff exponencial);
 * la manual no tenía ninguno — un fallo transitorio de Drive se traducía en
 * un documento que no se subió, sin reintento.
 *
 * `withRetry` NO se mockea acá a propósito (a diferencia de
 * generate-documents-pipeline.test.ts): lo que este test prueba es que el
 * reintento real ocurre, no solo que se llama a la función.
 */

process.env.JWT_SECRET = 'test-secret-key-for-unit-tests-only';
process.env.GOOGLE_DRIVE_FOLDER_ID = 'root-folder-id';

jest.mock('next/headers', () => require('../../__mocks__/next-headers'));
jest.mock('next/cache', () => require('../../__mocks__/next-cache'));
jest.mock('next/navigation', () => require('../../__mocks__/next-navigation'));

import mockPrisma, { resetAllMocks } from '../../__mocks__/prisma';
import {
  findManyDeImagenes,
  firmasDelCentro,
} from '../../helpers/imagenes-privadas';
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: require('../../__mocks__/prisma').default,
}));

const mockAuthenticateUser = jest.fn();
jest.mock('@/features/auth/actions', () => ({
  authenticateUser: (...args: unknown[]) => mockAuthenticateUser(...args),
}));

jest.mock('@/features/document/generation-request', () => ({
  claimGenerationRequest: jest.fn().mockResolvedValue({
    claimed: true,
    request: { id: 'req-1', kind: 'BATCH', status: 'PROCESSING' },
  }),
  markGenerationProcessing: jest.fn().mockResolvedValue(undefined),
  completeGenerationRequest: jest.fn().mockResolvedValue(undefined),
  failGenerationRequest: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/lib/rate-limit', () => ({
  checkRateLimit: jest
    .fn()
    .mockResolvedValue({ allowed: true, remainingAttempts: 5, resetInMs: 0 }),
  getRateLimitKey: (scope: string, id: string) => `${scope}:${id}`,
  RATE_LIMIT_CONFIGS: { batchDocumentGeneration: {} },
}));

jest.mock('@/features/audit-log/registro', () => ({
  createAuditLog: jest.fn().mockResolvedValue(undefined),
}));

// Fase 1 (lectura + render de plantilla) fuera de alcance de este test: se
// deja fija para llegar determinísticamente a la Fase 3 (subida).
jest.mock('@/features/document/prepare-template', () => ({
  prepareTemplate: jest.fn().mockResolvedValue({
    htmlContent: '<html>sin placeholders</html>',
    html: '<html>sin placeholders</html>',
    placeholders: {},
    unresolved: [],
    coveragePercentage: 100,
    missing: [],
    empty: [],
    procedencia: jest.requireActual('../../helpers/procedencia')
      .PROCEDENCIA_DE_PRUEBA,
  }),
  variantDisplayName: (template: { name: string }) => template.name,
  SIN_VARIANTE: { suffix: '', label: '', overlay: {} },
}));

jest.mock('@/lib/html-to-pdf', () => ({
  batchHtmlToPdf: jest.fn().mockResolvedValue({
    ok: [{ filename: 'solicitud-insolvencia.pdf', buffer: Buffer.from('pdf') }],
    failed: [],
  }),
}));

const mockUploadDocumentToCase = jest.fn();
jest.mock('@/lib/google-drive', () => ({
  googleDriveService: {
    listFoldersAndFiles: jest.fn().mockResolvedValue({
      folders: [{ id: 'docgen-id', name: 'documentos-generados' }],
      files: [],
    }),
    createFolder: jest.fn().mockResolvedValue('new-folder-id'),
    createFolderHierarchy: jest.fn().mockResolvedValue('center-folder-id'),
    findOrCreateCaseFolder: jest.fn().mockResolvedValue('case-folder-id'),
    getFolderUrl: jest.fn((id: string) => `https://drive.example/folder/${id}`),
    getFileUrl: jest.fn((id: string) => `https://drive.example/file/${id}`),
    uploadDocumentToCase: (...args: unknown[]) =>
      mockUploadDocumentToCase(...args),
  },
}));

import { Prisma } from '@prisma/client';

import { ADMIN_USER } from '../../helpers/fixtures';
import { P } from '@/lib/permissions';
import { logger } from '@/lib/logger';
import { batchGenerateDocuments } from '@/features/document/actions';

// 'armonia' en vez de TENANT.id (fixture compartido): resolveCenterFolderName
// solo reconoce los tenants reales de CENTRO_BY_TENANT, y 'tenant-test-id'
// no es uno — con ese id la función fallaba antes de llegar a Drive,
// enmascarado en los otros tests porque no revisan `result.data`.
const TENANT_ID = 'armonia';

describe('batchGenerateDocuments — reintentos en la subida a Drive (ruta manual)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetAllMocks();
    mockPrisma.imagenPrivada.findMany.mockImplementation(
      findManyDeImagenes(firmasDelCentro(TENANT_ID)),
    );
    jest.clearAllMocks();
    mockAuthenticateUser.mockResolvedValue({
      user: { ...ADMIN_USER, permissions: Object.values(P) },
      tenantId: TENANT_ID,
    });
    mockPrisma.case.findUnique.mockResolvedValue({
      id: 'case-1',
      caseNumber: 'INSOL-000001',
      debtorName: 'Juan Pérez',
      type: 'INSOLVENCY',
      // Carpeta v0 ya guardada: resolveCaseFolder la devuelve tal cual, sin
      // ir a Drive, que es lo que estos tests asumían de la ruta vieja.
      driveFolderId: 'case-folder-id',
      layoutVersion: 0,
      operatorId: ADMIN_USER.id,
      debtorId: 'debtor-1',
      tenantId: TENANT_ID,
      debtor: { name: 'Juan Pérez' },
      debts: [],
      assets: [],
      documents: [],
      libranzas: [],
      suspendedServices: [],
      dependents: [],
      legalProcesses: [],
      operator: ADMIN_USER,
    });
    // El registro de emisión guarda los datos usados antes de la fila.
    mockPrisma.documentDataSnapshot.upsert.mockResolvedValue({ id: 'snap-1' });
    // `registrarEmision` comprueba que el caso sea del centro antes de escribir.
    mockPrisma.case.findFirst.mockImplementation(async ({ where }: any) => ({
      id: where.id,
    }));
    mockPrisma.document.create.mockImplementation(({ data }: any) =>
      Promise.resolve({ id: 'doc-1', ...data }),
    );
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it('un fallo transitorio de Drive se recupera con reintento (antes se perdía sin avisar)', async () => {
    mockUploadDocumentToCase
      .mockRejectedValueOnce(new Error('ETIMEDOUT: Drive no respondió'))
      .mockResolvedValueOnce({
        fileId: 'file-1',
        fileUrl: 'https://drive.example/file/file-1',
      });

    const resultPromise = batchGenerateDocuments({
      caseId: 'case-1',
      templateIds: ['solicitud-insolvencia'],
      outputFormat: 'pdf',
    });

    // El backoff default de withRetry es 500ms para el 1er reintento.
    await jest.advanceTimersByTimeAsync(500);
    const result = await resultPromise;

    expect(mockUploadDocumentToCase).toHaveBeenCalledTimes(2);

    const data = result.data as {
      documents: Array<{ status: string; documentUrl: string }>;
    };
    expect(data.documents).toHaveLength(1);
    expect(data.documents[0].status).toBe('success');
    expect(data.documents[0].documentUrl).toBe(
      'https://drive.example/file/file-1',
    );

    // El registro en BD también tiene que llevar la URL del reintento
    // exitoso, no quedar con url vacía.
    expect(mockPrisma.document.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          url: 'https://drive.example/file/file-1',
          googleDriveId: 'file-1',
        }),
      }),
    );
  });

  it('agotados los reintentos, el documento es un error y no rompe el lote', async () => {
    mockUploadDocumentToCase.mockRejectedValue(
      new Error('ETIMEDOUT: Drive no respondió'),
    );

    const resultPromise = batchGenerateDocuments({
      caseId: 'case-1',
      templateIds: ['solicitud-insolvencia'],
      outputFormat: 'pdf',
    });

    // 3 intentos default: 1ro inmediato, 2do a los 500ms, 3ro a los 1000ms.
    await jest.advanceTimersByTimeAsync(500);
    await jest.advanceTimersByTimeAsync(1000);
    const result = await resultPromise;

    expect(mockUploadDocumentToCase).toHaveBeenCalledTimes(3);

    const data = result.data as {
      documents: Array<{ status: string; documentUrl: string; error?: string }>;
      successfulDocuments: number;
      failedDocuments: number;
    };
    expect(result.success).toBe(true);
    expect(data.documents).toHaveLength(1);
    // Antes quedaba como 'success' con URL vacía: el operador lo veía
    // generado y en Drive no estaba.
    expect(data.documents[0].status).toBe('error');
    expect(data.documents[0].error).toMatch(
      /No se subió a Google Drive: ETIMEDOUT/,
    );
    expect(data.successfulDocuments).toBe(0);
    expect(data.failedDocuments).toBe(1);
    expect(mockPrisma.document.create).not.toHaveBeenCalled();
  });

  it('si no se puede resolver la carpeta del caso, ningún documento queda como generado', async () => {
    // Caso sin carpeta guardada: resolveCaseFolder tiene que crearla, y Drive
    // la rechaza.
    const fila = await mockPrisma.case.findUnique();
    mockPrisma.case.findUnique.mockResolvedValue({
      ...fila,
      driveFolderId: null,
    });
    const { googleDriveService } = jest.requireMock('@/lib/google-drive');
    // Con status 403: no se reintenta (los temporizadores son falsos aquí).
    googleDriveService.createFolderHierarchy.mockRejectedValueOnce(
      Object.assign(new Error('Drive: 403 insufficientPermissions'), {
        status: 403,
      }),
    );

    const result = await batchGenerateDocuments({
      caseId: 'case-1',
      templateIds: ['solicitud-insolvencia'],
      outputFormat: 'pdf',
    });

    const data = result.data as {
      documents: Array<{ status: string; error?: string }>;
      successfulDocuments: number;
    };
    expect(data.documents).toHaveLength(1);
    expect(data.documents[0].status).toBe('error');
    expect(data.documents[0].error).toMatch(
      /no se pudo resolver la carpeta del caso \(Drive: 403 insufficientPermissions\)/,
    );
    expect(data.successfulDocuments).toBe(0);
    expect(mockUploadDocumentToCase).not.toHaveBeenCalled();
    expect(mockPrisma.document.create).not.toHaveBeenCalled();
  });

  describe('subcarpeta de destino (caso v1)', () => {
    beforeEach(async () => {
      const fila = await mockPrisma.case.findUnique();
      mockPrisma.case.findUnique.mockResolvedValue({
        ...fila,
        driveFolderId: 'case-folder-id',
        layoutVersion: 1,
      });
      mockUploadDocumentToCase.mockResolvedValue({
        fileId: 'file-1',
        fileUrl: 'https://drive.example/file/file-1',
      });
    });

    it('un fallo transitorio al crear la subcarpeta se reintenta y el documento llega a 01-Generados', async () => {
      const { googleDriveService } = jest.requireMock('@/lib/google-drive');
      googleDriveService.createFolderHierarchy
        .mockRejectedValueOnce(
          Object.assign(new Error('Drive 503 backendError'), { status: 503 }),
        )
        .mockResolvedValueOnce('generados-id');

      const resultPromise = batchGenerateDocuments({
        caseId: 'case-1',
        templateIds: ['solicitud-insolvencia'],
        outputFormat: 'pdf',
      });
      await jest.advanceTimersByTimeAsync(500);
      const result = await resultPromise;

      expect(googleDriveService.createFolderHierarchy).toHaveBeenCalledWith(
        ['01-Generados'],
        'case-folder-id',
        { caseId: 'case-1', tenantId: TENANT_ID },
      );
      expect(mockUploadDocumentToCase).toHaveBeenCalledTimes(1);
      expect(mockUploadDocumentToCase.mock.calls[0][2]).toBe('generados-id');
      const data = result.data as { documents: Array<{ status: string }> };
      expect(data.documents[0].status).toBe('success');
    });

    it('agotado el reintento, el documento es un error visible y no se sube a la raíz', async () => {
      const { googleDriveService } = jest.requireMock('@/lib/google-drive');
      googleDriveService.createFolderHierarchy.mockRejectedValue(
        Object.assign(new Error('Drive 503 backendError'), { status: 503 }),
      );

      const resultPromise = batchGenerateDocuments({
        caseId: 'case-1',
        templateIds: ['solicitud-insolvencia'],
        outputFormat: 'pdf',
      });
      await jest.advanceTimersByTimeAsync(500);
      await jest.advanceTimersByTimeAsync(1000);
      const result = await resultPromise;

      // 3 intentos de la subcarpeta y ninguna subida (antes: subía a la raíz).
      expect(
        googleDriveService.createFolderHierarchy.mock.calls.filter(
          ([ruta]: [string[]]) => ruta.join('/') === '01-Generados',
        ),
      ).toHaveLength(3);
      expect(mockUploadDocumentToCase).not.toHaveBeenCalled();
      expect(mockPrisma.document.create).not.toHaveBeenCalled();

      const data = result.data as {
        documents: Array<{ status: string; error?: string }>;
        successfulDocuments: number;
        failedDocuments: number;
      };
      expect(data.documents[0].status).toBe('error');
      expect(data.documents[0].error).toBe(
        'No se subió a Google Drive: no se pudo crear la subcarpeta 01-Generados (Drive 503 backendError).',
      );
      expect(data.successfulDocuments).toBe(0);
      expect(data.failedDocuments).toBe(1);
    });

    it('un error permanente (403) no se reintenta y queda visible', async () => {
      const { googleDriveService } = jest.requireMock('@/lib/google-drive');
      googleDriveService.createFolderHierarchy.mockRejectedValue(
        Object.assign(new Error('Drive 403 insufficientPermissions'), {
          status: 403,
        }),
      );

      const result = await batchGenerateDocuments({
        caseId: 'case-1',
        templateIds: ['solicitud-insolvencia'],
        outputFormat: 'pdf',
      });

      expect(googleDriveService.createFolderHierarchy).toHaveBeenCalledTimes(1);
      expect(mockUploadDocumentToCase).not.toHaveBeenCalled();
      const data = result.data as {
        documents: Array<{ status: string; error?: string }>;
      };
      expect(data.documents[0].error).toMatch(
        /no se pudo crear la subcarpeta 01-Generados \(Drive 403/,
      );
    });
  });

  it('agotados los reintentos, el log del fallo de subida es el mismo de antes', async () => {
    const errorSpy = jest.spyOn(logger, 'error');
    mockUploadDocumentToCase.mockRejectedValue(
      new Error('ETIMEDOUT: Drive no respondió'),
    );

    const resultPromise = batchGenerateDocuments({
      caseId: 'case-1',
      templateIds: ['solicitud-insolvencia'],
      outputFormat: 'pdf',
    });
    await jest.advanceTimersByTimeAsync(500);
    await jest.advanceTimersByTimeAsync(1000);
    await resultPromise;

    expect(errorSpy).toHaveBeenCalledWith(
      'Error uploading or saving document',
      expect.objectContaining({
        message: 'No se subió a Google Drive: ETIMEDOUT: Drive no respondió',
        cause: expect.objectContaining({
          message: 'ETIMEDOUT: Drive no respondió',
        }),
      }),
      expect.objectContaining({
        action: 'batch-generate-documents',
        caseId: 'case-1',
        variant: 'pdf',
      }),
    );
    errorSpy.mockRestore();
  });

  it('un fallo al guardar en BD no expone el mensaje crudo de Prisma', async () => {
    const errorSpy = jest.spyOn(logger, 'error');
    const errorDePrisma = new Error(
      'Invalid `prisma.document.create()` invocation: tabla "Document"',
    );
    mockUploadDocumentToCase.mockResolvedValue({
      fileId: 'file-1',
      fileUrl: 'https://drive.example/file/file-1',
    });
    mockPrisma.document.create.mockRejectedValue(errorDePrisma);

    const result = await batchGenerateDocuments({
      caseId: 'case-1',
      templateIds: ['solicitud-insolvencia'],
      outputFormat: 'pdf',
    });

    const data = result.data as {
      documents: Array<{ status: string; error?: string }>;
    };
    expect(data.documents[0].status).toBe('error');
    expect(data.documents[0].error).toBe(
      'No se pudo guardar el documento. Intenta generarlo de nuevo.',
    );
    // El detalle no se pierde: el error original va al log (y de ahí a Sentry).
    expect(errorSpy).toHaveBeenCalledWith(
      'Error saving generated document',
      errorDePrisma,
      expect.objectContaining({ caseId: 'case-1', variant: 'pdf' }),
    );
    errorSpy.mockRestore();
  });

  it('si falla el registro de la carpeta en BD, el motivo de Prisma no se muestra', async () => {
    // El pretty-print de Prisma imprime los argumentos de la operación: acá,
    // el ID de la carpeta de Drive y el del centro. `resolveCaseFolder` guarda
    // la carpeta nueva con un `updateMany` condicionado: el caso no tiene
    // carpeta guardada.
    const fila = await mockPrisma.case.findUnique();
    mockPrisma.case.findUnique.mockResolvedValue({
      ...fila,
      driveFolderId: null,
    });
    // Drive crea la carpeta; lo que falla es guardarla.
    const { googleDriveService } = jest.requireMock('@/lib/google-drive');
    googleDriveService.createFolderHierarchy.mockResolvedValue(
      'case-folder-id',
    );
    mockPrisma.case.updateMany.mockRejectedValueOnce(
      new Prisma.PrismaClientValidationError(
        'Invalid `prisma.case.updateMany()` invocation: driveFolderId: "case-folder-id", tenantId: "armonia"',
        { clientVersion: 'test' },
      ),
    );

    const result = await batchGenerateDocuments({
      caseId: 'case-1',
      templateIds: ['solicitud-insolvencia'],
      outputFormat: 'pdf',
    });

    const data = result.data as {
      documents: Array<{ status: string; error?: string }>;
    };
    expect(data.documents[0].status).toBe('error');
    expect(data.documents[0].error).toBe(
      'No se subió a Google Drive: no se pudo resolver la carpeta del caso.',
    );
    expect(data.documents[0].error).not.toContain('case-folder-id');
    expect(mockUploadDocumentToCase).not.toHaveBeenCalled();
    expect(mockPrisma.document.create).not.toHaveBeenCalled();
  });
});
