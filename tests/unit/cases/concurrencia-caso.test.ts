/**
 * Escrituras concurrentes sobre un caso (N-A1-04, C4 y N-A1-05 del
 * diagnóstico del 2026-11-12).
 *
 * - El cambio de fase se escribe solo si el caso sigue en la fase con que se
 *   validó la transición.
 * - La edición se escribe solo si la fila sigue en la versión leída dentro de
 *   la transacción.
 * - La edición no cambia el tipo de caso.
 *
 * El mock de Prisma no evalúa el `where`: lo que se prueba es que la condición
 * llega a la base y qué hace la action cuando la base no encuentra la fila.
 * La semántica real del `where` la da Postgres.
 */

process.env.JWT_SECRET = 'test-secret-key-for-unit-tests-only';

jest.mock('next/headers', () => require('../../__mocks__/next-headers'));
jest.mock('next/cache', () => require('../../__mocks__/next-cache'));
jest.mock('next/navigation', () => require('../../__mocks__/next-navigation'));

import mockPrisma, { resetAllMocks } from '../../__mocks__/prisma';
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: require('../../__mocks__/prisma').default,
}));

const mockAuthenticateUser = jest.fn();
jest.mock('@/features/auth/actions', () => ({
  authenticateUser: (...args: unknown[]) => mockAuthenticateUser(...args),
}));

const mockGenerateAdmission = jest.fn().mockResolvedValue([]);
jest.mock('@/features/document/generate-documents', () => ({
  generateDocumentsForNewCase: jest.fn().mockResolvedValue(undefined),
  generateDocumentsForAdmission: (...args: unknown[]) =>
    mockGenerateAdmission(...args),
  generateDocumentsForAgreement: jest.fn().mockResolvedValue([]),
  generateDocumentsForFailure: jest.fn().mockResolvedValue([]),
}));
jest.mock('@/features/notification/actions', () => ({
  createNotificationForAction: jest.fn().mockResolvedValue(undefined),
}));
const mockCreateAuditLog = jest.fn().mockResolvedValue(undefined);
jest.mock('@/features/audit-log/registro', () => ({
  createAuditLog: (...args: unknown[]) => mockCreateAuditLog(...args),
}));
jest.mock('@/features/payment/actions', () => ({
  generatePaymentSchedule: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('@/features/document/case-folder', () => ({
  resolveCaseFolder: jest.fn().mockResolvedValue('drive-folder-1'),
}));

import { Prisma } from '@prisma/client';

import { P } from '@/lib/permissions';
import { updateCase, updateCasePhase } from '@/features/case/actions';
import {
  MENSAJE_CASO_MODIFICADO,
  MENSAJE_FASE_CAMBIADA,
  MENSAJE_TIPO_INMUTABLE,
} from '@/features/case/concurrencia';
import { TENANT, ADMIN_USER, DEBTOR, CASE_DATA } from '../../helpers/fixtures';

function comoAdministrador() {
  mockAuthenticateUser.mockResolvedValue({
    user: { ...ADMIN_USER, permissions: Object.values(P) },
    tenantId: TENANT.id,
  });
}

function filaNoEncontrada() {
  return new Prisma.PrismaClientKnownRequestError('No record was found', {
    code: 'P2025',
    clientVersion: 'test',
  });
}

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
  mockPrisma.user.findFirst.mockResolvedValue({ id: 'user-del-centro' });
  mockPrisma.debtor.findFirst.mockResolvedValue({ id: 'deudor-del-centro' });
  comoAdministrador();
});

describe('updateCasePhase — la transición se escribe contra la fase leída', () => {
  const caso = (phase: string | null) => ({
    id: 'case-1',
    phase,
    caseNumber: 'INSOL-000001',
    debtorName: 'Juan Pérez',
    driveFolderId: 'drive-folder-1',
  });

  it('condiciona la escritura a la fase de origen y sube la versión', async () => {
    mockPrisma.case.findUnique.mockResolvedValue(caso('Inicial'));
    mockPrisma.case.updateMany.mockResolvedValue({ count: 1 });

    const result = await updateCasePhase({
      caseId: 'case-1',
      newPhase: 'Admisión',
    });

    expect(result).toEqual({ success: true });
    expect(mockPrisma.case.updateMany).toHaveBeenCalledWith({
      where: { id: 'case-1', tenantId: TENANT.id, phase: 'Inicial' },
      data: { phase: 'Admisión', version: { increment: 1 } },
    });
  });

  it('un expediente legacy sin fase se condiciona a phase NULL, no a "Inicial"', async () => {
    mockPrisma.case.findUnique.mockResolvedValue(caso(null));
    mockPrisma.case.updateMany.mockResolvedValue({ count: 1 });

    await updateCasePhase({ caseId: 'case-1', newPhase: 'Admisión' });

    expect(mockPrisma.case.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'case-1', tenantId: TENANT.id, phase: null },
      }),
    );
  });

  it('si otro cambió la fase en el intermedio, no audita, no genera y lo dice', async () => {
    mockPrisma.case.findUnique.mockResolvedValue(caso('Inicial'));
    // La fila ya no está en "Inicial": la base no actualiza nada.
    mockPrisma.case.updateMany.mockResolvedValue({ count: 0 });

    const result = await updateCasePhase({
      caseId: 'case-1',
      newPhase: 'Admisión',
    });

    expect(result).toEqual({ success: false, error: MENSAJE_FASE_CAMBIADA });
    expect(mockCreateAuditLog).not.toHaveBeenCalled();
    expect(mockGenerateAdmission).not.toHaveBeenCalled();
  });
});

