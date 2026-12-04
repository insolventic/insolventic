/**
 * Los correos de las alertas se esperan antes de que el escaneo termine.
 *
 * Salían con `void sendXxxEmail(...)`: el escaneo devolvía, la ruta del cron
 * respondía y, en serverless, la función podía congelarse con los envíos a
 * medio camino, sin error ni rastro (B5 del issue #242). Ahora cada escaneo
 * los espera, de a 3 a la vez para no abrir decenas de conexiones SMTP.
 *
 * Los correos siguen apagados por defecto (`ALERTS_EMAIL_ENABLED`): esto es
 * lo que hace falta antes de encenderlos.
 */

const mockSendAlertEmail = jest.fn();
jest.mock('@/lib/email', () => ({
  emailService: {
    sendAlertEmail: (...a: unknown[]) => mockSendAlertEmail(...a),
  },
}));
jest.mock('@/lib/logger', () => ({
  logger: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  },
}));

import mockPrisma, { resetAllMocks } from '../../__mocks__/prisma';
import { logger } from '@/lib/logger';
import {
  scanOverduePayments,
  scanUpcomingHearings,
} from '@/features/notification/alerts';

const AHORA = new Date('2026-04-15T10:00:00.000Z');

/** N pagos vencidos, cada uno de un operador distinto. */
function pagosVencidos(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `pay-${i}`,
    amount: { toString: () => '500000' },
    dueDate: new Date(AHORA.getTime() - 24 * 60 * 60 * 1000),
    status: 'pendiente',
    case: {
      id: `case-${i}`,
      caseNumber: `C-${i}`,
      debtorName: 'Deudor',
      operatorId: `op-${i}`,
    },
  }));
}

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
  jest.setSystemTime(AHORA);
  process.env.ALERTS_EMAIL_ENABLED = 'true';
  mockPrisma.notification.findMany.mockResolvedValue([]);
  mockPrisma.notification.create.mockResolvedValue({ id: 'n' });
  mockPrisma.payment.updateMany.mockResolvedValue({ count: 0 });
  mockPrisma.user.findUnique.mockResolvedValue({
    email: 'operador@centro.test',
    name: 'Operador',
  });
});

afterEach(() => {
  jest.useRealTimers();
  delete process.env.ALERTS_EMAIL_ENABLED;
});

/** Deja correr las promesas pendientes. */
const vaciar = () => new Promise((r) => setImmediate(r));

describe('correos de las alertas', () => {
  it('el escaneo no termina hasta que salieron sus correos', async () => {
    mockPrisma.payment.findMany.mockResolvedValue(pagosVencidos(2));
    const liberar: Array<() => void> = [];
    mockSendAlertEmail.mockImplementation(
      () => new Promise<boolean>((r) => liberar.push(() => r(true))),
    );

    let terminado = false;
    const escaneo = scanOverduePayments(mockPrisma as never, 't1').then((r) => {
      terminado = true;
      return r;
    });
    for (let i = 0; i < 10; i++) await vaciar();

    expect(mockSendAlertEmail).toHaveBeenCalledTimes(2);
    expect(terminado).toBe(false);

    liberar.forEach((l) => l());
    const r = await escaneo;
    expect(terminado).toBe(true);
    expect(r.created).toBe(2);
  });

  it('manda de a 3 a la vez, y los manda todos', async () => {
    mockPrisma.payment.findMany.mockResolvedValue(pagosVencidos(10));
    let enVuelo = 0;
    let maximo = 0;
    mockSendAlertEmail.mockImplementation(async () => {
      enVuelo++;
      maximo = Math.max(maximo, enVuelo);
      await vaciar();
      enVuelo--;
      return true;
    });

    await scanOverduePayments(mockPrisma as never, 't1');

    expect(mockSendAlertEmail).toHaveBeenCalledTimes(10);
    expect(maximo).toBe(3);
  });

  it('un correo que falla no corta los demás ni cuenta como alerta fallida', async () => {
    mockPrisma.payment.findMany.mockResolvedValue(pagosVencidos(4));
    mockSendAlertEmail
      .mockRejectedValueOnce(new Error('SMTP caído'))
      .mockResolvedValue(true);

    const r = await scanOverduePayments(mockPrisma as never, 't1');

    expect(mockSendAlertEmail).toHaveBeenCalledTimes(4);
    expect(r).toMatchObject({ created: 4, errors: 0 });
    expect(logger.error).toHaveBeenCalledWith(
      'No se pudo enviar el correo de pago vencido',
      expect.any(Error),
      expect.anything(),
    );
  });

  it('las audiencias también esperan sus correos', async () => {
    mockPrisma.case.findMany.mockResolvedValue([
      {
        id: 'case-1',
        caseNumber: 'C-1',
        debtorName: 'Deudor',
        hearingDate: new Date(AHORA.getTime() + 12 * 60 * 60 * 1000),
        hearingTime: null,
        firstHearingDate: null,
        firstHearingTime: null,
        operatorId: 'op-1',
      },
    ]);
    let enviado = false;
    mockSendAlertEmail.mockImplementation(async () => {
      await vaciar();
      enviado = true;
      return true;
    });

    await scanUpcomingHearings(mockPrisma as never, 't1');

    expect(enviado).toBe(true);
  });

  it('con los correos apagados no manda nada', async () => {
    delete process.env.ALERTS_EMAIL_ENABLED;
    mockPrisma.payment.findMany.mockResolvedValue(pagosVencidos(3));

    const r = await scanOverduePayments(mockPrisma as never, 't1');

    expect(r.created).toBe(3);
    expect(mockSendAlertEmail).not.toHaveBeenCalled();
  });
});
