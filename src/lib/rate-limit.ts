/**
 * Rate limiting distribuido (A-2, auditoría 2026-08-25).
 *
 * El store in-memory anterior no protegía nada en Vercel: cada instancia
 * serverless tiene su propio Map y las instancias se reciclan, así que un
 * atacante obtenía N×maxAttempts intentos de login. Ahora, cuando Upstash
 * está configurado, la ventana deslizante vive en Redis y es compartida por
 * todas las instancias.
 *
 * Degradación (decisión explícita): si Upstash no está configurado, o si
 * Redis falla en runtime, se cae al limitador in-memory en vez de bloquear
 * el login. Para un sistema con casos legales reales, dejar a los dos
 * centros sin poder entrar por un hipo de Redis es peor que degradar la
 * protección: el fallback sigue frenando el abuso dentro de cada instancia.
 * La degradación se loguea (warn) para que sea visible en Sentry.
 */

import type { Ratelimit as RatelimitType } from '@upstash/ratelimit';

import { isIPv4, isIPv6 } from 'node:net';

import { logger } from '@/lib/logger';

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

const rateLimitStore = new Map<string, RateLimitEntry>();

export interface RateLimitConfig {
  windowMs: number;
  maxAttempts: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remainingAttempts: number;
  resetInMs: number;
  /** true cuando la decisión vino del fallback in-memory, no de Redis. */
  degraded: boolean;
}

export const RATE_LIMIT_CONFIGS = {
  /**
   * Inicio de sesión: cuentan solo los intentos FALLIDOS (ver
   * `clavesLoginFallido` y `loginUser`). Antes eran 5 intentos por IP
   * contando también los correctos, y una oficina que sale a internet por
   * una sola IP se bloqueaba al sexto ingreso del día aunque nadie se
   * equivocara.
   *
   * - por cuenta (IP + centro + correo): frena adivinar la clave de una
   *   persona. Lleva la IP para que nadie pueda bloquear a un usuario desde
   *   afuera equivocándose a propósito con su correo.
   * - por IP: suma los fallos de todas las cuentas. Frena probar una clave
   *   en muchos correos. 30 es un juicio: una oficina entera equivocándose
   *   no llega ahí en 15 minutos, y un ataque sí.
   */
  loginFallidosPorCuenta: { windowMs: 15 * 60 * 1000, maxAttempts: 5 },
  loginFallidosPorIp: { windowMs: 15 * 60 * 1000, maxAttempts: 30 },
  register: { windowMs: 60 * 60 * 1000, maxAttempts: 3 },
  forgotPassword: { windowMs: 15 * 60 * 1000, maxAttempts: 3 },
  changePassword: { windowMs: 15 * 60 * 1000, maxAttempts: 5 },
  resetPassword: { windowMs: 15 * 60 * 1000, maxAttempts: 5 },
  // Resource-intensive operations
  documentGeneration: { windowMs: 5 * 60 * 1000, maxAttempts: 10 },
  batchDocumentGeneration: { windowMs: 10 * 60 * 1000, maxAttempts: 5 },
  reportExport: { windowMs: 5 * 60 * 1000, maxAttempts: 8 },
  /**
   * GC-B2 — `createCase` no tenía límite, y es de las acciones más caras del
   * sistema: dispara la generación inicial de documentos vía `after()`, que
   * lanza Chromium. Un doble click, un reintento automático del cliente o un
   * bucle dejan N×Chromium corriendo contra el mismo presupuesto de ejecución
   * de la función.
   *
   * 10 en 10 minutos POR USUARIO. El número es un juicio, no una medida: la
   * carga normal de un centro es de unos pocos expedientes al día, y 10 deja
   * margen para una jornada de carga de atrasos sin estorbar. Es más holgado
   * que `batchDocumentGeneration` (5) porque crear un caso genera 5 documentos
   * y un lote manual puede generar 49.
   */
  caseCreation: { windowMs: 10 * 60 * 1000, maxAttempts: 10 },
} as const;

