/**
 * El correo de alta de un usuario identifica al centro por su slug.
 *
 * `createUser` armaba el enlace de activación con `db=<tenantId>`, que en
 * producción es el cuid de `Tenant`. La pantalla de nueva contraseña solo
 * reconoce los slugs de `TENANT_THEMES`: con el cuid, en un navegador sin
 * centro guardado, redirigía al inicio y el usuario nuevo no podía activar la
 * cuenta. El asunto del correo mostraba el cuid. Es el mismo patrón que el cron
 * de alertas (#225).
 *
 * El camino completo contra Postgres está en
 * `tests/db/enlace-activacion.db.test.ts`.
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
  authenticateUser: (...args: unknown[]) => mockAuthenticateUser(...args),
}));
jest.mock('@/features/notification/actions', () => ({
  createNotificationForAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/audit-log/registro', () => ({
  createAuditLog: jest.fn().mockResolvedValue(undefined),
}));
const mockSendUserCreatedEmail = jest.fn().mockResolvedValue(true);
jest.mock('@/lib/email', () => ({
  emailService: {
    sendUserCreatedEmail: (...args: unknown[]) =>
      mockSendUserCreatedEmail(...args),
  },
}));

import { createUser } from '@/features/user/actions';
import { P } from '@/lib/permissions';
import { TENANT_THEMES } from '@/lib/tenant-theme';

// Como en producción: el id del centro es un cuid y no se parece al slug.
const CUID = 'cm3centroarmonia0000000001';
const SLUG = 'armonia';

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
  mockAuthenticateUser.mockResolvedValue({
    user: {
      id: 'admin',
      name: 'Admin',
      email: 'admin@armonia.test',
      roleName: 'Administrador',
      professionalCard: '',
      permissions: [P.CREAR_USUARIOS],
    },
    tenantId: CUID,
    tenantSlug: SLUG,
  });
  mockPrisma.role.findFirst.mockResolvedValue({
    id: 'rol',
    name: 'Usuario',
    permissions: [],
  });
  mockPrisma.user.create.mockImplementation(
    async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'nuevo',
      ...data,
      roleId: 'rol',
      role: { name: 'Usuario' },
      lastLogin: null,
      createdDate: new Date(),
    }),
  );
});

async function crear() {
  const r = await createUser({
    name: 'Usuaria Nueva',
    email: 'nueva@armonia.test',
    phone: '3000000000',
    address: 'Calle 1',
    professionalCard: 'N/A',
    roleId: 'rol',
  });
  expect(r.error).toBeUndefined();
  expect(mockSendUserCreatedEmail).toHaveBeenCalledTimes(1);
  return mockSendUserCreatedEmail.mock.calls[0][1] as {
    activationUrl: string;
    database: string;
  };
}

describe('el correo de alta de un usuario', () => {
  it('el enlace lleva el slug del centro, que la pantalla de nueva contraseña reconoce', async () => {
    const { activationUrl } = await crear();
    const db = new URL(activationUrl).searchParams.get('db');

    expect(db).toBe(SLUG);
    expect(db).not.toBe(CUID);
    // Es la comprobación de `reset-password-form.tsx`: sin esto, redirige a /.
    expect(TENANT_THEMES[db!]).toBeDefined();
  });

  it('el correo nombra al centro por su slug, no por el cuid', async () => {
    const { database } = await crear();
    expect(database).toBe(SLUG);
  });

  it('el token se guarda con el id del centro, que es con lo que lo valida resetPassword', async () => {
    await crear();
    const { data } = mockPrisma.passwordResetToken.create.mock.calls[0][0];
    expect(data.tenantId).toBe(CUID);
  });
});
