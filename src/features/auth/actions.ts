'use server';

import { revalidateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import bcrypt from 'bcrypt';
import { cookies } from 'next/headers';

import { emailService } from '@/lib/email';
import { logger } from '@/lib/logger';
// Importación circular: audit-log importa `authenticateUser` de este archivo.
// No molesta porque ninguno de los dos usa al otro mientras se carga el módulo,
// solo dentro de sus funciones.
import { createAuditLog } from '@/features/audit-log/registro';
import { seedRequestContextFromHeaders } from '@/lib/request-context';
import { headers } from 'next/headers';
import {
  checkRateLimit,
  clavesLoginFallido,
  devolverIntento,
  getRateLimitKey,
  RATE_LIMIT_CONFIGS,
  resetRateLimit,
} from '@/lib/rate-limit';

import prisma from '@/lib/prisma';
import {
  buscarTokenDeEnlace,
  consumirTokenDeEnlace,
  emitirTokenDeEnlace,
  enlaceDeNuevaContrasena,
} from './tokens-de-enlace';
import type { TenantId } from '@/lib/prisma';
import {
  createAccessToken,
  createRefreshToken,
  verifyToken,
  verifyRefreshToken,
  setAuthCookies,
  clearAuthCookies,
} from '@/lib/auth';

import {
  loginSchema,
  validateSessionResultSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
  type AuthResult,
  type ValidateSessionResult,
  type PermissionCheck,
  type PasswordResetResult,
} from './schemas';

export async function authenticateUser() {
  // Siembra el requestId (header del middleware) en AsyncLocalStorage:
  // authenticateUser es el entry point de casi toda server action, así que
  // todos los logs posteriores de la action llevan requestId automático.
  await seedRequestContextFromHeaders();

  const cookieStore = await cookies();
  const accessToken = cookieStore.get('access-token')?.value;

  if (!accessToken) {
    throw new Error('No hay token de acceso');
  }

  const payload = await verifyToken(accessToken);
  if (!payload) {
    throw new Error('Token inválido');
  }

  const tenantId = payload.tenantId as TenantId;
  if (!tenantId) {
    throw new Error('Tenant no especificado en el token');
  }

  // Verify that the tenant exists
  const tenant = await prisma.tenant.findUnique({
    where: { slug: tenantId },
  });

  if (!tenant) {
    throw new Error('Tenant no encontrado');
  }

  const user = await prisma.user.findUnique({
    where: {
      id: payload.id,
      tenantId: tenant.id,
    },
    include: {
      role: {
        include: {
          permissions: {
            include: {
              permission: true,
            },
          },
        },
      },
    },
  });

  if (!user) {
    throw new Error('Usuario no encontrado');
  }

  // A-6 (revocación de sesiones): este access token se emitió con una
  // versión que ya no es la vigente — cambió la contraseña (o, el día que
  // exista, se desactivó la cuenta) después de emitirlo. `authenticateUser`
  // es el entry point de casi toda server action, así que esto cierra el
  // acceso de inmediato sin esperar a que el token expire por su cuenta.
  if (payload.tokenVersion !== user.tokenVersion) {
    throw new Error('Sesión inválida. Inicie sesión nuevamente.');
  }

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      roleName: user.role.name,
      professionalCard: user.professionalCard || '',
      permissions: user.role.permissions.map((rp) => rp.permission.name),
    },
    tenantId: tenant.id,
    // El SLUG del centro (`armonia` | `constructores-paz`), no el cuid de
    // `tenantId`. Es la clave que usan los mapas por tenant
    // (CENTRO_BY_TENANT, branding-assets, membrete) — ver
    // `tenant-slug.ts` para por qué `tenantId` no sirve para eso.
    tenantSlug: tenantId,
  };
}

/**
 * Authenticate the user AND verify they have the required permission.
 * Use this in server actions as a one-liner authorization check.
 */
export async function requireActionPermission(permission: string) {
  const { user, tenantId } = await authenticateUser();
  if (!user.permissions.includes(permission)) {
    throw new Error(`No tiene permisos para: ${permission}`);
  }
  return { user, tenantId };
}

