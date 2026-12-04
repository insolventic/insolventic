/**
 * La fecha de un pago se guarda y se muestra como el día de Colombia.
 *
 * `registerPayment` guardaba `new Date('2026-12-03')`, la medianoche UTC. La
 * pantalla la formateaba con la zona del navegador, y en Colombia eso todavía
 * es el 2 de diciembre: el pago se veía un día antes de lo que se escribió.
 *
 * Ahora se guarda al mediodía UTC (`parseDateOnly`), y las dos pantallas y el
 * Excel formatean con `formatDateColombia`, que además lee las filas viejas
 * (medianoche UTC exacta) como un día del calendario.
 */

jest.mock('next/headers', () => require('../../__mocks__/next-headers'));
jest.mock('next/cache', () => require('../../__mocks__/next-cache'));
jest.mock('next/navigation', () => require('../../__mocks__/next-navigation'));

const mockPaymentCreate = jest.fn();
const mockCaseFindUnique = jest.fn();
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    payment: { create: (...a: unknown[]) => mockPaymentCreate(...a) },
    case: { findUnique: (...a: unknown[]) => mockCaseFindUnique(...a) },
  },
}));

jest.mock('@/features/auth/actions', () => ({
  authenticateUser: jest.fn(),
}));
jest.mock('@/features/audit-log/registro', () => ({
  createAuditLog: jest.fn(),
}));
jest.mock('@/lib/google-drive', () => ({ googleDriveService: {} }));

import { authenticateUser } from '@/features/auth/actions';
import { registerPayment } from '@/features/payment/actions';
import { formatDateColombia } from '@/lib/date-colombia';
import { P } from '@/lib/permissions';

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  (authenticateUser as jest.Mock).mockResolvedValue({
    user: {
      id: 'user-1',
      name: 'Operador',
      professionalCard: '123',
      permissions: [P.REGISTRAR_PAGOS, P.VER_TODOS_CASOS],
    },
    tenantId: 'tenant-1',
  });
  mockCaseFindUnique.mockResolvedValue({
    id: 'caso-1',
    caseNumber: 'C-1',
    debtorName: 'Deudor',
    debtorId: 'deudor-1',
    operatorId: 'user-1',
  });
  mockPaymentCreate.mockResolvedValue({ id: 'pago-1' });
});

afterEach(() => jest.restoreAllMocks());

const registrar = (paymentDate: string) =>
  registerPayment({ caseId: 'caso-1', amount: 100_000, paymentDate });

/** Las opciones de las dos pantallas de pagos. */
const PANTALLA: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
};

describe('fecha de pago', () => {
  it('registerPayment guarda el día escrito al mediodía UTC, no a la medianoche', async () => {
    const r = await registrar('2026-12-03');

    expect(r.success).toBe(true);
    const { paymentDate } = mockPaymentCreate.mock.calls[0][0].data;
    expect(paymentDate.toISOString()).toBe('2026-12-03T12:00:00.000Z');
    // Y en pantalla sale el mismo día.
    expect(formatDateColombia(paymentDate, PANTALLA)).toMatch(/^3 .*dic/);
  });

  it('una fecha que no se puede leer se rechaza sin crear el pago', async () => {
    const r = await registrar('no-es-fecha');

    expect(r).toEqual({
      success: false,
      error: 'La fecha de pago no es válida',
    });
    expect(mockPaymentCreate).not.toHaveBeenCalled();
  });

  it('las filas viejas, guardadas a la medianoche UTC, se siguen viendo en su día', () => {
    expect(
      formatDateColombia(new Date('2026-12-03T00:00:00.000Z'), PANTALLA),
    ).toMatch(/^3 .*dic/);
    // Como llegan al cliente: serializadas.
    expect(formatDateColombia('2026-12-03T00:00:00.000Z', PANTALLA)).toMatch(
      /^3 .*dic/,
    );
  });

  it('un pago marcado como pagado a las 21:30 de Colombia sale en ese día, no en el siguiente', () => {
    // markPaymentPaid guarda el instante real: 02:30 UTC del 4 = 21:30 del 3.
    const instante = new Date('2026-12-04T02:30:00.000Z');
    expect(formatDateColombia(instante, PANTALLA)).toMatch(/^3 .*dic/);
    expect(
      formatDateColombia(instante, {
        day: 'numeric',
        month: 'numeric',
        year: 'numeric',
      }),
    ).toBe('3/12/2026');
  });
});
