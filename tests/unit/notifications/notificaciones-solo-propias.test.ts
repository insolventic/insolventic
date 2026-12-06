/**
 * Regresión de seguridad (revisión general 2026-12-05, 🟡-1): `getNotifications`
 * y `getNotificationStats` aceptaban un `userId` en la entrada y consultaban con
 * `userId || user.id`. Ninguna pantalla lo enviaba, pero una server action se
 * puede llamar a mano: cualquier usuario con «Ver notificaciones» leía las
 * notificaciones de otro usuario del mismo centro (número de caso y nombre del
 * deudor incluidos), saltándose la visibilidad por caso con que se crean.
 *
 * Aquí se llama a las dos actions como lo haría ese usuario, con el `userId`
 * de otro, y se comprueba que todas las consultas usan el de la sesión.
 */

process.env.JWT_SECRET = 'test-secret-key-for-unit-tests-only';

jest.mock('next/cache', () => require('../../__mocks__/next-cache'));

import mockPrisma, { resetAllMocks } from '../../__mocks__/prisma';
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: require('../../__mocks__/prisma').default,
}));

const mockAuthenticateUser = jest.fn();
jest.mock('@/features/auth/actions', () => ({
  authenticateUser: (...args: unknown[]) => mockAuthenticateUser(...args),
}));

jest.mock('@/lib/logger', () => ({
  logger: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  },
}));

import { TENANT } from '../../helpers/fixtures';
import {
  getNotifications,
  getNotificationStats,
} from '@/features/notification/actions';

const USUARIO_DE_LA_SESION = 'user-abogado';
const OTRO_USUARIO_DEL_CENTRO = 'user-administrador';

// La entrada tal como la mandaría alguien que llama a la action a mano: el
// tipo ya no admite `userId`, así que se fuerza.
const conUsuarioAjeno = <T extends object>(entrada: T) =>
  ({ ...entrada, userId: OTRO_USUARIO_DEL_CENTRO }) as unknown as T;

describe('notificaciones: cada usuario lee solo las suyas', () => {
  beforeEach(() => {
    resetAllMocks();
    mockAuthenticateUser.mockReset();
    jest.clearAllMocks();
    mockAuthenticateUser.mockResolvedValue({
      user: {
        id: USUARIO_DE_LA_SESION,
        name: 'Abogado de prueba',
        email: 'abogado@test.com',
        permissions: ['Ver notificaciones'],
      },
      tenantId: TENANT.id,
    });
    mockPrisma.notification.findMany.mockResolvedValue([]);
    mockPrisma.notification.count.mockResolvedValue(0);
    mockPrisma.notification.groupBy.mockResolvedValue([]);
  });

  it('getNotifications ignora un userId ajeno: lista y total con el de la sesión', async () => {
    const result = await getNotifications(
      conUsuarioAjeno({ limit: 50, offset: 0 }),
    );

    expect(result.success).toBe(true);
    expect(mockPrisma.notification.findMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.notification.count).toHaveBeenCalledTimes(1);
    for (const consulta of [
      mockPrisma.notification.findMany.mock.calls[0][0],
      mockPrisma.notification.count.mock.calls[0][0],
    ]) {
      expect(consulta.where).toMatchObject({
        userId: USUARIO_DE_LA_SESION,
        tenantId: TENANT.id,
      });
    }
  });

  it('getNotificationStats ignora un userId ajeno: total y desglose con el de la sesión', async () => {
    const result = await getNotificationStats(conUsuarioAjeno({}));

    expect(result.success).toBe(true);
    expect(mockPrisma.notification.count).toHaveBeenCalledTimes(1);
    expect(mockPrisma.notification.groupBy).toHaveBeenCalledTimes(1);
    for (const consulta of [
      mockPrisma.notification.count.mock.calls[0][0],
      mockPrisma.notification.groupBy.mock.calls[0][0],
    ]) {
      expect(consulta.where).toEqual({
        userId: USUARIO_DE_LA_SESION,
        tenantId: TENANT.id,
      });
    }
  });

  it('ninguna consulta menciona al otro usuario', async () => {
    await getNotifications(conUsuarioAjeno({ limit: 5, offset: 0 }));
    await getNotificationStats(conUsuarioAjeno({}));

    const todas = [
      ...mockPrisma.notification.findMany.mock.calls,
      ...mockPrisma.notification.count.mock.calls,
      ...mockPrisma.notification.groupBy.mock.calls,
    ];
    expect(todas.length).toBeGreaterThan(0);
    expect(JSON.stringify(todas)).not.toContain(OTRO_USUARIO_DEL_CENTRO);
  });
});
