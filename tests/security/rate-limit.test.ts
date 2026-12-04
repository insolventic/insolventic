/**
 * Security Tests: Rate Limiting
 *
 * Cubre los dos backends (A-2, auditoría 2026-08-25):
 *  - in-memory por instancia (fallback)
 *  - Upstash Redis (distribuido, compartido entre instancias serverless)
 * y la degradación controlada cuando Redis no está configurado o falla.
 */

// Mock de los SDK de Upstash — el módulo real se importa dinámicamente
// dentro de getLimiter(), así que jest.mock lo intercepta igual.
const mockLimit = jest.fn();
const mockResetUsedTokens = jest.fn();
const mockRatelimitCtor = jest.fn();

jest.mock('@upstash/ratelimit', () => {
  class MockRatelimit {
    constructor(opts: unknown) {
      mockRatelimitCtor(opts);
    }
    limit = mockLimit;
    resetUsedTokens = mockResetUsedTokens;
    static slidingWindow = jest.fn((max: number, window: string) => ({
      kind: 'slidingWindow',
      max,
      window,
    }));
  }
  return { Ratelimit: MockRatelimit };
});

jest.mock('@upstash/redis', () => ({
  Redis: class MockRedis {
    constructor(public opts: unknown) {}
  },
}));

import {
  checkRateLimit,
  checkRateLimitInMemory,
  clavesLoginFallido,
  conexionParaLimite,
  devolverIntento,
  getRateLimitKey,
  RATE_LIMIT_CONFIGS,
  resetRateLimit,
  _resetRateLimitStore,
} from '@/lib/rate-limit';

function enableUpstash() {
  process.env.UPSTASH_REDIS_REST_URL = 'https://fake.upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'fake-token';
}

function disableUpstash() {
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
}

