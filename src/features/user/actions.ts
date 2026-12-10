'use server';

import { revalidateTag } from 'next/cache';
import bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { z } from 'zod';

import prisma from '@/lib/prisma';
import { CASO_ACTIVO, incluyendoPapelera, soloPapelera } from '@/lib/papelera';
import {
  avisoCorreoDeActivacionNoEnviado,
  CUENTA_YA_ACTIVADA,
  mensajeOperadorConCasos,
  SIN_PERMISO_PARA_ACTIVAR,
} from './mensajes';
import { P } from '@/lib/permissions';
import { authenticateUser } from '@/features/auth/actions';
import { emailService } from '@/lib/email';
import {
  DURACION_DE_ACTIVACION_EN_PALABRAS,
  emitirTokenDeEnlace,
  enlaceDeNuevaContrasena,
  vencimientoDeActivacion,
} from '@/features/auth/tokens-de-enlace';
import { logger } from '@/lib/logger';

import { createNotificationForAction } from '@/features/notification/actions';
import { createAuditLog } from '@/features/audit-log/registro';
import {
  dejaSinAdministracion,
  noPuedeAsignar,
  noPuedeModificarCuenta,
  permisosQueLeFaltan,
  PROPIO_ROL,
  rechazoPorLimite,
  rolDelCentro,
  ULTIMA_ADMINISTRACION,
} from '@/features/role/limites-de-permisos';

import {
  createUserSchema,
  updateUserSchema,
  userOutputSchema,
  userSummarySchema,
} from './schemas';

import type { User, UserSummaryData, AssignableOperator } from './schemas';

/**
 * Usuarios del centro que pueden quedar asignados como operador de un caso.
 *
 * Existe aparte de `getAllUsers` por un motivo de permisos, no de comodidad:
 * `getAllUsers` exige `Ver usuarios`, que **solo tiene el Administrador**.
 * Los dos roles que crean y editan casos —`Operadora de Insolvencia` y
 * `Abogado`— no lo tienen, así que si el selector de operador se alimentara de
 * ahí, se quedaría vacío justo para quienes lo necesitan (y hoy, de hecho, el
 * diálogo de alta falla para ellos: ver issue #83).
 *
 * Por eso esta acción se guarda por el permiso del trabajo que se está
 * haciendo —crear o editar casos— y no por el de administrar usuarios.
 *
 * Devuelve lo mínimo para pintar el selector: id, nombre y rol. En particular
 * NO devuelve correos, teléfonos, cédulas profesionales ni la lista de
 * permisos del rol, que es lo que `getAllUsers` sí expone.
 */
export async function getAssignableOperators(): Promise<{
  success: boolean;
  data?: AssignableOperator[];
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    const puedeAsignar =
      user.permissions.includes(P.CREAR_CASOS) ||
      user.permissions.includes(P.EDITAR_CASOS);

    if (!puedeAsignar) {
      return {
        success: false,
        error: 'No tiene permisos para asignar el operador de un caso',
      };
    }

    const users = await prisma.user.findMany({
      where: { tenantId },
      select: {
        id: true,
        name: true,
        role: { select: { name: true } },
      },
      orderBy: { name: 'asc' },
    });

    return {
      success: true,
      data: users.map((u) => ({
        id: u.id,
        name: u.name,
        roleName: u.role.name,
      })),
    };
  } catch (error) {
    logger.error('No se pudieron obtener los operadores asignables', error, {
      action: 'getAssignableOperators',
    });
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al obtener usuarios',
    };
  }
}

