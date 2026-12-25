/**
 * Registro de emisión en el lote de /documents (`batchGenerateDocuments`).
 *
 * Es la ruta que más usan los operadores. Lo que tiene que valer:
 *  - el PDF y el DOCX de un documento se registran por separado, cada uno con
 *    su formato, su huella, el usuario y la solicitud del lote;
 *  - regenerar encadena cada formato con su propia revisión anterior;
 *  - las revisiones reemplazadas se mandan al historial una sola vez, al
 *    final del lote y después de registrarlas (`programarArchivoDeRevisiones`
 *    las deja para después de responder).
 *
 * La procedencia en sí (qué guarda cada fila) está en emision.test.ts.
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

jest.mock('@/lib/html-to-docx', () => ({
  batchHtmlToDocx: jest
    .fn()
    .mockResolvedValue([
      { filename: 'solicitud-insolvencia.docx', buffer: Buffer.from('docx') },
    ]),
}));

const mockProgramarArchivo = jest.fn();
jest.mock('@/features/document/historial', () => ({
  programarArchivoDeRevisiones: (...args: unknown[]) =>
    mockProgramarArchivo(...args),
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

import { ADMIN_USER } from '../../helpers/fixtures';
import { P } from '@/lib/permissions';
import { batchGenerateDocuments } from '@/features/document/actions';
import { sha256 } from '@/features/document/huella-plantilla';
import { PROCEDENCIA } from '@/features/document/emision';

const TENANT_ID = 'armonia';

function filasCreadas(): Array<Record<string, unknown>> {
  return mockPrisma.document.create.mock.calls.map(
    ([arg]: [{ data: Record<string, unknown> }]) => arg.data,
  );
}

describe('batchGenerateDocuments — registro de emisión', () => {
  const orden: string[] = [];

  beforeEach(() => {
    resetAllMocks();
    mockPrisma.imagenPrivada.findMany.mockImplementation(
      findManyDeImagenes(firmasDelCentro(TENANT_ID)),
    );
    jest.clearAllMocks();
    orden.length = 0;
    mockAuthenticateUser.mockResolvedValue({
      user: { ...ADMIN_USER, permissions: Object.values(P) },
      tenantId: TENANT_ID,
    });
    mockPrisma.case.findUnique.mockResolvedValue({
      id: 'case-1',
      caseNumber: 'INSOL-000001',
      debtorName: 'Juan Pérez',
      type: 'INSOLVENCY',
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
    mockPrisma.case.findFirst.mockImplementation(async ({ where }: any) => ({
      id: where.id,
    }));
    mockPrisma.documentDataSnapshot.upsert.mockResolvedValue({ id: 'snap-1' });
    let n = 0;
    mockPrisma.document.create.mockImplementation(async ({ data }: any) => {
      orden.push(`create:${data.outputFormat}`);
      return { id: `doc-${++n}`, ...data };
    });
    mockUploadDocumentToCase.mockImplementation(async (fileName: string) => ({
      fileId: `drive-${fileName.split('.').pop()}`,
      fileUrl: `https://drive.example/file/${fileName}`,
    }));
    mockProgramarArchivo.mockImplementation(async () => {
      orden.push('historial');
    });
  });

  it('PDF y DOCX: dos filas, cada una con su formato, su huella y el contexto del lote', async () => {
    const result = await batchGenerateDocuments({
      caseId: 'case-1',
      templateIds: ['solicitud-insolvencia'],
      outputFormat: 'both',
    });
    expect(result.success).toBe(true);

    const filas = filasCreadas();
    expect(filas).toHaveLength(2);
    const comun = {
      caseId: 'case-1',
      tenantId: TENANT_ID,
      provenance: PROCEDENCIA.REGISTRADA,
      templateKey: 'solicitud-insolvencia',
      templateVersion: '1.0.0',
      generatedById: ADMIN_USER.id,
      generationRequestId: 'req-1',
      dataSnapshotId: 'snap-1',
    };
    expect(filas[0]).toMatchObject({
      ...comun,
      outputFormat: 'pdf',
      outputSha256: sha256(Buffer.from('pdf')),
      currentKey: 'case-1:solicitud-insolvencia::pdf',
      googleDriveId: 'drive-pdf',
    });
    expect(filas[1]).toMatchObject({
      ...comun,
      outputFormat: 'docx',
      outputSha256: sha256(Buffer.from('docx')),
      currentKey: 'case-1:solicitud-insolvencia::docx',
      googleDriveId: 'drive-docx',
    });
  });

  it('la primera emisión no reemplaza nada', async () => {
    await batchGenerateDocuments({
      caseId: 'case-1',
      templateIds: ['solicitud-insolvencia'],
      outputFormat: 'both',
    });
    expect(mockProgramarArchivo).toHaveBeenCalledTimes(1);
    expect(mockProgramarArchivo).toHaveBeenCalledWith({
      tenantId: TENANT_ID,
      caseId: 'case-1',
      anteriorIds: [],
    });
  });

  it('regenerar: cada formato reemplaza a su anterior y el historial va una vez, al final', async () => {
    mockPrisma.document.findFirst.mockImplementation(async ({ where }: any) =>
      where.currentKey?.endsWith(':pdf')
        ? { id: 'viejo-pdf' }
        : where.currentKey?.endsWith(':docx')
          ? { id: 'viejo-docx' }
          : null,
    );

    await batchGenerateDocuments({
      caseId: 'case-1',
      templateIds: ['solicitud-insolvencia'],
      outputFormat: 'both',
    });

    expect(mockPrisma.document.update).toHaveBeenCalledWith({
      where: { id: 'viejo-pdf', tenantId: TENANT_ID },
      data: { supersededById: 'doc-1' },
    });
    expect(mockPrisma.document.update).toHaveBeenCalledWith({
      where: { id: 'viejo-docx', tenantId: TENANT_ID },
      data: { supersededById: 'doc-2' },
    });
    expect(mockProgramarArchivo).toHaveBeenCalledTimes(1);
    expect(mockProgramarArchivo).toHaveBeenCalledWith({
      tenantId: TENANT_ID,
      caseId: 'case-1',
      anteriorIds: ['viejo-pdf', 'viejo-docx'],
    });
    expect(orden).toEqual(['create:pdf', 'create:docx', 'historial']);
  });
});