async function getClientIp(): Promise<string> {
  try {
    const headersList = await headers();
    return (
      headersList.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      headersList.get('x-real-ip') ||
      'unknown'
    );
  } catch {
    return 'unknown';
  }
}

export async function loginUser(input: unknown): Promise<AuthResult> {
  // Si el login se corta por un error, el intento que ya se consumió no fue
  // un fallo de contraseña: el `catch` lo devuelve.
  let devolverSiSeCorta: (() => Promise<void>) | null = null;
  try {
    // Action no autenticada: sembrar el contexto aquí directamente.
    await seedRequestContextFromHeaders();

    const validatedInput = loginSchema.parse(input);
    const { email, password, tenantId } = validatedInput;
    const tenantIdValue = tenantId as TenantId;

    // Límite de intentos: cuentan solo los FALLIDOS, por cuenta y por IP
    // (ver RATE_LIMIT_CONFIGS.loginFallidosPorCuenta). Se CONSUME un intento
    // de cada contador antes de mirar la contraseña, y se devuelve si no fue
    // un fallo (ver `devolverIntento`). Consultar primero y registrar el fallo
    // después de bcrypt dejaba pasar todas las peticiones paralelas.
    const ip = await getClientIp();
    const claves = clavesLoginFallido(ip, tenantIdValue, email);
    const CUENTA = RATE_LIMIT_CONFIGS.loginFallidosPorCuenta;
    const IP = RATE_LIMIT_CONFIGS.loginFallidosPorIp;
    const [porCuenta, porIp] = await Promise.all([
      checkRateLimit(claves.cuenta, CUENTA),
      checkRateLimit(claves.ip, IP),
    ]);
    if (!porCuenta.allowed || !porIp.allowed) {
      // Un intento bloqueado no prueba ninguna contraseña: no suma. Sin esto,
      // alguien que reintenta con su cuenta bloqueada gastaría el cupo de la
      // conexión de toda la oficina.
      await Promise.all([
        devolverIntento(claves.cuenta, CUENTA, porCuenta),
        devolverIntento(claves.ip, IP, porIp),
      ]);
      const esperaMs = Math.max(
        porCuenta.allowed ? 0 : porCuenta.resetInMs,
        porIp.allowed ? 0 : porIp.resetInMs,
      );
      const minutesRemaining = Math.max(1, Math.ceil(esperaMs / 60000));
      // Una cuenta bloqueada casi siempre es alguien que olvidó su clave
      // (evento esperado: info). Una conexión entera bloqueada es la señal
      // de alguien probando claves en muchos correos: warn, llega a Sentry.
      if (porIp.allowed) {
        logger.info('Inicio de sesión bloqueado por intentos fallidos', {
          action: 'login-rate-limit',
          motivo: 'cuenta',
        });
      } else {
        logger.warn('Inicio de sesión bloqueado por intentos fallidos', {
          action: 'login-rate-limit',
          motivo: 'ip',
        });
      }
      return {
        success: false,
        message: `Demasiados intentos de inicio de sesión. Intente nuevamente en ${minutesRemaining} minutos.`,
      };
    }

    // Desde acá el intento ya está contado como fallo: los caminos de
    // credenciales inválidas no tienen que hacer nada más.
    devolverSiSeCorta = async () => {
      await Promise.all([
        devolverIntento(claves.cuenta, CUENTA, porCuenta),
        devolverIntento(claves.ip, IP, porIp),
      ]);
    };

    // Get tenant information
    const tenant = await prisma.tenant.findUnique({
      where: { slug: tenantIdValue },
    });

    if (!tenant) {
      return {
        success: false,
        message: 'Tenant no encontrado.',
      };
    }

    const user = await prisma.user.findUnique({
      where: {
        email_tenantId: {
          email,
          tenantId: tenant.id,
        },
      },
      include: {
        role: {
          include: {
            permissions: {
              include: {
                permission: true,
              },
            },
          },
        },
        tenant: true,
      },
    });

    if (!user?.password) {
      return {
        success: false,
        message: 'Credenciales inválidas. Verifique su correo y contraseña.',
      };
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      return {
        success: false,
        message: 'Credenciales inválidas. Verifique su correo y contraseña.',
      };
    }

    // Credenciales correctas: no fue un fallo. La cuenta se vacía entera (sus
    // fallos anteriores ya no cuentan); del contador por IP solo se devuelve
    // este intento, así que un atacante no lo vacía entrando con una cuenta
    // propia. Después de esto, un error ya no devuelve nada más.
    devolverSiSeCorta = null;
    await Promise.all([
      resetRateLimit(claves.cuenta, CUENTA),
      devolverIntento(claves.ip, IP, porIp),
    ]);

    // Force password change for accounts created by admin
    if ((user as Record<string, unknown>).mustChangePassword) {
      return {
        success: false,
        message:
          'Debe establecer una nueva contraseña. Revise su correo para el enlace de activación, o solicite un nuevo enlace usando "¿Olvidó su contraseña?".',
      };
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLogin: new Date() },
    });

    const sessionData = {
      id: user.id,
      name: user.name,
      email: user.email,
      roleId: user.roleId,
      roleName: user.role.name,
      permissions: user.role.permissions.map((rp) => rp.permission.name),
      tenantId: tenantIdValue,
      tenantName: user.tenant.name,
      lastLogin: new Date(),
      tokenVersion: user.tokenVersion,
    };

    const accessToken = await createAccessToken(sessionData);
    const refreshToken = await createRefreshToken({
      userId: user.id,
      tenantId: tenantIdValue,
      tokenVersion: user.tokenVersion,
    });

    await setAuthCookies(accessToken, refreshToken);

    revalidateTag('auth');

    // A-3: los tokens NO se devuelven en el body — viajan solo en las
    // cookies httpOnly seteadas arriba.
    return {
      success: true,
      message: 'Inicio de sesión exitoso',
      user: sessionData,
    };
  } catch (error) {
    if (devolverSiSeCorta) {
      await devolverSiSeCorta().catch(() => {});
    }
    logger.error('Login error', error);
    return {
      success: false,
      message: 'Error interno del servidor. Intente nuevamente.',
    };
  }
}

