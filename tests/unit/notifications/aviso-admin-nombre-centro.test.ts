/**
 * El correo que avisa a los administradores de una acción nombra al centro por
 * su slug, no por el cuid.
 *
 * `createNotificationForAction` recibe el `tenantId` de la sesión, que en
 * producción es el cuid de `Tenant`. El asunto del correo lo mostraba tal cual:
 * «… Sistema Insolventic (cm3…)». Es el mismo patrón del enlace de activación
 * (`enlace-activacion-centro.test.ts`) y del cron de alertas (#225).
 */
jest.mock('next/cache', () => require('../../__mocks__/next-cache'));
jest.mock('next/headers', () => require('../../__mocks__/next-headers'));

const mockSendActionNotificationEmail = jest.fn().mockResolvedValue(true);
jest.mock('@/lib/email', () => ({
  emailService: {
    sendActionNotificationEmail: (...args: unknown[]) =>
      mockSendActionNotificationEmail(...args),
  },
}));

import type { PrismaClient } from '@prisma/client';
import { createNotificationForAction } from '@/features/notification/actions';

const CUID = 'cm3centroarmonia0000000001';

function prismaDePrueba(slug: string | null) {
  return {
    user: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ email: 'admin@armonia.test', name: 'Admin' }]),
    },
    notification: { createMany: jest.fn() },
    tenant: {
      findUnique: jest.fn().mockResolvedValue(slug ? { slug } : null),
    },
  } as unknown as PrismaClient;
}

// El correo sale después de responder (fire-and-forget): hay que esperarlo.
async function esperarElCorreo() {
  for (
    let i = 0;
    i < 20 && mockSendActionNotificationEmail.mock.calls.length === 0;
    i++
  ) {
    await new Promise((r) => setImmediate(r));
  }
}

const ACTOR = {
  name: 'Operadora',
  email: 'operadora@armonia.test',
  roleName: 'Operadora de Insolvencia',
  professionalCard: '123',
};

beforeEach(() => jest.clearAllMocks());

describe('aviso por correo a los administradores', () => {
  it('nombra al centro por su slug', async () => {
    const prisma = prismaDePrueba('armonia');

    await createNotificationForAction(
      'debtor_created',
      'Deudor',
      prisma,
      CUID,
      'deudor-1',
      undefined,
      [],
      ACTOR,
    );
    await esperarElCorreo();

    expect(mockSendActionNotificationEmail).toHaveBeenCalledTimes(1);
    const datos = mockSendActionNotificationEmail.mock.calls[0][1];
    expect(datos.database).toBe('armonia');
    expect(prisma.tenant.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: CUID } }),
    );
  });

  it('si el centro no aparece, el correo sale igual, con el identificador', async () => {
    const prisma = prismaDePrueba(null);

    await createNotificationForAction(
      'debtor_created',
      'Deudor',
      prisma,
      CUID,
      'deudor-1',
      undefined,
      [],
      ACTOR,
    );
    await esperarElCorreo();

    expect(mockSendActionNotificationEmail.mock.calls[0][1].database).toBe(
      CUID,
    );
  });
});
