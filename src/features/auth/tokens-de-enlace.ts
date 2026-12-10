/**
 * Tokens de los enlaces por correo: activación de cuenta (48 h) y
 * recuperación de contraseña (30 min). Comparten la tabla
 * `password_reset_tokens`.
 *
 * Tres reglas:
 *
 *  1. **En la base va la huella, no el token.** La columna `token` guarda el
 *     SHA-256 del valor que viaja en el enlace. Quien lea la tabla (un backup,
 *     un acceso de solo lectura) no puede usar los enlaces vigentes. SHA-256
 *     sin sal alcanza: el token son 32 bytes aleatorios, no una contraseña.
 *  2. **Un enlace nuevo invalida los anteriores** de la misma cuenta. Si se
 *     reenvía la activación o se pide dos veces la recuperación, solo sirve
 *     el último correo.
 *  3. **Se consume una sola vez, de forma atómica.** `consumirTokenDeEnlace`
 *     lo marca usado con una escritura condicional (`used = false` y sin
 *     vencer). Antes se marcaba después de cambiar la contraseña: dos envíos
 *     simultáneos del mismo enlace pasaban los dos.
 *
 * Sin `'use server'`: lo usan las actions de auth y de usuarios.
 */

import { createHash, randomBytes } from 'crypto';

import prisma from '@/lib/prisma';

type Cliente = Pick<typeof prisma, 'passwordResetToken'>;

/** Lo que dura un enlace de activación. El correo lo dice en palabras. */
export const HORAS_DE_ACTIVACION = 48;
export const DURACION_DE_ACTIVACION_EN_PALABRAS = '48 horas';

export function vencimientoDeActivacion(desde: Date = new Date()): Date {
  return new Date(desde.getTime() + HORAS_DE_ACTIVACION * 60 * 60 * 1000);
}

/**
 * Enlace a la pantalla de nueva contraseña. El centro va por su slug: la
 * pantalla y `resetPassword` lo buscan así (#237).
 */
export function enlaceDeNuevaContrasena(token: string, tenantSlug: string) {
  const base = process.env.APP_URL || 'http://localhost:3000';
  return `${base}/reset-password?token=${encodeURIComponent(token)}&db=${encodeURIComponent(tenantSlug)}`;
}

/** Huella con la que se guarda y se busca un token. */
export function huellaDeToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Formato de los tokens que se emitían antes de guardar la huella
 * (`randomUUID()`). Ver `buscarTokenDeEnlace`.
 */
const TOKEN_EN_CLARO_ANTERIOR =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Crea un token para el enlace y deja sin efecto los anteriores sin usar de
 * esa cuenta. Devuelve el valor para el enlace: no se guarda en ningún lado,
 * así que no se puede volver a obtener.
 */
export async function emitirTokenDeEnlace(datos: {
  email: string;
  tenantId: string;
  expiresAt: Date;
}): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await prisma.$transaction(async (tx) => {
    await tx.passwordResetToken.updateMany({
      where: { email: datos.email, tenantId: datos.tenantId, used: false },
      data: { used: true },
    });
    await tx.passwordResetToken.create({
      data: { ...datos, token: huellaDeToken(token) },
    });
  });
  return token;
}

/**
 * La fila del token que trae un enlace, o `null`.
 *
 * Compatibilidad: los enlaces enviados antes de este cambio guardaban el UUID
 * en claro, y los de activación duran 48 h. Si el valor tiene la forma de ese
 * UUID, se busca también tal cual. Un UUID no puede coincidir con una huella
 * (64 hex sin guiones), así que la huella filtrada de la base no sirve como
 * token. Cuando pasen 48 h del despliegue ya no queda ninguno vigente y esta
 * rama se puede quitar.
 */
export async function buscarTokenDeEnlace(token: string, db: Cliente = prisma) {
  const porHuella = await db.passwordResetToken.findUnique({
    where: { token: huellaDeToken(token) },
  });
  if (porHuella || !TOKEN_EN_CLARO_ANTERIOR.test(token)) return porHuella;
  return db.passwordResetToken.findUnique({ where: { token } });
}

/**
 * Marca el token como usado si todavía sirve. `true` solo para la primera
 * llamada: es la que puede seguir con el cambio de contraseña.
 */
export async function consumirTokenDeEnlace(
  id: string,
  db: Cliente = prisma,
): Promise<boolean> {
  const { count } = await db.passwordResetToken.updateMany({
    where: { id, used: false, expiresAt: { gt: new Date() } },
    data: { used: true },
  });
  return count === 1;
}

/**
 * Días que se conserva un token después de vencer. Vencido ya no abre nada
 * (`consumirTokenDeEnlace` lo rechaza), y la emisión y el uso quedan en la
 * auditoría; el margen es para contestar en soporte «el enlace no me
 * funcionó» mirando la fila.
 */
export const DIAS_ANTES_DE_PURGAR = 7;

/**
 * Borra los tokens de un centro vencidos hace más de `DIAS_ANTES_DE_PURGAR`,
 * usados o no. Sin esto la tabla crece con cada recuperación y cada alta, y
 * guarda correos de cuentas que quizá ya no existen. La llama el cron diario
 * (`/api/cron/alerts`), una vez por centro. Devuelve cuántos borró.
 */
export async function purgarTokensDeEnlaceVencidos(
  { tenantId, ahora = new Date() }: { tenantId: string; ahora?: Date },
  db: Cliente = prisma,
): Promise<number> {
  const limite = new Date(
    ahora.getTime() - DIAS_ANTES_DE_PURGAR * 24 * 60 * 60 * 1000,
  );
  const { count } = await db.passwordResetToken.deleteMany({
    where: { tenantId, expiresAt: { lt: limite } },
  });
  return count;
}