// ===========================================================================
// ⛔ NUNCA CONFIGURAR `E2E_DISABLE_RATE_LIMIT` EN VERCEL. ⛔
//
// QUÉ HACE
// Desactiva por completo la aplicación del rate limiting dentro del proceso.
// NO cambia RATE_LIMIT_CONFIGS ni el comportamiento del limitador: la
// definición de los límites es idéntica en todos los entornos.
//
// POR QUÉ EXISTE
// En CI todos los tests salen de la IP del runner. Cuando el límite de login
// contaba todos los intentos por IP, auth.e2e agotaba la ventana antes de
// que arrancara cases.e2e, que moría en `loginAs` con "Demasiados intentos
// de inicio de sesión" — un fallo que no dice nada sobre el código bajo
// prueba. Ver issue #6. Desde que cuenta solo los fallidos ese choque es
// menos probable, pero los E2E de credenciales inválidas siguen sumando
// fallos a la IP del runner, y los demás límites (generación, lotes) también
// los alcanzaría una suite que corre rápido.
//
// EN PRODUCCIÓN SERÍA UN AGUJERO
// El límite de intentos fallidos es la única defensa contra fuerza bruta
// sobre las credenciales de un sistema con expedientes legales reales. Activar esto en
// Production o Preview deja el login abierto a intentos ilimitados.
//
// TRIPLE CANDADO
//   1. CI === 'true'          → GitHub Actions lo define así (string exacto).
//                               Vercel define CI='1', que NO iguala 'true'.
//   2. E2E_DISABLE_RATE_LIMIT === '1'
//                             → opt-in explícito, solo en el step de E2E.
//   3. !process.env.VERCEL    → Vercel la define en TODOS sus runtimes, así
//                               que esto lo hace imposible de activar allí
//                               aunque alguien configure 1 y 2 en el dashboard.
//
// A diferencia de CI_SKIP_BUILD_TYPECHECK (build time), este gate es de
// RUNTIME, y por eso lleva la tercera condición.
//
// ⚠️ NO relajar ninguna comparación. `Boolean(process.env.CI)` o
// `!= null` degradarían el candado.
// ===========================================================================
function isRateLimitDisabledForE2E(): boolean {
  return (
    process.env.CI === 'true' &&
    process.env.E2E_DISABLE_RATE_LIMIT === '1' &&
    !process.env.VERCEL
  );
}

// ---------------------------------------------------------------------------
// Fallback in-memory (por instancia)
// ---------------------------------------------------------------------------

export function checkRateLimitInMemory(
  key: string,
  config: RateLimitConfig,
): RateLimitResult {
  const now = Date.now();
  const entry = rateLimitStore.get(key);

  // Periodic cleanup of expired entries (1% chance per call)
  if (Math.random() < 0.01) {
    for (const [k, v] of rateLimitStore) {
      if (now > v.resetTime) rateLimitStore.delete(k);
    }
  }

  if (!entry || now > entry.resetTime) {
    rateLimitStore.set(key, { count: 1, resetTime: now + config.windowMs });
    return {
      allowed: true,
      remainingAttempts: config.maxAttempts - 1,
      resetInMs: config.windowMs,
      degraded: true,
    };
  }

  if (entry.count >= config.maxAttempts) {
    return {
      allowed: false,
      remainingAttempts: 0,
      resetInMs: entry.resetTime - now,
      degraded: true,
    };
  }

  entry.count++;
  return {
    allowed: true,
    remainingAttempts: config.maxAttempts - entry.count,
    resetInMs: entry.resetTime - now,
    degraded: true,
  };
}

// ---------------------------------------------------------------------------
// Backend distribuido (Upstash Redis)
// ---------------------------------------------------------------------------

/**
 * Env vars validadas en el primer uso, nunca en import — convención del
 * proyecto (`email.ts`, `auth.ts`): `next build` recolecta page data sin
 * secrets disponibles.
 */
function isUpstashConfigured(): boolean {
  return Boolean(
    process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN,
  );
}

// Un limiter por config (la ventana es parte del limiter en @upstash/ratelimit).
const limiterCache = new Map<string, RatelimitType>();
let warnedMissingUpstash = false;

