/**
 * Unit test: nivel del log cuando `programarAudiencia` / `cancelarAudiencia`
 * fallan.
 *
 * Un acceso denegado (`assertCaseAccessOnRow` lanza `CaseAccessError`) es un
 * evento esperado: va a `logger.info` y no a Sentry (`CLAUDE.md`, Logger
 * Pattern). Lo inesperado sigue en `logger.error`. La respuesta al usuario es
 * la misma en los dos casos.
 */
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
  authenticateUser: (...a: unknown[]) => mockAuthenticateUser(...a),
}));

const mockAssertCaseAccessOnRow = jest.fn();
jest.mock('@/features/case/case-access', () => ({
  ...jest.requireActual('@/features/case/case-access'),
  assertCaseAccessOnRow: (...a: unknown[]) => mockAssertCaseAccessOnRow(...a),
  findUserIdsWhoCanSeeCase: jest.fn().mockResolvedValue([]),
}));

jest.mock('@/features/audit-log/registro', () => ({
  createAuditLog: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/notification/actions', () => ({
  createNotificationForAction: jest.fn().mockResolvedValue(undefined),
}));

const mockLogger = {
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
};
jest.mock('@/lib/logger', () => ({ logger: mockLogger }));

import { ADMIN_USER } from '../../helpers/fixtures';
import { P } from '@/lib/permissions';
import { CaseAccessError } from '@/features/case/case-access';
import {
  cancelarAudiencia,
  programarAudiencia,
} from '@/features/calendar/actions';

const TENANT_ID = 'tenant-1';

const acciones = [
  {
    nombre: 'programarAudiencia',
    llamar: () =>
      programarAudiencia({
        caseId: 'caso-1',
        fecha: '2026-12-15',
        hora: '09:00',
      }),
    mensajeInfo: 'Programación de audiencia denegada',
    mensajeError: 'No se pudo programar la audiencia',
  },
  {
    nombre: 'cancelarAudiencia',
    llamar: () => cancelarAudiencia({ caseId: 'caso-1' }),
    mensajeInfo: 'Cancelación de audiencia denegada',
    mensajeError: 'No se pudo cancelar la audiencia',
  },
];

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
  mockAuthenticateUser.mockResolvedValue({
    user: { ...ADMIN_USER, permissions: Object.values(P) },
    tenantId: TENANT_ID,
  });
  mockPrisma.case.findUnique.mockResolvedValue({
    id: 'caso-1',
    operatorId: 'otro',
    debtorId: 'deudor-1',
    phase: 'En negociación',
    version: 1,
    hearingDate: new Date('2026-12-01T00:00:00Z'),
    hearingTime: '09:00',
    firstHearingDate: null,
    firstHearingTime: null,
  });
});

describe.each(acciones)(
  '$nombre — nivel del log al fallar',
  ({ nombre, llamar, mensajeInfo, mensajeError }) => {
    it('un acceso denegado va a info, no a error (Sentry); la respuesta no cambia', async () => {
      mockAssertCaseAccessOnRow.mockRejectedValue(
        new CaseAccessError('forbidden'),
      );

      const resultado = await llamar();

      expect(resultado).toEqual({
        success: false,
        error: 'No tienes permisos para acceder a este caso',
      });
      expect(mockLogger.error).not.toHaveBeenCalled();
      expect(mockLogger.info).toHaveBeenCalledWith(mensajeInfo, {
        action: nombre,
        caseId: 'caso-1',
        reason: 'forbidden',
      });
      expect(mockPrisma.case.updateMany).not.toHaveBeenCalled();
    });

    it('un fallo inesperado sigue yendo a logger.error', async () => {
      const fallo = new Error('Conexión perdida');
      mockPrisma.case.findUnique.mockRejectedValue(fallo);

      const resultado = await llamar();

      expect(resultado).toEqual({ success: false, error: 'Conexión perdida' });
      expect(mockLogger.error).toHaveBeenCalledWith(mensajeError, fallo, {
        action: nombre,
        caseId: 'caso-1',
      });
      expect(mockLogger.info).not.toHaveBeenCalled();
    });
  },
);