export async function getAllUsers(): Promise<{
  success: boolean;
  data?: User[];
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    // Check permission
    if (!user.permissions.includes(P.VER_USUARIOS)) {
      throw new Error('No tiene permisos para: Ver usuarios');
    }

    const users = await prisma.user.findMany({
      where: {
        tenantId,
      },
      // `select` y no `include`: un `include` trae la fila entera, contraseña
      // incluida, aunque esta pantalla no la use.
      select: {
        id: true,
        name: true,
        email: true,
        professionalCard: true,
        phone: true,
        address: true,
        roleId: true,
        lastLogin: true,
        createdDate: true,
        mustChangePassword: true,
        role: {
          select: {
            id: true,
            name: true,
            description: true,
            color: true,
            permissions: {
              select: { permission: { select: { name: true } } },
            },
          },
        },
        // Lectura anidada: no pasa por el filtro de la papelera de
        // src/lib/prisma.ts, así que se filtra a mano.
        assignedCases: { where: CASO_ACTIVO, select: { id: true } },
        _count: {
          select: { assignedCases: { where: soloPapelera } },
        },
      },
      orderBy: {
        name: 'asc',
      },
    });

    const formattedUsers = users.map(
      ({ _count, mustChangePassword, ...user }) => ({
        ...user,
        casosEnPapelera: _count.assignedCases,
        pendienteDeActivar: mustChangePassword,
        role: {
          ...user.role,
          permissions: user.role.permissions.map((rp) => rp.permission.name),
        },
      }),
    );

    const validated = userOutputSchema.array().parse(formattedUsers);
    return {
      success: true,
      data: validated,
    };
  } catch (error) {
    logger.error('Error fetching users', error, { action: 'get-users' });
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al obtener usuarios',
    };
  }
}

export async function createUser(input: unknown): Promise<{
  success: boolean;
  data?: UserSummaryData;
  error?: string;
  /** Presente si la cuenta se creó pero el correo de activación no salió. */
  aviso?: string;
}> {
  try {
    const { user, tenantId, tenantSlug } = await authenticateUser();

    // Check permission
    if (!user.permissions.includes(P.CREAR_USUARIOS)) {
      throw new Error('No tiene permisos para: Crear usuarios');
    }

    // Validate input
    const validatedInput = createUserSchema.parse(input);
    const { roleId, ...rest } = validatedInput;

    // El rol tiene que ser del centro y no dar permisos que quien crea no
    // tiene: si no, crear una cuenta con un correo propio y el rol
    // Administrador era subirse de rol por la puerta de al lado.
    const rol = await rolDelCentro(roleId, tenantId);
    if (!rol) return { success: false, error: 'Rol no encontrado' };
    const faltan = permisosQueLeFaltan(rol.permisos, user.permissions);
    if (faltan.length > 0) {
      return rechazoPorLimite(
        'asigna-permisos-que-no-tiene',
        noPuedeAsignar(rol.name, faltan),
        { action: 'create-user', actorId: user.id, roleId },
      );
    }

    // Temporary random password — user will set their own via activation link
    const tempPassword = randomUUID().replaceAll('-', '').slice(0, 16);
    const hashedPassword = await bcrypt.hash(tempPassword, 12);

    const createdUser = await prisma.user.create({
      data: {
        ...rest,
        password: hashedPassword,
        mustChangePassword: true,
        role: { connect: { id: roleId } },
        tenant: { connect: { id: tenantId } },
      },
      include: {
        role: true,
      },
    });

    revalidateTag('users');

    await createNotificationForAction(
      'user_created',
      createdUser.name,
      prisma,
      tenantId,
      createdUser.id,
      undefined,
      undefined,
      {
        name: user.name,
        email: user.email,
        roleName: user.roleName,
        professionalCard: user.professionalCard,
      },
    );

    await createAuditLog({
      action: 'created',
      entityType: 'user',
      entityId: createdUser.id,
      entityName: createdUser.name,
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId,
    });

    // Enlace de activación de 48 h, con la misma tabla que la recuperación de
    // contraseña (tokens-de-enlace.ts).
    const activationToken = await emitirTokenDeEnlace({
      email: createdUser.email,
      tenantId,
      expiresAt: vencimientoDeActivacion(),
    });

    // El enlace y el correo identifican al centro por su slug: la pantalla de
    // nueva contraseña y `resetPassword` lo buscan así. Con `tenantId` (el cuid)
    // el enlace no servía en un navegador sin centro guardado. El token sí se
    // guarda con `tenantId`, que es con lo que `resetPassword` lo compara.
    const activationUrl = enlaceDeNuevaContrasena(activationToken, tenantSlug);

    // El envío no puede convertir un alta hecha en un error: la cuenta ya
    // existe. Si el correo no sale (devuelve false, o lanza), se avisa a quien
    // la creó para que le diga a la persona cómo entrar. El detalle del fallo
    // ya queda en Sentry desde `emailService`.
    let correoEnviado: boolean;
    try {
      correoEnviado = await emailService.sendUserCreatedEmail(
        createdUser.email,
        {
          name: createdUser.name,
          email: createdUser.email,
          activationUrl,
          roleName: createdUser.role.name,
          database: tenantSlug,
          createdBy: user.name,
          expiresIn: DURACION_DE_ACTIVACION_EN_PALABRAS,
        },
      );
    } catch (error) {
      logger.error('Falló el envío del correo de activación', error, {
        action: 'create-user',
        userId: createdUser.id,
      });
      correoEnviado = false;
    }

    const validated = userSummarySchema.parse(createdUser);
    return {
      success: true,
      data: validated,
      ...(correoEnviado
        ? {}
        : { aviso: avisoCorreoDeActivacionNoEnviado(createdUser.email) }),
    };
  } catch (error) {
    logger.error('Error creating user', error, { action: 'create-user' });
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Error al crear usuario',
    };
  }
}

