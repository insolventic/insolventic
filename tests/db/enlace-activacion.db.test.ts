/**
 * El enlace de activación que recibe un usuario nuevo funciona, contra
 * Postgres real.
 *
 * El bug (2026-12-03): `createUser` armaba el enlace con `db=<tenantId>`, el
 * cuid del centro. La pantalla de nueva contraseña y `resetPassword` buscan el
 * centro por su slug, así que el enlace no servía: en un navegador sin centro
 * guardado, la pantalla redirigía al inicio. Los tests unitarios no lo veían
 * porque su `tenantId` de mentira era igual al slug. Acá el centro tiene un
 * cuid distinto del slug, como en producción.
 *
 * El test sigue el camino entero:
 * 1. crea el usuario;
 * 2. toma el enlace del correo;
 * 3. lo canjea con `resetPassword`, con el `db` del enlace como centro.
 */

jest.mock('next/headers', () => require('../__mocks__/next-headers'));
jest.mock('next/cache', () => require('../__mocks__/next-cache'));

import prisma from '@/lib/prisma';
import { P } from '@/lib/permissions';
import { emailService } from '@/lib/email';
import { _resetRateLimitStore } from '@/lib/rate-limit';
import { resetPassword } from '@/features/auth/actions';
import { createUser } from '@/features/user/actions';
import { mockCookies } from '../__mocks__/next-headers';
import {
  crearTenantDePrueba,
  purgeTenant,
  type TenantDePrueba,
} from './helpers/tenant';

const TAG = `e2eact-${Date.now().toString(36)}`;

let centro: TenantDePrueba;

beforeAll(async () => {
  centro = await crearTenantDePrueba(TAG, [
    P.VER_USUARIOS,
    P.CREAR_USUARIOS,
    P.VER_CASOS,
    P.VER_TODOS_CASOS,
  ]);
});

afterAll(async () => {
  if (centro) await purgeTenant(centro.tenantId);
});

beforeEach(() => {
  _resetRateLimitStore();
  mockCookies.clear();
  mockCookies.setToken('access-token', centro.token);
});

afterEach(() => jest.restoreAllMocks());

describe('el enlace de activación de un usuario nuevo', () => {
  it('lleva el slug del centro y se puede canjear', async () => {
    // Como en producción: el id del centro no es su slug.
    expect(centro.tenantId).not.toBe(centro.tenantSlug);
    const enviar = jest
      .spyOn(emailService, 'sendUserCreatedEmail')
      .mockResolvedValue(true);

    const creado = await createUser({
      name: 'Usuaria Activación',
      email: `${TAG}@centroejemplo.test`,
      phone: '3004417766',
      address: 'Carrera 7 # 71-21, Bogotá D.C.',
      professionalCard: '318822',
      roleId: centro.roleId,
    });
    expect(creado.error).toBeUndefined();

    expect(enviar).toHaveBeenCalledTimes(1);
    const datos = enviar.mock.calls[0][1];
    // El correo nombra al centro por su slug, no por el cuid.
    expect(datos.database).toBe(centro.tenantSlug);

    const enlace = new URL(datos.activationUrl);
    expect(enlace.pathname).toBe('/reset-password');
    expect(enlace.searchParams.get('db')).toBe(centro.tenantSlug);

    const canje = await resetPassword({
      token: enlace.searchParams.get('token'),
      password: 'Activacion-2026!seg',
      confirmPassword: 'Activacion-2026!seg',
      tenantId: enlace.searchParams.get('db'),
    });
    expect(canje.success).toBe(true);

    const usuario = await prisma.user.findUniqueOrThrow({
      where: { id: creado.data!.id },
      select: { mustChangePassword: true },
    });
    expect(usuario.mustChangePassword).toBe(false);
  });
});