export async function logoutUser(): Promise<void> {
  try {
    await clearAuthCookies();
    revalidateTag('auth');
  } catch (error) {
    logger.error('Logout error', error);
  }

  // Always redirect to home page after logout, even on error
  // This prevents any authenticated pages from trying to fetch data
  // with cleared credentials, which would cause the "No hay token de acceso" error
  redirect('/');
}

export async function validateSession(): Promise<ValidateSessionResult> {
  try {
    const cookieStore = await cookies();
    const accessToken = cookieStore.get('access-token')?.value;

    if (!accessToken) {
      return {
        valid: false,
        error: 'No hay token de acceso',
      };
    }

    const payload = await verifyToken(accessToken);
    if (!payload) {
      return {
        valid: false,
        error: 'Token inválido',
      };
    }

    const tenantId = payload.tenantId as TenantId;
    const tenant = await prisma.tenant.findUnique({
      where: { slug: tenantId },
    });

    if (!tenant) {
      return {
        valid: false,
        error: 'Tenant no encontrado',
      };
    }

    const user = await prisma.user.findUnique({
      where: {
        id: payload.id,
        tenantId: tenant.id,
      },
      include: {
        role: {
          include: {
            permissions: {
              include: {
                permission: true,
              },
            },
          },
        },
        tenant: true,
      },
    });

    if (!user) {
      return {
        valid: false,
        error: 'Usuario no encontrado',
      };
    }

    // A-6 (revocación de sesiones): mismo chequeo que authenticateUser —
    // validateSession también lee la fila fresca, así que es otro punto
    // donde un token con versión vieja debe reportarse inválido en vez de
    // confirmar una sesión que ya se revocó.
    if (payload.tokenVersion !== user.tokenVersion) {
      return {
        valid: false,
        error: 'Sesión inválida. Inicie sesión nuevamente.',
      };
    }

    const validatedResult = validateSessionResultSchema.parse({
      valid: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        roleId: user.roleId,
        roleName: user.role.name,
        permissions: user.role.permissions.map((rp) => rp.permission.name),
        tenantId: tenantId,
        tenantName: user.tenant.name,
        lastLogin: user.lastLogin || new Date(),
        tokenVersion: user.tokenVersion,
      },
    });

    return validatedResult;
  } catch (error) {
    logger.error('Session validation error', error);
    return {
      valid: false,
      error: 'Error al validar sesión',
    };
  }
}

