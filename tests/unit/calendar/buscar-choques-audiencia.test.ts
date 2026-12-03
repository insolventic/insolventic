/**
 * `buscarChoquesDeAudiencia`: el aviso de choque de horario no puede convertirse
 * en una forma de ver casos ajenos.
 *
 * - Exige el mismo permiso que programar (`Editar casos`) y acceso al caso.
 * - Busca solo en el centro de la sesión, del mismo operador, sin el propio
 *   caso y entre casos abiertos.
 * - De un caso que el usuario no alcanza a ver devuelve solo la hora.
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
}));

jest.mock('@/lib/logger', () => ({
  logger: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  },
}));

import { P } from '@/lib/permissions';
import { CaseAccessError } from '@/features/case/case-access';
import { buscarChoquesDeAudiencia } from '@/features/calendar/actions';

const TENANT_ID = 'tenant-1';
const OPERADOR = 'operador-1';
const dia = (ymd: string) => new Date(`${ymd}T12:00:00.000Z`);

const CASO = {
  id: 'caso-1',
  caseNumber: 'INS-1',
  debtorName: 'Deudor 1',
  phase: 'En negociación',
  version: 1,
  operatorId: OPERADOR,
  debtorId: 'deudor-1',
  hearingDate: null,
  hearingTime: null,
  firstHearingDate: null,
  firstHearingTime: null,
};

const otro = (id: string, debtorId: string, hora: string) => ({
  ...CASO,
  id,
  caseNumber: `INS-${id}`,
  debtorName: `Deudor ${id}`,
  debtorId,
  hearingDate: dia('2099-11-20'),
  hearingTime: hora,
});

function sesion(permissions: string[]) {
  mockAuthenticateUser.mockResolvedValue({
    user: { id: 'yo', email: 'yo@centro.test', permissions },
    tenantId: TENANT_ID,
  });
}

const buscar = () =>
  buscarChoquesDeAudiencia({
    caseId: 'caso-1',
    fecha: '2099-11-20',
    hora: '10:00',
  });

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
  mockAssertCaseAccessOnRow.mockResolvedValue(undefined);
  (mockPrisma.case.findUnique as jest.Mock).mockResolvedValue(CASO);
  (mockPrisma.case.findMany as jest.Mock).mockResolvedValue([]);
});

describe('buscarChoquesDeAudiencia', () => {
  it('sin permiso de editar casos no consulta nada', async () => {
    sesion([P.VER_TODOS_CASOS]);

    const r = await buscar();

    expect(r.success).toBe(false);
    expect(mockPrisma.case.findMany).not.toHaveBeenCalled();
  });

  it('busca en el centro de la sesión, del mismo operador, sin el propio caso y entre casos abiertos', async () => {
    sesion([P.EDITAR_CASOS, P.VER_TODOS_CASOS]);

    await buscar();

    const { where } = (mockPrisma.case.findMany as jest.Mock).mock.calls[0][0];
    expect(where.tenantId).toBe(TENANT_ID);
    expect(where.operatorId).toBe(OPERADOR);
    expect(where.id).toEqual({ not: 'caso-1' });
    // Abiertos (whereCasoAbierto) y con audiencia cerca de la fecha.
    expect(JSON.stringify(where.AND)).toContain('notIn');
    expect(JSON.stringify(where.AND)).toContain('hearingDate');
  });

  it('con alcance a todo el centro, devuelve los datos del caso que choca', async () => {
    sesion([P.EDITAR_CASOS, P.VER_TODOS_CASOS]);
    (mockPrisma.case.findMany as jest.Mock).mockResolvedValue([
      otro('9', 'deudor-9', '10:30'),
    ]);

    const r = await buscar();

    expect(r).toEqual({
      success: true,
      choques: [
        {
          hora: '10:30',
          caso: { caseNumber: 'INS-9', debtorName: 'Deudor 9' },
        },
      ],
    });
  });

  it('de un caso que no alcanza a ver devuelve solo la hora', async () => {
    // Alcance de cliente: ve los casos de su deudor y nada más.
    sesion([P.EDITAR_CASOS, P.VER_CASOS_CLIENTE]);
    (mockPrisma.debtor.findFirst as jest.Mock).mockResolvedValue({
      id: 'deudor-1',
    });
    (mockPrisma.case.findMany as jest.Mock).mockResolvedValue([
      otro('propio', 'deudor-1', '10:15'),
      otro('ajeno', 'deudor-9', '10:45'),
    ]);

    const r = await buscar();

    expect(r.choques).toEqual([
      {
        hora: '10:15',
        caso: { caseNumber: 'INS-propio', debtorName: 'Deudor propio' },
      },
      { hora: '10:45', caso: null },
    ]);
    expect(JSON.stringify(r)).not.toContain('Deudor ajeno');
    expect(JSON.stringify(r)).not.toContain('INS-ajeno');
  });

  it('un caso sin operador no puede chocar con nada', async () => {
    sesion([P.EDITAR_CASOS, P.VER_TODOS_CASOS]);
    (mockPrisma.case.findUnique as jest.Mock).mockResolvedValue({
      ...CASO,
      operatorId: null,
    });

    const r = await buscar();

    expect(r).toEqual({ success: true, choques: [] });
    expect(mockPrisma.case.findMany).not.toHaveBeenCalled();
  });

  it('sin acceso al caso responde como si no existiera', async () => {
    sesion([P.EDITAR_CASOS, P.VER_CASOS_PROPIOS]);
    mockAssertCaseAccessOnRow.mockRejectedValue(
      new CaseAccessError('forbidden'),
    );

    const r = await buscar();

    expect(r).toEqual({ success: false, error: 'Caso no encontrado' });
    expect(mockPrisma.case.findMany).not.toHaveBeenCalled();
  });
});