/**
 * Campos de la cuenta cuyo cambio queda en la auditoría, solo por su nombre. El
 * correo es la excepción: además guarda las dos direcciones (ver `updateUser`).
 */
const CAMPOS_AUDITADOS = [
  'name',
  'email',
  'phone',
  'address',
  'professionalCard',
  'roleId',
] as const;

/**
 * Tope para esperar a SMTP: `email.ts` no define timeouts y nodemailer puede
 * tardar minutos en rendirse. Sin esto, la función serverless podría morir con
 * la edición ya guardada, y quien edita vería un error que no es cierto.
 */
const ESPERA_AVISO_CORREO_MS = 5_000;

/**
 * Avisa al correo anterior de una cuenta. Nunca lanza: la edición ya quedó
 * guardada y bloquearla impediría corregir un correo mal escrito, que es lo que
 * permite recuperar la clave a quien perdió acceso a ese buzón.
 *
 * Se espera y no se usa `void`: en Vercel la función puede terminar al devolver
 * la respuesta y matar el envío en vuelo. Si `sendEmail` devuelve `false` no hay
 * nada que registrar aquí, porque él ya lo reportó a Sentry.
 */
async function avisarCambioDeCorreo(
  correoAnterior: string,
  userId: string,
  changedBy: string,
): Promise<void> {
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  try {
    const resultado = await Promise.race([
      emailService.sendEmailChangedNotice(correoAnterior, {
        changedBy,
        date: new Date(),
      }),
      new Promise<'sin-respuesta'>((resolve) => {
        temporizador = setTimeout(
          () => resolve('sin-respuesta'),
          ESPERA_AVISO_CORREO_MS,
        );
      }),
    ]);
    if (resultado === 'sin-respuesta') {
      logger.warn('El aviso de cambio de correo no se confirmó a tiempo', {
        action: 'update-user.aviso-correo',
        userId,
        esperaMs: ESPERA_AVISO_CORREO_MS,
      });
    }
  } catch (error) {
    logger.error('No se pudo avisar el cambio de correo', error, {
      action: 'update-user.aviso-correo',
      userId,
    });
  } finally {
    clearTimeout(temporizador);
  }
}

const CONTRASENA_NO_EDITABLE =
  'La contraseña no se cambia al editar un usuario. Cada usuario la cambia desde su perfil o con «¿Olvidó su contraseña?» al iniciar sesión.';