async function getLimiter(
  config: RateLimitConfig,
): Promise<RatelimitType | null> {
  if (!isUpstashConfigured()) {
    // Un solo warn por instancia: en producción significa que el rate
    // limiting está degradado a per-instance y hay que configurar Upstash.
    if (!warnedMissingUpstash && process.env.NODE_ENV === 'production') {
      warnedMissingUpstash = true;
      logger.warn('Upstash no configurado — rate limiting degradado', {
        action: 'rate-limit',
        reason: 'missing-env',
      });
    }
    return null;
  }

  const cacheKey = `${config.windowMs}:${config.maxAttempts}`;
  const cached = limiterCache.get(cacheKey);
  if (cached) return cached;

  try {
    const [{ Ratelimit }, { Redis }] = await Promise.all([
      import('@upstash/ratelimit'),
      import('@upstash/redis'),
    ]);

    const limiter = new Ratelimit({
      redis: new Redis({
        url: process.env.UPSTASH_REDIS_REST_URL!,
        token: process.env.UPSTASH_REDIS_REST_TOKEN!,
      }),
      limiter: Ratelimit.slidingWindow(
        config.maxAttempts,
        `${config.windowMs} ms`,
      ),
      prefix: 'insolventic:rl',
      analytics: false,
    });

    limiterCache.set(cacheKey, limiter);
    return limiter;
  } catch (error) {
    logger.error('No se pudo inicializar el rate limiter distribuido', error, {
      action: 'rate-limit',
    });
    return null;
  }
}

/**
 * Consume un intento contra la ventana de `key`.
 *
 * Async porque el backend distribuido es una llamada de red. Ante cualquier
 * fallo de Redis cae al limitador in-memory (ver nota de degradación arriba).
 */
export async function checkRateLimit(
  key: string,
  config: RateLimitConfig,
): Promise<RateLimitResult> {
  if (isRateLimitDisabledForE2E()) {
    return {
      allowed: true,
      remainingAttempts: config.maxAttempts,
      resetInMs: config.windowMs,
      degraded: false,
    };
  }

  const limiter = await getLimiter(config);
  if (!limiter) return checkRateLimitInMemory(key, config);

  try {
    const { success, remaining, reset } = await limiter.limit(key);
    return {
      allowed: success,
      remainingAttempts: remaining,
      // `reset` es un epoch en ms; lo normalizamos a "faltan X ms".
      resetInMs: Math.max(0, reset - Date.now()),
      degraded: false,
    };
  } catch (error) {
    logger.warn('Redis falló — rate limiting degradado a in-memory', {
      action: 'rate-limit',
      reason: error instanceof Error ? error.message : 'unknown',
    });
    return checkRateLimitInMemory(key, config);
  }
}

export function getRateLimitKey(action: string, identifier: string): string {
  return `${action}:${identifier}`;
}

// ---------------------------------------------------------------------------
// Devolver un intento y reiniciar (para el login, que cuenta solo fallos)
// ---------------------------------------------------------------------------

/**
 * Devuelve el intento que `checkRateLimit` consumió de `key`.
 *
 * POR QUÉ. El login cuenta solo los intentos fallidos, pero no puede saber si
 * un intento falla hasta comparar la contraseña, y eso con bcrypt tarda unos
 * 250 ms. La primera versión (#238) consultaba el contador sin consumir y
 * registraba el fallo después de bcrypt: todas las peticiones que llegaban en
 * paralelo dentro de esa ventana veían el contador sin tocar, y un atacante
 * con 200 peticiones simultáneas probaba 200 contraseñas, no 5. Ahora el login
 * consume ANTES de mirar la contraseña (en Redis es un script atómico; en
 * memoria, una operación síncrona) y devuelve el intento cuando resulta no
 * haber sido un fallo: credenciales correctas, o un error interno.
 *
 * Solo devuelve si el consumo fue efectivo (`consumo.allowed`), y en el mismo
 * backend que lo consumió (`consumo.degraded`): si Redis falló al consumir, el
 * intento se contó en memoria y ahí se devuelve.
 *
 * En Redis, `limit(key, { rate: -1 })` descuenta sin comprobar el tope
 * (`@upstash/ratelimit` 2.x). Si el intento se consumió justo antes de que
 * cambiara la ventana, se descuenta de la nueva: a lo sumo regala un intento,
 * una vez cada 15 minutos.
 */