export async function checkUserPermission(
  permission: string,
): Promise<PermissionCheck> {
  try {
    const cookieStore = await cookies();
    const accessToken = cookieStore.get('access-token')?.value;

    if (!accessToken) {
      return {
        hasPermission: false,
        userPermissions: [],
        requiredPermission: permission,
      };
    }

    const payload = await verifyToken(accessToken);
    if (!payload) {
      return {
        hasPermission: false,
        userPermissions: [],
        requiredPermission: permission,
      };
    }

    const hasPermission = payload.permissions.includes(permission);

    return {
      hasPermission,
      userPermissions: payload.permissions,
      requiredPermission: permission,
    };
  } catch (error) {
    logger.error('Permission check error', error);
    return {
      hasPermission: false,
      userPermissions: [],
      requiredPermission: permission,
    };
  }
}

export async function refreshAccessToken(): Promise<AuthResult> {
  try {
    const cookieStore = await cookies();
    const refreshToken = cookieStore.get('refresh-token')?.value;

    if (!refreshToken) {
      return {
        success: false,
        message: 'No hay token de actualización',
      };
    }

    const refreshPayload = await verifyRefreshToken(refreshToken);
    if (!refreshPayload) {
      return {
        success: false,
        message: 'Token de actualización inválido',
      };
    }

    const tenantIdValue = refreshPayload.tenantId as TenantId;
    const tenant = await prisma.tenant.findUnique({
      where: { slug: tenantIdValue },
    });

    if (!tenant) {
      return {
        success: false,
        message: 'Tenant no encontrado',
      };
    }

    const user = await prisma.user.findUnique({
      where: {
        id: refreshPayload.userId,
        tenantId: tenant.id,
      },
      include: {
        role: {
          include: {
            permissions: {
              include: {
                permission: true,
              },
            },
          },
        },
        tenant: true,
      },
    });

    if (!user) {
      return {
        success: false,
        message: 'Usuario no encontrado',
      };
    }

    // A-6 (revocación de sesiones): el refresh token se emitió con una
    // versión que ya no es la vigente. Sin este chequeo, un refresh token
    // robado ANTES de un cambio de contraseña podría seguir emitiendo access
    // tokens nuevos y válidos indefinidamente (cada uno con la versión
    // ACTUAL, que los volvería a validar en authenticateUser) — este es el
    // único punto que cierra esa puerta, porque es el único que compara la
    // versión del REFRESH token contra la base.
    if (refreshPayload.tokenVersion !== user.tokenVersion) {
      await clearAuthCookies();
      return {
        success: false,
        message: 'Sesión inválida. Inicie sesión nuevamente.',
      };
    }

    // Block refresh if user must change password
    if ((user as Record<string, unknown>).mustChangePassword) {
      await clearAuthCookies();
      return {
        success: false,
        message:
          'Debe establecer una nueva contraseña antes de continuar. Revise su correo para el enlace de activación.',
      };
    }

    const sessionData = {
      id: user.id,
      name: user.name,
      email: user.email,
      roleId: user.roleId,
      roleName: user.role.name,
      permissions: user.role.permissions.map((rp) => rp.permission.name),
      tenantId: tenantIdValue,
      tenantName: user.tenant.name,
      lastLogin: user.lastLogin || new Date(),
      tokenVersion: user.tokenVersion,
    };

    const newAccessToken = await createAccessToken(sessionData);
    const newRefreshToken = await createRefreshToken({
      userId: user.id,
      tenantId: tenantIdValue,
      tokenVersion: user.tokenVersion,
    });

    await setAuthCookies(newAccessToken, newRefreshToken);

    // A-3: los tokens NO se devuelven en el body — viajan solo en las
    // cookies httpOnly seteadas arriba.
    return {
      success: true,
      message: 'Token actualizado exitosamente',
      user: sessionData,
    };
  } catch (error) {
    logger.error('Token refresh error', error);
    return {
      success: false,
      message: 'Error al actualizar token',
    };
  }
}