function traeContrasena(input: unknown): boolean {
  return (
    typeof input === 'object' &&
    input !== null &&
    (input as { password?: unknown }).password !== undefined
  );
}

export async function updateUser(input: unknown): Promise<{
  success: boolean;
  data?: UserSummaryData;
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    // Check permission
    if (!user.permissions.includes(P.EDITAR_USUARIOS)) {
      throw new Error('No tiene permisos para: Editar usuarios');
    }

    // Antes de parsear: Zod descarta las claves que no conoce, y la llamada
    // devolvería `success` sin haber cambiado la contraseña.
    if (traeContrasena(input)) {
      return { success: false, error: CONTRASENA_NO_EDITABLE };
    }

    // Validate input
    const validatedInput = updateUserSchema.parse(input);
    const { id, roleId, ...rest } = validatedInput;

    // Validate role belongs to the same tenant
    const rolNuevo = roleId ? await rolDelCentro(roleId, tenantId) : null;
    if (roleId && !rolNuevo) {
      return { success: false, error: 'Rol no encontrado' };
    }

    // La fila anterior y no las claves recibidas: el diálogo de edición envía
    // todos los campos en cada guardado, hayan cambiado o no.
    const anterior = await prisma.user.findFirst({
      where: { id, tenantId },
      select: {
        name: true,
        email: true,
        phone: true,
        address: true,
        professionalCard: true,
        roleId: true,
        role: {
          select: {
            permissions: { select: { permission: { select: { name: true } } } },
          },
        },
      },
    });
    if (!anterior) return { success: false, error: 'Usuario no encontrado' };

    const contexto = { action: 'update-user', actorId: user.id, userId: id };

    // Una cuenta con más permisos que la propia no se toca, ni siquiera el
    // correo: cambiarlo y pedir «¿Olvidó su contraseña?» es quedarse con ella.
    if (id !== user.id) {
      const deLaCuenta = anterior.role.permissions.map(
        (rp) => rp.permission.name,
      );
      if (permisosQueLeFaltan(deLaCuenta, user.permissions).length > 0) {
        return rechazoPorLimite(
          'cuenta-con-mas-permisos',
          noPuedeModificarCuenta(anterior.name, 'modificar'),
          contexto,
        );
      }
    }

    // El diálogo reenvía el mismo rol en cada guardado: solo cuenta si cambia.
    if (roleId && rolNuevo && roleId !== anterior.roleId) {
      if (id === user.id) {
        return rechazoPorLimite('propio-rol', PROPIO_ROL, {
          ...contexto,
          roleId,
        });
      }
      const faltan = permisosQueLeFaltan(rolNuevo.permisos, user.permissions);
      if (faltan.length > 0) {
        return rechazoPorLimite(
          'asigna-permisos-que-no-tiene',
          noPuedeAsignar(rolNuevo.name, faltan),
          { ...contexto, roleId },
        );
      }
      // Hoy ya lo implican las dos reglas de arriba (el último administrador
      // no se cambia el rol, y solo otro administrador toca su cuenta). Queda
      // explícita para que relajar una de ellas no deje al centro sin dueño.
      if (
        await dejaSinAdministracion(tenantId, { usuario: id, rolNuevo: roleId })
      ) {
        return rechazoPorLimite(
          'ultima-administracion',
          ULTIMA_ADMINISTRACION,
          { ...contexto, roleId },
        );
      }
    }

    const updatedUser = await prisma.user.update({
      where: {
        id,
        tenantId,
      },
      data: {
        ...rest,
        ...(roleId && { role: { connect: { id: roleId } } }),
      },
    });

    revalidateTag('users');

    const cambiados: string[] = CAMPOS_AUDITADOS.filter(
      (campo) => updatedUser[campo] !== anterior[campo],
    );
    const cambioDeCorreo = updatedUser.email !== anterior.email;

    // Antes de la notificación: si esta lanza, la edición ya está guardada y
    // tiene que quedar el registro y el aviso. El resultado no se mira porque
    // `createAuditLog` ya reporta su propio fallo y la edición no se puede
    // deshacer.
    //
    // Las direcciones van solo cuando cambia el correo: sin ellas, quien pone
    // el suyo, restablece la clave y restaura el original deja dos cambios de
    // `email` que no dicen adónde fue, y no se distingue una corrección de una
    // toma de la cuenta. Los demás campos quedan solo por su nombre.
    await createAuditLog({
      action: 'updated',
      entityType: 'user',
      entityId: updatedUser.id,
      entityName: updatedUser.name,
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId,
      metadata: {
        changedFields: cambiados.sort().join(', '),
        ...(cambioDeCorreo && {
          previousEmail: anterior.email,
          newEmail: updatedUser.email,
        }),
      },
    });

    if (cambioDeCorreo) {
      await avisarCambioDeCorreo(anterior.email, updatedUser.id, user.name);
    }

    await createNotificationForAction(
      'user_updated',
      updatedUser.name,
      prisma,
      tenantId,
      updatedUser.id,
      undefined,
      undefined,
      {
        name: user.name,
        email: user.email,
        roleName: user.roleName,
        professionalCard: user.professionalCard,
      },
    );

    const validated = userSummarySchema.parse(updatedUser);
    return {
      success: true,
      data: validated,
    };
  } catch (error) {
    logger.error('Error updating user', error, { action: 'update-user' });
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al actualizar usuario',
    };
  }
}

