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
 *
 * El intento se CONSUME antes de comparar la contraseña y se devuelve si no fue
 * un fallo. La primera versión consultaba sin consumir y registraba el fallo
 * después de bcrypt: N peticiones en paralelo probaban N contraseñas (hallazgo
 * A2 de la auditoría del 2026-12-03). Los tests de «en paralelo» lo fijan.
 *
 * Este archivo corre sin Upstash (contador en memoria, el modo de hoy en
 * Production hasta cargar P3). El mismo flujo con Upstash está en
 * `login-limite-upstash.test.ts`.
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

  it('en paralelo: 20 intentos a la vez contra una cuenta solo prueban 5 contraseñas', async () => {
    const compare = jest.spyOn(bcrypt, 'compare');

    const resultados = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        entrar('victima@centro.test', `mala-${i}`),
      ),
    );

    expect(compare).toHaveBeenCalledTimes(
      RATE_LIMIT_CONFIGS.loginFallidosPorCuenta.maxAttempts,
    );
    expect(resultados.filter(bloqueado)).toHaveLength(15);
    expect(bloqueado(await entrar('victima@centro.test'))).toBe(true);
    compare.mockRestore();
  });

  it('en paralelo: 100 intentos a correos distintos desde una IP solo prueban 30', async () => {
    const compare = jest.spyOn(bcrypt, 'compare');

    await Promise.all(
      Array.from({ length: 100 }, (_, i) =>
        entrar(`objetivo${i}@centro.test`, 'mala'),
      ),
    );

    expect(compare).toHaveBeenCalledTimes(
      RATE_LIMIT_CONFIGS.loginFallidosPorIp.maxAttempts,
    );
    compare.mockRestore();
  });

  it('los ingresos correctos no gastan el cupo de la conexión', async () => {
    for (let i = 0; i < 50; i++) {
      expect((await entrar(`persona${i}@centro.test`)).success).toBe(true);
    }
    // Los 30 fallos del cupo de la IP siguen enteros.
    const max = RATE_LIMIT_CONFIGS.loginFallidosPorIp.maxAttempts;
    for (let i = 0; i < max; i++) {
      expect(bloqueado(await entrar(`otro${i}@centro.test`, 'mala'))).toBe(
        false,
      );
    }
    expect(bloqueado(await entrar('uno-mas@centro.test', 'mala'))).toBe(true);
  });

  it('reintentar con la cuenta bloqueada no gasta el cupo de la conexión', async () => {
    for (let i = 0; i < 5; i++) await entrar('bloqueada@centro.test', 'mala');
    for (let i = 0; i < 20; i++) {
      expect(bloqueado(await entrar('bloqueada@centro.test'))).toBe(true);
    }
    // 5 fallos de la cuenta bloqueada + 25 = 30: el cupo de la IP.
    for (let i = 0; i < 25; i++) {
      expect(bloqueado(await entrar(`otra${i}@centro.test`, 'mala'))).toBe(
        false,
      );
    }
    expect(bloqueado(await entrar('una-mas@centro.test', 'mala'))).toBe(true);
  });

  it('un error interno no cuenta como intento fallido', async () => {
    const consola = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockPrisma.user.findUnique.mockRejectedValueOnce(new Error('base caída'));
    for (let i = 0; i < 9; i++) {
      mockPrisma.user.findUnique.mockRejectedValueOnce(new Error('base caída'));
    }
    for (let i = 0; i < 10; i++) {
      const r = await entrar('paciente@centro.test', 'mala');
      expect(r.message).toMatch(/Error interno/);
    }
    // La cuenta sigue teniendo sus 5 intentos.
    for (let i = 0; i < 5; i++) {
      expect(bloqueado(await entrar('paciente@centro.test', 'mala'))).toBe(
        false,
      );
    }
    expect(bloqueado(await entrar('paciente@centro.test'))).toBe(true);
    consola.mockRestore();
  });

  it('estrenar una dirección IPv6 del mismo /64 en cada intento no da más intentos', async () => {
    for (let i = 1; i <= 5; i++) {
      mockHeaders.set('x-forwarded-for', `2001:db8:1:2::${i.toString(16)}`);
      expect(bloqueado(await entrar('victima@centro.test', 'mala'))).toBe(
        false,
      );
    }
    mockHeaders.set('x-forwarded-for', '2001:db8:1:2::ff');
    expect(bloqueado(await entrar('victima@centro.test'))).toBe(true);
    // Otra red sí entra: el bloqueo es de esa conexión.
    mockHeaders.set('x-forwarded-for', '2001:db8:9:9::1');
    expect((await entrar('victima@centro.test')).success).toBe(true);
  });

  it('el correo cuenta igual con mayúsculas o espacios', async () => {
    for (let i = 0; i < 5; i++) await entrar('Victima@Centro.test', 'mala');
    expect(bloqueado(await entrar('victima@centro.test'))).toBe(true);
  });
});
