/**
 * El límite de inicio de sesión cuenta solo los intentos fallidos.
 *
 * Antes eran 5 intentos cada 15 minutos por IP, y contaban también los
 * ingresos correctos. Una oficina que sale a internet por una sola IP quedaba
 * bloqueada al sexto ingreso en 15 minutos, aunque nadie se equivocara. Sin
 * Upstash el contador vivía en la memoria de cada instancia y no se notaba;
 * con Upstash activo en Production, sí.
 *
 * Ahora hay dos contadores, y los dos cuentan solo fallos:
 *
 * - **por cuenta** (IP + centro + correo): 5 fallos en 15 minutos bloquean
 *   esa cuenta desde esa IP. Lleva la IP para que nadie pueda bloquear a un
 *   usuario desde afuera equivocándose a propósito con su correo.
 * - **por IP**: 30 fallos en 15 minutos, sumando todas las cuentas, bloquean
 *   la IP. Es la defensa contra probar una contraseña en muchos correos.
 *
 * Un ingreso correcto reinicia el contador de su cuenta.
 */
jest.mock('next/headers', () => require('../__mocks__/next-headers'));
jest.mock('next/cache', () => require('../__mocks__/next-cache'));
jest.mock('next/navigation', () => require('../__mocks__/next-navigation'));
jest.mock('@/lib/email', () => ({ emailService: {} }));

import mockPrisma, { resetAllMocks } from '../__mocks__/prisma';
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: require('../__mocks__/prisma').default,
}));

import bcrypt from 'bcrypt';

import { loginUser } from '@/features/auth/actions';
import { RATE_LIMIT_CONFIGS, _resetRateLimitStore } from '@/lib/rate-limit';
import { mockCookies, mockHeaders } from '../__mocks__/next-headers';
import { ADMIN_USER, TENANT } from '../helpers/fixtures';

const CLAVE = 'Clave-Correcta-2026!';
let hash: string;

beforeAll(async () => {
  // Costo bajo: el test hace decenas de comparaciones.
  hash = await bcrypt.hash(CLAVE, 4);
});

/** Usuarios distintos, todos con la misma contraseña. */
function usuario(email: string) {
  return { ...ADMIN_USER, id: `id-${email}`, email, password: hash };
}

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
  _resetRateLimitStore();
  mockCookies.clear();
  mockHeaders.set('x-forwarded-for', '200.1.1.1');
  mockPrisma.tenant.findUnique.mockResolvedValue(TENANT);
  mockPrisma.user.findUnique.mockImplementation(
    async ({ where }: { where: { email_tenantId: { email: string } } }) =>
      usuario(where.email_tenantId.email),
  );
  mockPrisma.user.update.mockResolvedValue(ADMIN_USER);
});

const entrar = (email: string, password = CLAVE) =>
  loginUser({ email, password, tenantId: TENANT.slug });

const bloqueado = (r: { message?: string }) =>
  /Demasiados intentos/.test(r.message ?? '');

describe('límite de inicio de sesión', () => {
  it('una oficina entera entra por la misma IP sin bloquearse', async () => {
    for (let i = 1; i <= 12; i++) {
      const r = await entrar(`persona${i}@centro.test`);
      expect(r.success).toBe(true);
    }
  });

  it('la misma persona puede entrar muchas veces seguidas', async () => {
    for (let i = 0; i < 8; i++) {
      expect((await entrar('operadora@centro.test')).success).toBe(true);
    }
  });

  it('5 fallos bloquean esa cuenta desde esa IP, aunque después la clave sea correcta', async () => {
    const max = RATE_LIMIT_CONFIGS.loginFallidosPorCuenta.maxAttempts;
    for (let i = 0; i < max; i++) {
      const r = await entrar('victima@centro.test', 'mala');
      expect(r.success).toBe(false);
      expect(bloqueado(r)).toBe(false);
    }
    const r = await entrar('victima@centro.test');
    expect(r.success).toBe(false);
    expect(bloqueado(r)).toBe(true);
    // Y no llega a comparar la contraseña.
  });

  it('los fallos de una cuenta no bloquean a otra persona de la misma oficina', async () => {
    for (let i = 0; i < 5; i++) await entrar('distraida@centro.test', 'mala');
    expect((await entrar('companera@centro.test')).success).toBe(true);
  });

  it('nadie puede bloquear una cuenta desde otra IP', async () => {
    mockHeaders.set('x-forwarded-for', '66.6.6.6');
    for (let i = 0; i < 5; i++) await entrar('victima@centro.test', 'mala');

    mockHeaders.set('x-forwarded-for', '200.1.1.1');
    expect((await entrar('victima@centro.test')).success).toBe(true);
  });

  it('probar una clave en muchos correos desde una IP termina bloqueando la IP', async () => {
    const max = RATE_LIMIT_CONFIGS.loginFallidosPorIp.maxAttempts;
    for (let i = 0; i < max; i++) {
      await entrar(`objetivo${i}@centro.test`, 'mala');
    }
    const r = await entrar('cualquiera@centro.test');
    expect(bloqueado(r)).toBe(true);
  });

  it('un ingreso correcto reinicia el contador de su cuenta', async () => {
    for (let i = 0; i < 4; i++) await entrar('olvidadiza@centro.test', 'mala');
    expect((await entrar('olvidadiza@centro.test')).success).toBe(true);

    // Si no se hubiera reiniciado, el próximo fallo la bloquearía.
    for (let i = 0; i < 4; i++) {
      expect(bloqueado(await entrar('olvidadiza@centro.test', 'mala'))).toBe(
        false,
      );
    }
    expect((await entrar('olvidadiza@centro.test')).success).toBe(true);
  });

  it('el correo cuenta igual con mayúsculas o espacios', async () => {
    for (let i = 0; i < 5; i++) await entrar('Victima@Centro.test', 'mala');
    expect(bloqueado(await entrar('victima@centro.test'))).toBe(true);
  });
});