/**
 * Genera un enlace de activación nuevo para una cuenta que todavía no se
 * activó, lo envía por correo y lo devuelve para que quien administra lo
 * pueda copiar y hacer llegar por otro medio.
 *
 * Antes, si el correo del alta no llegaba (rebotado, en spam, o el envío
 * falló), la única salida era «¿Olvidó su contraseña?», que depende del mismo
 * correo. El enlace anterior deja de servir (tokens-de-enlace.ts).
 *
 * Límites, los mismos que editar una cuenta (cambiar el correo y pedir la
 * recuperación ya es quedarse con ella):
 *  - `Editar usuarios`, y la cuenta tiene que ser del centro;
 *  - solo cuentas sin activar (`mustChangePassword`); una activa recupera su
 *    acceso ella misma;
 *  - no se puede con una cuenta que tenga permisos que uno no tiene.
 *
 * El enlace no va a los logs ni a la auditoría: la auditoría registra que se
 * generó y si salió el correo.
 */
export async function reenviarEnlaceDeActivacion(userId: string): Promise<{
  success: boolean;
  error?: string;
  data?: { enlace: string; correoEnviado: boolean; email: string };
}> {
  try {
    const { user, tenantId, tenantSlug } = await authenticateUser();

    if (!user.permissions.includes(P.EDITAR_USUARIOS)) {
      return { success: false, error: SIN_PERMISO_PARA_ACTIVAR };
    }

    const cuenta = await prisma.user.findFirst({
      where: { id: z.string().min(1).parse(userId), tenantId },
      select: {
        id: true,
        name: true,
        email: true,
        mustChangePassword: true,
        role: {
          select: {
            name: true,
            permissions: { select: { permission: { select: { name: true } } } },
          },
        },
      },
    });
    if (!cuenta) return { success: false, error: 'Usuario no encontrado' };
    if (!cuenta.mustChangePassword) {
      return { success: false, error: CUENTA_YA_ACTIVADA };
    }

    const contexto = {
      action: 'reenviar-activacion',
      actorId: user.id,
      userId: cuenta.id,
    };
    const deLaCuenta = cuenta.role.permissions.map((rp) => rp.permission.name);
    if (permisosQueLeFaltan(deLaCuenta, user.permissions).length > 0) {
      return rechazoPorLimite(
        'cuenta-con-mas-permisos',
        noPuedeModificarCuenta(cuenta.name, 'modificar'),
        contexto,
      );
    }

    const token = await emitirTokenDeEnlace({
      email: cuenta.email,
      tenantId,
      expiresAt: vencimientoDeActivacion(),
    });
    const enlace = enlaceDeNuevaContrasena(token, tenantSlug);

    let correoEnviado: boolean;
    try {
      correoEnviado = await emailService.sendUserCreatedEmail(cuenta.email, {
        name: cuenta.name,
        email: cuenta.email,
        activationUrl: enlace,
        roleName: cuenta.role.name,
        database: tenantSlug,
        createdBy: user.name,
        expiresIn: DURACION_DE_ACTIVACION_EN_PALABRAS,
      });
    } catch (error) {
      logger.error(
        'Falló el reenvío del correo de activación',
        error,
        contexto,
      );
      correoEnviado = false;
    }

    await createAuditLog({
      action: 'updated',
      entityType: 'user',
      entityId: cuenta.id,
      entityName: cuenta.name,
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId,
      metadata: {
        changedFields: 'enlace de activación',
        via: 'enlace de activación regenerado',
        correoEnviado: correoEnviado ? 'sí' : 'no',
      },
    });

    return {
      success: true,
      data: { enlace, correoEnviado, email: cuenta.email },
    };
  } catch (error) {
    logger.error('Error al reenviar el enlace de activación', error, {
      action: 'reenviar-activacion',
    });
    return {
      success: false,
      error: 'No se pudo generar el enlace de activación. Intente de nuevo.',
    };
  }
}