export async function devolverIntento(
  key: string,
  config: RateLimitConfig,
  consumo: RateLimitResult,
): Promise<void> {
  if (!consumo.allowed || isRateLimitDisabledForE2E()) return;

  const limiter = consumo.degraded ? null : await getLimiter(config);
  if (!limiter) {
    const entry = rateLimitStore.get(key);
    if (entry && Date.now() <= entry.resetTime && entry.count > 0) {
      entry.count--;
    }
    return;
  }

  try {
    await limiter.limit(key, { rate: -1 });
  } catch (error) {
    // No devolverlo solo deja contado un intento de más; no vale cortar el
    // login por eso.
    logger.warn('No se pudo devolver el intento al rate limit', {
      action: 'rate-limit',
      reason: error instanceof Error ? error.message : 'unknown',
    });
  }
}

/** Vacía la ventana de `key` (en Redis, si está, y en la memoria local). */
export async function resetRateLimit(
  key: string,
  config: RateLimitConfig,
): Promise<void> {
  rateLimitStore.delete(key);
  if (isRateLimitDisabledForE2E()) return;

  const limiter = await getLimiter(config);
  if (!limiter) return;
  try {
    await limiter.resetUsedTokens(key);
  } catch (error) {
    // No reiniciar solo deja contados fallos viejos; no vale cortar el login.
    logger.warn('No se pudo reiniciar el contador de rate limit', {
      action: 'rate-limit',
      reason: error instanceof Error ? error.message : 'unknown',
    });
  }
}

/**
 * La «conexión» que cuenta el límite de inicio de sesión.
 *
 * - IPv4: la dirección tal cual.
 * - IPv6: el prefijo /64. Un proveedor le asigna a cada cliente al menos un
 *   /64, así que quien prueba contraseñas puede estrenar una dirección por
 *   intento sin salir de su red; contar por dirección le daba 5 intentos por
 *   cuenta en cada una (B4 del issue #242).
 * - IPv4 dentro de IPv6 (`::ffff:1.2.3.4`): la IPv4.
 * - Cualquier otra cosa (`unknown`, vacío): tal cual, en minúsculas.
 */
export function conexionParaLimite(ip: string): string {
  const limpia = ip.trim().toLowerCase().replace(/%.*$/, '');
  const mapeada = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(limpia);
  if (mapeada && isIPv4(mapeada[1])) return mapeada[1];
  if (isIPv4(limpia) || !isIPv6(limpia)) return limpia;

  // Expandir `::` para quedarse con los 4 primeros grupos.
  const [cabeza, cola = ''] = limpia.split('::');
  const izquierda = cabeza ? cabeza.split(':') : [];
  const derecha = limpia.includes('::') && cola ? cola.split(':') : [];
  const relleno = limpia.includes('::')
    ? Array(8 - izquierda.length - derecha.length).fill('0')
    : [];
  const grupos = [...izquierda, ...relleno, ...derecha];
  const prefijo = grupos
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':');
  return `${prefijo}::/64`;
}

/**
 * Claves de los dos contadores de intentos fallidos de inicio de sesión.
 * El correo se normaliza para que `Ana@X.co` y `ana@x.co ` cuenten juntos, y la
 * IP con `conexionParaLimite`.
 *
 * La IP viene de `x-forwarded-for`, que en Vercel fija la plataforma: según su
 * documentación, sobrescribe la cabecera y no reenvía IPs externas, para que
 * nadie la falsifique. Si algún día se pone otro proxy delante de Vercel, esa
 * cabecera pasa a traer la IP del proxy y todo el tráfico compartiría un
 * contador: hay que revisar este punto (N4 del issue #242).
 */
export function clavesLoginFallido(
  ip: string,
  centro: string,
  email: string,
): { cuenta: string; ip: string } {
  const correo = email.trim().toLowerCase();
  const conexion = conexionParaLimite(ip);
  return {
    cuenta: getRateLimitKey('login-fallos', `${conexion}:${centro}:${correo}`),
    ip: getRateLimitKey('login-fallos-ip', conexion),
  };
}

/** Exported for testing — clears the internal rate limit store */
export function _resetRateLimitStore(): void {
  rateLimitStore.clear();
  limiterCache.clear();
  warnedMissingUpstash = false;
}