export async function switchDatabase(): Promise<void> {
  try {
    await clearAuthCookies();
    revalidateTag('auth');
  } catch (error) {
    logger.error('Tenant switch error', error);
  }

  // redirect() señala la redirección lanzando NEXT_REDIRECT, así que NO puede
  // estar dentro del try: el catch lo registraría como un error falso y lo
  // confundiría con un fallo real de clearAuthCookies. Va fuera para que se
  // ejecute siempre — también tras un error — y el usuario no se quede en una
  // página autenticada (mismo patrón que logoutUser).
  redirect('/');
}

export async function forgotPassword(
  input: unknown,
): Promise<PasswordResetResult> {
  try {
    const ip = await getClientIp();
    const rateLimitResult = await checkRateLimit(
      getRateLimitKey('forgotPassword', ip),
      RATE_LIMIT_CONFIGS.forgotPassword,
    );
    if (!rateLimitResult.allowed) {
      const minutesRemaining = Math.ceil(rateLimitResult.resetInMs / 60000);
      return {
        success: false,
        message: `Demasiados intentos. Intente nuevamente en ${minutesRemaining} minutos.`,
      };
    }
    const validatedInput = forgotPasswordSchema.parse(input);
    const { email, tenantId } = validatedInput;
    const tenantIdValue = tenantId as TenantId;

    // Get tenant information
    const tenant = await prisma.tenant.findUnique({
      where: { slug: tenantIdValue },
    });

    if (!tenant) {
      return {
        success: false,
        message: 'Tenant no encontrado.',
      };
    }

    // Check if user exists
    const user = await prisma.user.findUnique({
      where: {
        email_tenantId: {
          email,
          tenantId: tenant.id,
        },
      },
    });

    if (!user) {
      // User requested to show explicit error when email doesn't exist
      return {
        success: false,
        message:
          'El correo electrónico no está registrado en el sistema. Verifique la dirección de correo o registrese primero.',
      };
    }

    // 30 minutos. Se guarda la huella y el pedido anula los enlaces
    // anteriores de esta cuenta (tokens-de-enlace.ts).
    const expiresAt = new Date();
    expiresAt.setMinutes(expiresAt.getMinutes() + 30);
    const resetToken = await emitirTokenDeEnlace({
      email,
      tenantId: tenant.id,
      expiresAt,
    });

    // Send password reset email
    const resetUrl = enlaceDeNuevaContrasena(resetToken, tenantIdValue);

    const emailSent = await emailService.sendPasswordResetEmail(email, {
      name: user.name,
      resetUrl,
      database: tenantIdValue,
      expiresIn: '30 minutos',
    });

    if (!emailSent) {
      // El email es PII: va en el contexto para que el logger lo redacte.
      logger.error('Failed to send password reset email', undefined, {
        action: 'forgotPassword',
        email,
      });
      return {
        success: false,
        message:
          'Error al enviar el correo de recuperación. Verifique la dirección de correo e intente nuevamente.',
      };
    }

    return {
      success: true,
      message:
        'Correo de recuperación enviado exitosamente. Revise su bandeja de entrada y siga las instrucciones.',
    };
  } catch (error) {
    logger.error('Forgot password error', error);
    return {
      success: false,
      message: 'Error interno del servidor. Intente nuevamente.',
    };
  }
}