describe('Rate Limiting — src/lib/rate-limit.ts', () => {
  beforeEach(() => {
    _resetRateLimitStore();
    jest.clearAllMocks();
    disableUpstash();
  });

  afterAll(() => {
    disableUpstash();
  });

  describe('checkRateLimit — fallback in-memory (sin Upstash)', () => {
    it('should allow requests within the limit', async () => {
      const config = { windowMs: 60000, maxAttempts: 3 };
      const key = 'test:allow';

      const r1 = await checkRateLimit(key, config);
      expect(r1.allowed).toBe(true);
      expect(r1.remainingAttempts).toBe(2);

      const r2 = await checkRateLimit(key, config);
      expect(r2.allowed).toBe(true);
      expect(r2.remainingAttempts).toBe(1);

      const r3 = await checkRateLimit(key, config);
      expect(r3.allowed).toBe(true);
      expect(r3.remainingAttempts).toBe(0);
    });

    it('should block requests exceeding the limit', async () => {
      const config = { windowMs: 60000, maxAttempts: 2 };
      const key = 'test:block';

      await checkRateLimit(key, config); // 1
      await checkRateLimit(key, config); // 2 (limit reached)

      const blocked = await checkRateLimit(key, config);
      expect(blocked.allowed).toBe(false);
      expect(blocked.remainingAttempts).toBe(0);
      expect(blocked.resetInMs).toBeGreaterThan(0);
    });

    it('should track different keys independently', async () => {
      const config = { windowMs: 60000, maxAttempts: 1 };

      await checkRateLimit('user:192.168.1.1', config);
      const blocked = await checkRateLimit('user:192.168.1.1', config);
      expect(blocked.allowed).toBe(false);

      // Different IP should still be allowed
      const allowed = await checkRateLimit('user:10.0.0.1', config);
      expect(allowed.allowed).toBe(true);
    });

    it('should reset after window expires', async () => {
      const config = { windowMs: 1, maxAttempts: 1 }; // 1ms window
      const key = 'test:expire';

      await checkRateLimit(key, config);

      // Wait for window to expire
      const start = Date.now();
      while (Date.now() - start < 5) {
        // busy wait 5ms
      }

      const result = await checkRateLimit(key, config);
      expect(result.allowed).toBe(true);
    });

    it('should return correct resetInMs value', async () => {
      const config = { windowMs: 60000, maxAttempts: 1 };
      const key = 'test:resetin';

      await checkRateLimit(key, config);
      const blocked = await checkRateLimit(key, config);

      expect(blocked.resetInMs).toBeGreaterThan(0);
      expect(blocked.resetInMs).toBeLessThanOrEqual(60000);
    });

    it('marks the result as degraded (protección solo por instancia)', async () => {
      const result = await checkRateLimit('test:degraded', {
        windowMs: 60000,
        maxAttempts: 3,
      });

      expect(result.degraded).toBe(true);
      expect(mockLimit).not.toHaveBeenCalled();
    });
  });

  describe('checkRateLimit — backend distribuido (Upstash configurado)', () => {
    it('delegates the decision to Redis, not to the in-memory store', async () => {
      enableUpstash();
      mockLimit.mockResolvedValue({
        success: true,
        remaining: 4,
        reset: Date.now() + 60_000,
      });

      const result = await checkRateLimit('login:1.2.3.4', {
        windowMs: 60000,
        maxAttempts: 5,
      });

      expect(mockLimit).toHaveBeenCalledWith('login:1.2.3.4');
      expect(result.allowed).toBe(true);
      expect(result.remainingAttempts).toBe(4);
      expect(result.degraded).toBe(false);
    });

    it('blocks when Redis says the window is exhausted', async () => {
      enableUpstash();
      mockLimit.mockResolvedValue({
        success: false,
        remaining: 0,
        reset: Date.now() + 30_000,
      });

      const result = await checkRateLimit('login:1.2.3.4', {
        windowMs: 60000,
        maxAttempts: 5,
      });

      expect(result.allowed).toBe(false);
      expect(result.resetInMs).toBeGreaterThan(0);
      expect(result.resetInMs).toBeLessThanOrEqual(30_000);
    });

    it('shares the window across instances (in-memory no lo hacía)', async () => {
      enableUpstash();
      // Redis lleva la cuenta global: la 6ª llamada ya viene bloqueada
      // aunque esta "instancia" solo haya visto una.
      mockLimit.mockResolvedValue({
        success: false,
        remaining: 0,
        reset: Date.now() + 60_000,
      });

      const result = await checkRateLimit(
        getRateLimitKey('login', '9.9.9.9'),
        RATE_LIMIT_CONFIGS.loginFallidosPorCuenta,
      );

      expect(result.allowed).toBe(false);
      expect(result.degraded).toBe(false);
    });

    it('reuses one limiter per config (no crea cliente por request)', async () => {
      enableUpstash();
      mockLimit.mockResolvedValue({
        success: true,
        remaining: 1,
        reset: Date.now() + 1000,
      });

      const config = { windowMs: 60000, maxAttempts: 5 };
      await checkRateLimit('a', config);
      await checkRateLimit('b', config);
      await checkRateLimit('c', config);

      expect(mockRatelimitCtor).toHaveBeenCalledTimes(1);
    });

    it('falls back to in-memory when Redis throws', async () => {
      enableUpstash();
      mockLimit.mockRejectedValue(new Error('ECONNREFUSED'));

      const config = { windowMs: 60000, maxAttempts: 2 };
      const key = 'test:redis-down';

      const r1 = await checkRateLimit(key, config);
      expect(r1.allowed).toBe(true);
      expect(r1.degraded).toBe(true);

      // El fallback sigue contando: se agota igual dentro de la instancia.
      await checkRateLimit(key, config);
      const blocked = await checkRateLimit(key, config);
      expect(blocked.allowed).toBe(false);
    });
  });

  describe('getRateLimitKey', () => {
    it('should create composite key from action and identifier', () => {
      expect(getRateLimitKey('login', '192.168.1.1')).toBe('login:192.168.1.1');
      expect(getRateLimitKey('register', '10.0.0.1')).toBe('register:10.0.0.1');
    });
  });

  describe('RATE_LIMIT_CONFIGS', () => {
    it('login: 5 fallos por cuenta y 30 por IP, cada 15 min', () => {
      expect(RATE_LIMIT_CONFIGS.loginFallidosPorCuenta).toEqual({
        windowMs: 15 * 60 * 1000,
        maxAttempts: 5,
      });
      expect(RATE_LIMIT_CONFIGS.loginFallidosPorIp).toEqual({
        windowMs: 15 * 60 * 1000,
        maxAttempts: 30,
      });
    });

    it('ya no existe el límite de login que contaba todos los intentos', () => {
      expect(RATE_LIMIT_CONFIGS).not.toHaveProperty('login');
    });

    it('should have register config with 3 attempts / 60 min', () => {
      expect(RATE_LIMIT_CONFIGS.register.maxAttempts).toBe(3);
      expect(RATE_LIMIT_CONFIGS.register.windowMs).toBe(60 * 60 * 1000);
    });

    it('should have forgotPassword config with 3 attempts / 15 min', () => {
      expect(RATE_LIMIT_CONFIGS.forgotPassword.maxAttempts).toBe(3);
      expect(RATE_LIMIT_CONFIGS.forgotPassword.windowMs).toBe(15 * 60 * 1000);
    });
  });

  describe('checkRateLimitInMemory — fallback expuesto', () => {
    it('always reports degraded', () => {
      const r = checkRateLimitInMemory('direct', {
        windowMs: 1000,
        maxAttempts: 1,
      });
      expect(r.allowed).toBe(true);
      expect(r.degraded).toBe(true);
    });
  });

  describe('devolverIntento y resetRateLimit — el login cuenta solo fallos', () => {
    const config = { windowMs: 60000, maxAttempts: 2 };

    it('in-memory: devolver un intento consumido libera ese cupo', async () => {
      const r1 = await checkRateLimit('dev:a', config);
      const r2 = await checkRateLimit('dev:a', config);
      expect((await checkRateLimit('dev:a', config)).allowed).toBe(false);

      await devolverIntento('dev:a', config, r2);
      expect((await checkRateLimit('dev:a', config)).allowed).toBe(true);
      expect((await checkRateLimit('dev:a', config)).allowed).toBe(false);
      expect(r1.allowed).toBe(true);
    });

    it('no devuelve lo que no se consumió (un intento bloqueado)', async () => {
      await checkRateLimit('dev:b', config);
      await checkRateLimit('dev:b', config);
      const bloqueado = await checkRateLimit('dev:b', config);
      expect(bloqueado.allowed).toBe(false);

      await devolverIntento('dev:b', config, bloqueado);
      expect((await checkRateLimit('dev:b', config)).allowed).toBe(false);
    });

    it('in-memory: reiniciar vacía la ventana de esa clave y no de otra', async () => {
      for (const k of ['dev:c', 'dev:c', 'dev:d', 'dev:d']) {
        await checkRateLimit(k, config);
      }
      await resetRateLimit('dev:c', config);
      expect((await checkRateLimit('dev:c', config)).allowed).toBe(true);
      expect((await checkRateLimit('dev:d', config)).allowed).toBe(false);
    });

    it('Upstash: devuelve con limit(key, { rate: -1 })', async () => {
      enableUpstash();
      mockLimit.mockResolvedValue({
        success: true,
        remaining: 1,
        reset: Date.now() + 60_000,
      });
      const consumo = await checkRateLimit('dev:redis', config);
      expect(consumo.degraded).toBe(false);

      await devolverIntento('dev:redis', config, consumo);

      expect(mockLimit).toHaveBeenLastCalledWith('dev:redis', { rate: -1 });
    });

    it('Upstash: si el consumo cayó a memoria, la devolución también va a memoria', async () => {
      enableUpstash();
      mockLimit.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      const consumo = await checkRateLimit('dev:mixto', config);
      expect(consumo.degraded).toBe(true);
      mockLimit.mockClear();

      await devolverIntento('dev:mixto', config, consumo);

      // No tocó Redis: el intento se había contado en memoria.
      expect(mockLimit).not.toHaveBeenCalled();
    });

    it('Upstash: reiniciar llama a resetUsedTokens', async () => {
      enableUpstash();
      mockResetUsedTokens.mockResolvedValue(undefined);
      await resetRateLimit('dev:redis', config);
      expect(mockResetUsedTokens).toHaveBeenCalledWith('dev:redis');
    });

    it('Upstash caído: ni devolver ni reiniciar lanzan', async () => {
      enableUpstash();
      mockLimit.mockRejectedValue(new Error('ECONNREFUSED'));
      mockResetUsedTokens.mockRejectedValue(new Error('ECONNREFUSED'));
      await expect(
        devolverIntento('dev:caido', config, {
          allowed: true,
          remainingAttempts: 1,
          resetInMs: 1000,
          degraded: false,
        }),
      ).resolves.toBeUndefined();
      await expect(
        resetRateLimit('dev:caido', config),
      ).resolves.toBeUndefined();
    });

    it('la conexión del límite: IPv4 tal cual, IPv6 por su /64', () => {
      expect(conexionParaLimite('200.1.1.1')).toBe('200.1.1.1');
      expect(conexionParaLimite(' 200.1.1.1 ')).toBe('200.1.1.1');
      expect(conexionParaLimite('::ffff:200.1.1.1')).toBe('200.1.1.1');
      expect(conexionParaLimite('2001:db8:85a3:12:8a2e:370:7334:1')).toBe(
        '2001:db8:85a3:12::/64',
      );
      // Comprimida, con ceros a la izquierda, mayúsculas y zona.
      expect(conexionParaLimite('2001:0DB8:0:12::1%eth0')).toBe(
        '2001:db8:0:12::/64',
      );
      expect(conexionParaLimite('2001:db8::')).toBe('2001:db8:0:0::/64');
      expect(conexionParaLimite('::1')).toBe('0:0:0:0::/64');
      // Lo que no es una IP queda igual: no se inventa una conexión.
      expect(conexionParaLimite('unknown')).toBe('unknown');
    });

    it('dos direcciones IPv6 del mismo /64 comparten contador; las de otro /64, no', () => {
      const a = clavesLoginFallido('2001:db8:1:2::a', 'armonia', 'ana@x.co');
      const b = clavesLoginFallido(
        '2001:db8:1:2:ffff:ffff:ffff:ffff',
        'armonia',
        'ana@x.co',
      );
      const otra = clavesLoginFallido('2001:db8:1:3::a', 'armonia', 'ana@x.co');
      expect(b).toEqual(a);
      expect(otra.cuenta).not.toBe(a.cuenta);
      expect(otra.ip).not.toBe(a.ip);
    });

    it('las claves de login separan cuenta e IP y normalizan el correo', () => {
      const a = clavesLoginFallido('1.2.3.4', 'armonia', ' Ana@X.co ');
      const b = clavesLoginFallido('1.2.3.4', 'armonia', 'ana@x.co');
      const otraIp = clavesLoginFallido('5.6.7.8', 'armonia', 'ana@x.co');
      const otroCentro = clavesLoginFallido(
        '1.2.3.4',
        'constructores-paz',
        'ana@x.co',
      );
      expect(a).toEqual(b);
      expect(otraIp.cuenta).not.toBe(a.cuenta);
      expect(otroCentro.cuenta).not.toBe(a.cuenta);
      expect(otroCentro.ip).toBe(a.ip);
    });
  });

  describe('Brute-force simulation', () => {
    it('should block login brute-force after 5 attempts', async () => {
      const key = clavesLoginFallido(
        '192.168.1.100',
        'armonia',
        'a@b.co',
      ).cuenta;
      const config = RATE_LIMIT_CONFIGS.loginFallidosPorCuenta;

      for (let i = 0; i < 5; i++) {
        const r = await checkRateLimit(key, config);
        expect(r.allowed).toBe(true);
      }

      // 6th attempt should be blocked
      const blocked = await checkRateLimit(key, config);
      expect(blocked.allowed).toBe(false);
    });

    it('should block password reset abuse after 3 attempts', async () => {
      const key = getRateLimitKey('forgotPassword', '192.168.1.200');
      const config = RATE_LIMIT_CONFIGS.forgotPassword;

      for (let i = 0; i < 3; i++) {
        await checkRateLimit(key, config);
      }

      const blocked = await checkRateLimit(key, config);
      expect(blocked.allowed).toBe(false);
    });
  });

  // =========================================================================
  // Triple candado de E2E_DISABLE_RATE_LIMIT (issue #6)
  //
  // El gate desactiva la APLICACIÓN del limite en el proceso de test. Estos
  // tests lo verifican en los DOS sentidos: que con las tres condiciones
  // desactiva, y que quitando CUALQUIERA de las tres el limite sigue intacto.
  // El caso de Vercel (CI='1') tiene test propio porque es el despiste
  // concreto del que protege la comparacion estricta contra 'true'.
  // =========================================================================
  describe('bypass de E2E — triple candado', () => {
    const ORIGINAL = {
      CI: process.env.CI,
      E2E_DISABLE_RATE_LIMIT: process.env.E2E_DISABLE_RATE_LIMIT,
      VERCEL: process.env.VERCEL,
    };

    function setEnv(vars: Record<string, string | undefined>) {
      for (const [k, v] of Object.entries(vars)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }

    afterEach(() => {
      setEnv(ORIGINAL);
    });

    /** Agota la ventana y devuelve si el intento siguiente pasa. */
    async function exceedsLimit(key: string): Promise<boolean> {
      const config = RATE_LIMIT_CONFIGS.loginFallidosPorCuenta; // 5 / 15 min
      for (let i = 0; i < config.maxAttempts; i++) {
        await checkRateLimit(key, config);
      }
      const next = await checkRateLimit(key, config);
      return next.allowed;
    }

    it('DESACTIVA el limite con las tres condiciones a la vez', async () => {
      setEnv({ CI: 'true', E2E_DISABLE_RATE_LIMIT: '1', VERCEL: undefined });

      // 20 intentos, muy por encima de los 5 de la ventana de login.
      for (let i = 0; i < 20; i++) {
        const r = await checkRateLimit(
          'login:runner-ip',
          RATE_LIMIT_CONFIGS.loginFallidosPorCuenta,
        );
        expect(r.allowed).toBe(true);
      }
    });

    it('MANTIENE el limite sin E2E_DISABLE_RATE_LIMIT', async () => {
      setEnv({
        CI: 'true',
        E2E_DISABLE_RATE_LIMIT: undefined,
        VERCEL: undefined,
      });
      expect(await exceedsLimit('login:sin-var')).toBe(false);
    });

    it('MANTIENE el limite sin CI', async () => {
      setEnv({ CI: undefined, E2E_DISABLE_RATE_LIMIT: '1', VERCEL: undefined });
      expect(await exceedsLimit('login:sin-ci')).toBe(false);
    });

    it('MANTIENE el limite en Vercel (VERCEL definida) pese a las otras dos', async () => {
      setEnv({ CI: 'true', E2E_DISABLE_RATE_LIMIT: '1', VERCEL: '1' });
      expect(await exceedsLimit('login:en-vercel')).toBe(false);
    });

    it("MANTIENE el limite con CI='1' — el valor que usa Vercel, no 'true'", async () => {
      setEnv({ CI: '1', E2E_DISABLE_RATE_LIMIT: '1', VERCEL: undefined });
      expect(await exceedsLimit('login:ci-numerico')).toBe(false);
    });

    it('no altera RATE_LIMIT_CONFIGS en ningun caso', async () => {
      setEnv({ CI: 'true', E2E_DISABLE_RATE_LIMIT: '1', VERCEL: undefined });
      await checkRateLimit(
        'login:config-intacta',
        RATE_LIMIT_CONFIGS.loginFallidosPorCuenta,
      );

      expect(RATE_LIMIT_CONFIGS.loginFallidosPorCuenta).toEqual({
        windowMs: 15 * 60 * 1000,
        maxAttempts: 5,
      });
    });
  });
});