export async function deleteUser(id: string): Promise<{
  success: boolean;
  data?: UserSummaryData;
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    // Check permission
    if (!user.permissions.includes(P.ELIMINAR_USUARIOS)) {
      throw new Error('No tiene permisos para: Eliminar usuarios');
    }

    // Prevent self-deletion
    if (id === user.id) {
      return { success: false, error: 'No puede eliminar su propia cuenta' };
    }

    const cuenta = await prisma.user.findFirst({
      where: { id, tenantId },
      select: {
        name: true,
        role: {
          select: {
            permissions: { select: { permission: { select: { name: true } } } },
          },
        },
      },
    });
    if (!cuenta) return { success: false, error: 'Usuario no encontrado' };

    const contexto = { action: 'delete-user', actorId: user.id, userId: id };
    const deLaCuenta = cuenta.role.permissions.map((rp) => rp.permission.name);
    if (permisosQueLeFaltan(deLaCuenta, user.permissions).length > 0) {
      return rechazoPorLimite(
        'cuenta-con-mas-permisos',
        noPuedeModificarCuenta(cuenta.name, 'eliminar'),
        contexto,
      );
    }
    // Después del límite de permisos: a quien no puede tocar la cuenta no se
    // le dice cuántos casos opera, ni se consulta.
    // Un operador de casos no se puede borrar: `Case.operatorId` es RESTRICT,
    // y antes la base lo rechazaba con un error de clave foránea en crudo. Los
    // casos de la papelera cuentan igual, porque también lo referencian.
    const [casos, enPapelera] = await Promise.all([
      prisma.case.count({
        where: { operatorId: id, tenantId, ...incluyendoPapelera },
      }),
      prisma.case.count({
        where: { operatorId: id, tenantId, ...soloPapelera },
      }),
    ]);
    if (casos > 0) {
      return {
        success: false,
        error: mensajeOperadorConCasos(cuenta.name, casos, enPapelera),
      };
    }

    // Como en `updateUser`: hoy lo implican las reglas de arriba, y queda
    // explícita por si alguna se relaja.
    if (
      await dejaSinAdministracion(tenantId, { usuario: id, rolNuevo: null })
    ) {
      return rechazoPorLimite(
        'ultima-administracion',
        ULTIMA_ADMINISTRACION,
        contexto,
      );
    }

    const deletedUser = await prisma.user.delete({
      where: {
        id,
        tenantId,
      },
    });

    revalidateTag('users');

    await createNotificationForAction(
      'user_deleted',
      deletedUser.name,
      prisma,
      tenantId,
      deletedUser.id,
      undefined,
      undefined,
      {
        name: user.name,
        email: user.email,
        roleName: user.roleName,
        professionalCard: user.professionalCard,
      },
    );

    await createAuditLog({
      action: 'deleted',
      entityType: 'user',
      entityId: deletedUser.id,
      entityName: deletedUser.name,
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId,
    });

    const validated = userSummarySchema.parse(deletedUser);
    return {
      success: true,
      data: validated,
    };
  } catch (error) {
    logger.error('Error deleting user', error, { action: 'delete-user' });
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al eliminar usuario',
    };
  }
}