export async function resetPassword(
  input: unknown,
): Promise<PasswordResetResult> {
  try {
    const ip = await getClientIp();
    const rateLimitResult = await checkRateLimit(
      getRateLimitKey('resetPassword', ip),
      RATE_LIMIT_CONFIGS.resetPassword,
    );
    if (!rateLimitResult.allowed) {
      const minutesRemaining = Math.ceil(rateLimitResult.resetInMs / 60000);
      return {
        success: false,
        message: `Demasiados intentos. Intente nuevamente en ${minutesRemaining} minutos.`,
      };
    }
    const validatedInput = resetPasswordSchema.parse(input);
    const { token, password, tenantId } = validatedInput;
    const tenantIdValue = tenantId as TenantId;

    // Get tenant information
    const tenant = await prisma.tenant.findUnique({
      where: { slug: tenantIdValue },
    });

    if (!tenant) {
      return {
        success: false,
        message: 'Tenant no encontrado.',
      };
    }

    // Find and validate reset token
    const resetTokenRecord = await buscarTokenDeEnlace(token);

    if (
      !resetTokenRecord ||
      resetTokenRecord.used ||
      resetTokenRecord.tenantId !== tenant.id
    ) {
      return {
        success: false,
        message: 'Token de recuperación inválido o expirado.',
      };
    }

    if (new Date() > resetTokenRecord.expiresAt) {
      return {
        success: false,
        message: 'El token de recuperación ha expirado.',
      };
    }

    // Find user
    const user = await prisma.user.findUnique({
      where: {
        email_tenantId: {
          email: resetTokenRecord.email,
          tenantId: tenant.id,
        },
      },
    });

    if (!user) {
      return {
        success: false,
        message: 'Usuario no encontrado.',
      };
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(password, 12);

    // Update user password and clear activation flag.
    // A-6: incrementa tokenVersion — invalida cualquier JWT emitido antes de
    // este reseteo (quien lo pidió no tenía ninguna sesión vigente que
    // preservar: llegó por el enlace del correo, no logueado).
    //
    // El token se consume primero y en la misma transacción: si otro envío
    // del mismo enlace ya lo usó, no se cambia nada. Antes se marcaba usado
    // al final, y dos envíos simultáneos cambiaban la contraseña los dos.
    const consumido = await prisma.$transaction(async (tx) => {
      if (!(await consumirTokenDeEnlace(resetTokenRecord.id, tx))) {
        return false;
      }
      await tx.user.update({
        where: { id: user.id },
        data: {
          password: hashedPassword,
          mustChangePassword: false,
          tokenVersion: { increment: 1 },
        },
      });
      return true;
    });
    if (!consumido) {
      return {
        success: false,
        message: 'Token de recuperación inválido o expirado.',
      };
    }

    // Justo después del update: lo que venga puede fallar, y la contraseña ya
    // cambió. Si el registro no se escribe, el reseteo sigue: recuperar el acceso
    // a una cuenta no puede depender de la auditoría (la constancia queda en el
    // log, ver `createAuditLog`).
    await createAuditLog({
      action: 'updated',
      entityType: 'user',
      entityId: user.id,
      entityName: user.name,
      // No hay sesión. El actor es el dueño de la cuenta, pero lo único
      // comprobado es que alguien tenía el enlace: de ahí `via`.
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId: tenant.id,
      metadata: {
        changedFields: 'password, mustChangePassword, tokenVersion',
        via: 'enlace por correo, sin sesión',
      },
    });

    return {
      success: true,
      message:
        'Contraseña actualizada exitosamente. Puede iniciar sesión con su nueva contraseña.',
    };
  } catch (error) {
    logger.error('Reset password error', error);
    return {
      success: false,
      message: 'Error interno del servidor. Intente nuevamente.',
    };
  }
}

export async function changePassword(input: unknown): Promise<{
  success: boolean;
  message?: string;
}> {
  try {
    const ip = await getClientIp();
    const rateLimitResult = await checkRateLimit(
      getRateLimitKey('changePassword', ip),
      RATE_LIMIT_CONFIGS.changePassword,
    );
    if (!rateLimitResult.allowed) {
      const minutesRemaining = Math.ceil(rateLimitResult.resetInMs / 60000);
      return {
        success: false,
        message: `Demasiados intentos. Intente nuevamente en ${minutesRemaining} minutos.`,
      };
    }
    const validatedInput = changePasswordSchema.parse(input);
    const { currentPassword, newPassword } = validatedInput;

    // Get current user session
    const cookieStore = await cookies();
    const accessToken = cookieStore.get('access-token')?.value;

    if (!accessToken) {
      return {
        success: false,
        message: 'Sesión no válida. Inicie sesión nuevamente.',
      };
    }

    const payload = await verifyToken(accessToken);
    if (!payload) {
      return {
        success: false,
        message: 'Sesión expirada. Inicie sesión nuevamente.',
      };
    }

    const tenantIdValue = payload.tenantId as TenantId;
    const tenant = await prisma.tenant.findUnique({
      where: { slug: tenantIdValue },
    });

    if (!tenant) {
      return {
        success: false,
        message: 'Tenant no encontrado.',
      };
    }

    // Get user with current password
    const user = await prisma.user.findUnique({
      where: {
        id: payload.id,
        tenantId: tenant.id,
      },
      select: {
        id: true,
        email: true,
        name: true,
        professionalCard: true,
        password: true,
      },
    });

    if (!user || !user.password) {
      return {
        success: false,
        message: 'Usuario no encontrado.',
      };
    }

    // Verify current password

    const isCurrentPasswordValid = await bcrypt.compare(
      currentPassword,
      user.password,
    );

    if (!isCurrentPasswordValid) {
      return {
        success: false,
        message: 'La contraseña actual es incorrecta.',
      };
    }

    // Check if new password is different from current
    const isSamePassword = await bcrypt.compare(newPassword, user.password);
    if (isSamePassword) {
      return {
        success: false,
        message: 'La nueva contraseña debe ser diferente a la actual.',
      };
    }

    // Hash new password
    const hashedNewPassword = await bcrypt.hash(newPassword, 12);

    // Update password. A-6: incrementa tokenVersion — invalida cualquier
    // otra sesión (otro dispositivo, otra pestaña) que tenga un JWT emitido
    // con la versión anterior.
    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashedNewPassword,
        lastLogin: new Date(), // Update last login to current time
        tokenVersion: { increment: 1 },
      },
    });

    // Justo después del update, por lo mismo que en `resetPassword`.
    await createAuditLog({
      action: 'updated',
      entityType: 'user',
      entityId: user.id,
      entityName: user.name,
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId: tenant.id,
      metadata: {
        changedFields: 'password, lastLogin, tokenVersion',
        via: 'sesión propia',
      },
    });

    // A-6: quien acaba de cambiar su propia contraseña con éxito no debería
    // quedar deslogueado de su propia sesión actual por el incremento de
    // arriba — se reemiten sus cookies con la versión NUEVA, en el mismo
    // tenant/rol/permisos que ya traía el token vigente (nada de eso cambió
    // al cambiar la contraseña).
    const newAccessToken = await createAccessToken({
      id: payload.id,
      name: payload.name,
      email: payload.email,
      roleId: payload.roleId,
      roleName: payload.roleName,
      permissions: payload.permissions,
      tenantId: payload.tenantId,
      tenantName: payload.tenantName,
      lastLogin: updatedUser.lastLogin ?? new Date(),
      tokenVersion: updatedUser.tokenVersion,
    });
    const newRefreshToken = await createRefreshToken({
      userId: payload.id,
      tenantId: payload.tenantId,
      tokenVersion: updatedUser.tokenVersion,
    });
    await setAuthCookies(newAccessToken, newRefreshToken);

    revalidateTag('auth');

    return {
      success: true,
      message: 'Contraseña cambiada exitosamente',
    };
  } catch (error) {
    logger.error('Error in changePassword', error);
    return {
      success: false,
      message:
        error instanceof Error ? error.message : 'Error al cambiar contraseña',
    };
  }
}
