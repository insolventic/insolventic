/**
 * El límite de inicio de sesión con Upstash configurado.
 *
 * `login-solo-fallidos.test.ts` prueba el flujo con el contador en memoria (sin
 * Upstash). Acá el mismo flujo pasa por el backend distribuido, con un doble
 * de `@upstash/ratelimit` que hace lo que hace el script Lua real: consumir y
 * comprobar el tope en un paso atómico, y con `rate` negativo descontar sin
 * comprobarlo.
 *
 * Lo que fija:
 * - en paralelo, solo 5 intentos contra una cuenta llegan a bcrypt;
 * - un ingreso correcto vacía la cuenta y devuelve el intento de la IP con
 *   `limit(key, { rate: -1 })`, así que no gasta cupo;
 * - si Redis se cae en medio, el login sigue y el límite cae a memoria.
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

const mockContadores = new Map<string, number>();
const mockLlamadas: Array<{ key: string; rate: number }> = [];
let mockRedisCaido = false;

jest.mock('@upstash/ratelimit', () => {
  class FakeRatelimit {
    private max: number;
    constructor(opts: { limiter: { max: number } }) {
      this.max = opts.limiter.max;
    }
    async limit(key: string, req?: { rate?: number }) {
      if (mockRedisCaido) throw new Error('ECONNREFUSED');
      const rate = req?.rate ?? 1;
      mockLlamadas.push({ key, rate });
      // Atómico, como el Lua: leer, comprobar y escribir sin ceder el turno.
      const usados = mockContadores.get(key) ?? 0;
      const reset = Date.now() + 15 * 60 * 1000;
      if (rate > 0 && usados >= this.max) {
        return { success: false, remaining: 0, reset };
      }
      mockContadores.set(key, usados + rate);
      return { success: true, remaining: this.max - usados - rate, reset };
    }
    async resetUsedTokens(key: string) {
      if (mockRedisCaido) throw new Error('ECONNREFUSED');
      mockContadores.delete(key);
    }
    static slidingWindow = (max: number) => ({ max });
  }
  return { Ratelimit: FakeRatelimit };
});
jest.mock('@upstash/redis', () => ({
  Redis: class {
    constructor(public opts: unknown) {}
  },
}));

import bcrypt from 'bcrypt';

import { loginUser } from '@/features/auth/actions';
import {
  clavesLoginFallido,
  RATE_LIMIT_CONFIGS,
  _resetRateLimitStore,
} from '@/lib/rate-limit';
import { mockCookies, mockHeaders } from '../__mocks__/next-headers';
import { ADMIN_USER, TENANT } from '../helpers/fixtures';

const CLAVE = 'Clave-Correcta-2026!';
const IP = '200.1.1.1';
let hash: string;

beforeAll(async () => {
  hash = await bcrypt.hash(CLAVE, 4);
  process.env.UPSTASH_REDIS_REST_URL = 'https://fake.upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'fake-token';
});

afterAll(() => {
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
});

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
  _resetRateLimitStore();
  mockContadores.clear();
  mockLlamadas.length = 0;
  mockRedisCaido = false;
  mockCookies.clear();
  mockHeaders.set('x-forwarded-for', IP);
  mockPrisma.tenant.findUnique.mockResolvedValue(TENANT);
  mockPrisma.user.findUnique.mockImplementation(
    async ({ where }: { where: { email_tenantId: { email: string } } }) => ({
      ...ADMIN_USER,
      id: `id-${where.email_tenantId.email}`,
      email: where.email_tenantId.email,
      password: hash,
    }),
  );
  mockPrisma.user.update.mockResolvedValue(ADMIN_USER);
});

const entrar = (email: string, password = CLAVE) =>
  loginUser({ email, password, tenantId: TENANT.slug });

const bloqueado = (r: { message?: string }) =>
  /Demasiados intentos/.test(r.message ?? '');

describe('límite de inicio de sesión con Upstash', () => {
  it('en paralelo: 20 intentos contra una cuenta solo prueban 5 contraseñas', async () => {
    const compare = jest.spyOn(bcrypt, 'compare');

    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        entrar('victima@centro.test', `mala-${i}`),
      ),
    );

    expect(compare).toHaveBeenCalledTimes(
      RATE_LIMIT_CONFIGS.loginFallidosPorCuenta.maxAttempts,
    );
    compare.mockRestore();
  });

  it('un ingreso correcto vacía la cuenta y devuelve el intento de la IP', async () => {
    const claves = clavesLoginFallido(IP, TENANT.slug, 'ana@centro.test');
    for (let i = 0; i < 3; i++) await entrar('ana@centro.test', 'mala');
    expect(mockContadores.get(claves.cuenta)).toBe(3);
    expect(mockContadores.get(claves.ip)).toBe(3);

    expect((await entrar('ana@centro.test')).success).toBe(true);

    expect(mockContadores.has(claves.cuenta)).toBe(false);
    // Los 3 fallos siguen contando para la IP; el ingreso correcto no.
    expect(mockContadores.get(claves.ip)).toBe(3);
    expect(mockLlamadas).toContainEqual({ key: claves.ip, rate: -1 });
  });

  it('una oficina entra muchas veces sin gastar el cupo de la conexión', async () => {
    const claves = clavesLoginFallido(IP, TENANT.slug, 'x@centro.test');
    for (let i = 0; i < 40; i++) {
      expect((await entrar(`persona${i}@centro.test`)).success).toBe(true);
    }
    expect(mockContadores.get(claves.ip) ?? 0).toBe(0);
  });

  it('un intento bloqueado devuelve lo que consumió', async () => {
    const claves = clavesLoginFallido(IP, TENANT.slug, 'bloq@centro.test');
    for (let i = 0; i < 5; i++) await entrar('bloq@centro.test', 'mala');
    expect(bloqueado(await entrar('bloq@centro.test'))).toBe(true);
    expect(bloqueado(await entrar('bloq@centro.test'))).toBe(true);

    expect(mockContadores.get(claves.ip)).toBe(5);
  });

  it('con Redis caído, el login sigue y el límite cae a memoria', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockRedisCaido = true;

    expect((await entrar('ana@centro.test')).success).toBe(true);
    for (let i = 0; i < 5; i++) await entrar('ana@centro.test', 'mala');
    expect(bloqueado(await entrar('ana@centro.test'))).toBe(true);
  });
});