/**
 * A-6 (revocación de sesiones) — un administrador fuerza el cierre de TODAS
 * las sesiones vigentes de un usuario, sin esperar a que su JWT expire por
 * su cuenta (hasta 24h el access token, hasta 7 días el refresh token).
 *
 * Incrementa `tokenVersion`: `authenticateUser` y `refreshAccessToken`
 * (features/auth/actions.ts) rechazan cualquier token emitido con la versión
 * anterior la próxima vez que ese usuario intente usarlo o refrescarlo.
 *
 * Mismo permiso que `updateUser` (`P.EDITAR_USUARIOS`) — esto es una
 * modificación de la cuenta del usuario, no una eliminación.
 */
export async function revokeUserSessions(userId: string): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.EDITAR_USUARIOS)) {
      throw new Error('No tiene permisos para: Editar usuarios');
    }

    // El `where` compuesto (id + tenantId) es lo que impide revocar las
    // sesiones de un usuario de OTRO tenant — mismo patrón que `deleteUser`.
    const target = await prisma.user.update({
      where: { id: userId, tenantId },
      data: { tokenVersion: { increment: 1 } },
    });

    await createAuditLog({
      action: 'updated',
      entityType: 'user',
      entityId: target.id,
      entityName: target.name,
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId,
      metadata: { changedFields: 'tokenVersion (revocación de sesiones)' },
    });

    return { success: true };
  } catch (error) {
    logger.error('Error revoking user sessions', error, {
      action: 'revoke-user-sessions',
    });
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'Error al revocar las sesiones del usuario',
    };
  }
}

export async function getProfile(): Promise<{
  success: boolean;
  data?: {
    name: string;
    email: string;
    phone: string;
    address: string;
    professionalCard: string;
    roleName: string;
    createdDate: Date;
    lastLogin: Date | null;
  };
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    const profile = await prisma.user.findUnique({
      where: { id: user.id, tenantId },
      select: {
        name: true,
        email: true,
        phone: true,
        address: true,
        professionalCard: true,
        createdDate: true,
        lastLogin: true,
        role: { select: { name: true } },
      },
    });

    if (!profile) {
      return { success: false, error: 'Perfil no encontrado' };
    }

    return {
      success: true,
      data: {
        ...profile,
        roleName: profile.role.name,
      },
    };
  } catch (error) {
    logger.error('Error getting profile', error, { action: 'get-profile' });
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Error al obtener perfil',
    };
  }
}

export async function updateProfile(input: unknown): Promise<{
  success: boolean;
  data?: UserSummaryData;
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    // Users can only update their own profile - no special permission needed
    const profileSchema = z.object({
      name: z.string().min(1, 'El nombre es requerido'),
      phone: z.string().min(1, 'El teléfono es requerido'),
      address: z.string().min(1, 'La dirección es requerida'),
      professionalCard: z
        .string()
        .min(1, 'La tarjeta profesional es requerida'),
    });

    const validatedInput = profileSchema.parse(input);

    const updatedUser = await prisma.user.update({
      where: {
        id: user.id,
        tenantId,
      },
      data: validatedInput,
    });

    revalidateTag('users');

    const validated = userSummarySchema.parse(updatedUser);
    return {
      success: true,
      data: validated,
    };
  } catch (error) {
    logger.error('Error updating profile', error, { action: 'update-profile' });
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al actualizar perfil',
    };
  }
}