describe('updateCase — bloqueo optimista atómico y tipo inmutable', () => {
  const payload = {
    id: 'case-1',
    version: 3,
    debtorId: DEBTOR.id,
    operatorId: ADMIN_USER.id,
    type: 'INSOLVENCY' as const,
    attorney: 'Nuevo apoderado',
  };

  const leida = (overrides: Record<string, unknown> = {}) => ({
    version: 3,
    phase: 'Inicial',
    type: 'INSOLVENCY',
    filingDate: null,
    createdDate: new Date('2026-03-01T12:00:00Z'),
    ...overrides,
  });

  beforeEach(() => {
    mockPrisma.case.update.mockResolvedValue({
      ...CASE_DATA,
      id: 'case-1',
      phase: 'Inicial',
    });
  });

  it('escribe solo si la fila sigue en la versión leída', async () => {
    mockPrisma.case.findUnique.mockResolvedValue(leida());

    const result = await updateCase(payload);

    expect(result.success).toBe(true);
    expect(mockPrisma.case.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'case-1', tenantId: TENANT.id, version: 3 },
      }),
    );
  });

  it('sin versión del cliente, igual se condiciona a la versión leída', async () => {
    mockPrisma.case.findUnique.mockResolvedValue(leida({ version: 7 }));

    await updateCase({ ...payload, version: undefined });

    expect(mockPrisma.case.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'case-1', tenantId: TENANT.id, version: 7 },
      }),
    );
  });

  it('si otro escribió entre la lectura y la escritura, devuelve el aviso de recarga', async () => {
    mockPrisma.case.findUnique.mockResolvedValue(leida());
    mockPrisma.case.update.mockRejectedValue(filaNoEncontrada());

    const result = await updateCase(payload);

    expect(result).toEqual({ success: false, error: MENSAJE_CASO_MODIFICADO });
    expect(mockCreateAuditLog).not.toHaveBeenCalled();
  });

  it('la versión vieja del cliente se rechaza antes de escribir', async () => {
    mockPrisma.case.findUnique.mockResolvedValue(leida({ version: 4 }));

    const result = await updateCase(payload);

    expect(result).toEqual({ success: false, error: MENSAJE_CASO_MODIFICADO });
    expect(mockPrisma.case.update).not.toHaveBeenCalled();
  });

  it('no cambia el tipo de caso', async () => {
    mockPrisma.case.findUnique.mockResolvedValue(leida());

    const result = await updateCase({ ...payload, type: 'CONCILIATION' });

    expect(result).toEqual({ success: false, error: MENSAJE_TIPO_INMUTABLE });
    expect(mockPrisma.case.update).not.toHaveBeenCalled();
  });

  it('el mismo tipo pasa, aunque la fila legacy lo guarde en español', async () => {
    mockPrisma.case.findUnique.mockResolvedValue(
      leida({ type: 'Insolvencia' }),
    );

    const result = await updateCase(payload);

    expect(result.success).toBe(true);
  });

  it('`type` no llega al update aunque venga en el payload', async () => {
    mockPrisma.case.findUnique.mockResolvedValue(leida());

    await updateCase(payload);

    const data = (mockPrisma.case.update as jest.Mock).mock.calls[0][0].data;
    expect(data).not.toHaveProperty('type');
  });
});
