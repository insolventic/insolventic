'use server';

import { revalidatePath } from 'next/cache';
import prisma from '@/lib/prisma';
// Las lecturas de `cases` anidadas en Debtor no pasan por la extensión de la
// papelera (solo ve operaciones de primer nivel sobre Case): filtran a mano.
import { CASO_ACTIVO, incluyendoPapelera } from '@/lib/papelera';
import { authenticateUser } from '@/features/auth/actions';
import { P } from '@/lib/permissions';
import { createNotificationForAction } from '@/features/notification/actions';
import { createAuditLog } from '@/features/audit-log/registro';
import { logger } from '@/lib/logger';
import {
  mismoValor,
  resumirCambios,
  selectDeCamposEnviados,
} from '@/features/case/audit-diff';
import { erroresDeValidacion } from '@/lib/errores-de-validacion';

import {
  createDebtorSchema,
  updateDebtorSchema,
  debtorSchema,
  debtorSummarySchema,
  getAllDebtorsSchema,
  getDebtorByIdSchema,
  deleteDebtorSchema,
  type Debtor,
  type DebtorSummaryData,
} from './schemas';
import { registrarErrorDeAction } from '@/lib/error-de-action';

export async function getAllDebtors(): Promise<{
  success: boolean;
  data?: Debtor[];
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    // Check permission
    if (!user.permissions.includes(P.VER_DEUDORES)) {
      throw new Error('No tiene permisos para: Ver deudores');
    }

    // Build where clause for cases based on user permissions
    let caseWhereClause: {
      operatorId?: string;
      debtorId?: string;
      tenantId: string;
    } = {
      tenantId,
    };

    // Check user permissions to determine case visibility scope
    const canViewAllCases = user.permissions.includes(P.VER_TODOS_CASOS);
    const canViewOwnCases = user.permissions.includes(P.VER_CASOS_PROPIOS);
    const canViewAsClient = user.permissions.includes(P.VER_CASOS_CLIENTE);

    let debtors: Awaited<ReturnType<typeof prisma.debtor.findMany>>;

    if (canViewAllCases) {
      // Administrador, Operadora de Insolvencia, Secretaria: see all debtors
      debtors = await prisma.debtor.findMany({
        where: {
          tenantId,
        },
        include: {
          cases: { where: CASO_ACTIVO },
          debts: {
            include: {
              creditor: {
                select: {
                  name: true,
                },
              },
            },
          },
          assets: true,
          _count: {
            select: {
              cases: { where: CASO_ACTIVO },
              debts: true,
              assets: true,
            },
          },
        },
        orderBy: {
          name: 'asc',
        },
      });
    } else if (canViewOwnCases) {
      // Abogado, Asistente Legal: only debtors from cases they are working on
      caseWhereClause = {
        ...caseWhereClause,
        operatorId: user.id,
      };

      // Get cases the user has access to
      const accessibleCases = await prisma.case.findMany({
        where: caseWhereClause,
        select: {
          debtorId: true,
        },
      });

      const debtorIds = [...new Set(accessibleCases.map((c) => c.debtorId))];

      debtors = await prisma.debtor.findMany({
        where: {
          id: { in: debtorIds },
          tenantId,
        },
        include: {
          cases: {
            where: { ...caseWhereClause, ...CASO_ACTIVO },
          },
          debts: {
            include: {
              creditor: {
                select: {
                  name: true,
                },
              },
            },
          },
          assets: true,
          _count: {
            select: {
              cases: { where: CASO_ACTIVO },
              debts: true,
              assets: true,
            },
          },
        },
        orderBy: {
          name: 'asc',
        },
      });
    } else if (canViewAsClient) {
      // Usuario: only their own debtor record
      const userDebtor = await prisma.debtor.findFirst({
        where: {
          email: user.email,
          tenantId,
        },
        include: {
          cases: { where: CASO_ACTIVO },
          debts: {
            include: {
              creditor: {
                select: {
                  name: true,
                },
              },
            },
          },
          assets: true,
          _count: {
            select: {
              cases: { where: CASO_ACTIVO },
              debts: true,
              assets: true,
            },
          },
        },
      });

      debtors = userDebtor ? [userDebtor] : [];
    } else {
      // No permissions to view debtors
      debtors = [];
    }

    const validated = getAllDebtorsSchema.parse(debtors);
    return { success: true, data: validated };
  } catch (error) {
    registrarErrorDeAction('Error in getAllDebtors', error, {
      action: 'get-all-debtors',
    });
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al obtener deudores',
    };
  }
}

export async function getDebtorById(id: string): Promise<{
  success: boolean;
  data?: Debtor;
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    // Check permission
    if (!user.permissions.includes(P.VER_DEUDORES)) {
      throw new Error('No tiene permisos para: Ver deudores');
    }

    // Validate input
    const validatedId = getDebtorByIdSchema.parse(id);

    const debtor = await prisma.debtor.findUnique({
      where: {
        id: validatedId,
        tenantId,
      },
      include: {
        cases: { where: CASO_ACTIVO },
        debts: {
          include: {
            creditor: {
              select: {
                name: true,
              },
            },
          },
        },
        assets: true,
        _count: {
          select: {
            cases: { where: CASO_ACTIVO },
            debts: true,
            assets: true,
          },
        },
      },
    });

    if (!debtor) {
      throw new Error('Deudor no encontrado');
    }

    // Check user permissions to determine if they can view this debtor
    const canViewAllCases = user.permissions.includes(P.VER_TODOS_CASOS);
    const canViewOwnCases = user.permissions.includes(P.VER_CASOS_PROPIOS);
    const canViewAsClient = user.permissions.includes(P.VER_CASOS_CLIENTE);

    if (canViewAllCases) {
      // Can see all debtors
      const validated = debtorSchema.parse(debtor);
      return { success: true, data: validated };
    } else if (canViewOwnCases) {
      // Can only see debtors from cases they are working on
      // Solo importa si existe algún caso que lo vincule: basta con el id.
      const hasAccessToDebtor = await prisma.case.findFirst({
        where: {
          debtorId: debtor.id,
          operatorId: user.id,
          tenantId,
        },
        select: { id: true },
      });

      if (hasAccessToDebtor) {
        const validated = debtorSchema.parse(debtor);
        return { success: true, data: validated };
      }
    } else if (canViewAsClient) {
      // Can only see their own debtor record
      if (debtor.email === user.email) {
        const validated = debtorSchema.parse(debtor);
        return { success: true, data: validated };
      }
    }

    // User doesn't have permission to view this debtor
    throw new Error('No tienes permisos para ver este deudor');
  } catch (error) {
    registrarErrorDeAction('Error in getDebtorById', error, {
      action: 'get-debtor-by-id',
    });
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Error al obtener deudor',
    };
  }
}

export async function createDebtor(input: unknown): Promise<{
  success: boolean;
  data?: DebtorSummaryData;
  error?: string;
  /** Error de validación por campo (`address`, `email`…), para el formulario. */
  fieldErrors?: Record<string, string>;
}> {
  try {
    const { tenantId } = await authenticateUser();

    // Check permission - using authenticateUser's user object
    const { user } = await authenticateUser();
    if (!user.permissions.includes(P.CREAR_DEUDORES)) {
      throw new Error('No tiene permisos para: Crear deudores');
    }

    // Validar la entrada sin lanzar: un error de validación vuelve como texto
    // y por campo. Antes el `catch` devolvía `error.message` del ZodError, que
    // es el JSON de sus issues, y el diálogo lo mostraba tal cual.
    const entrada = createDebtorSchema.safeParse(input);
    if (!entrada.success) {
      return { success: false, ...erroresDeValidacion(entrada.error)! };
    }
    const validatedInput = entrada.data;

    const debtor = await prisma.debtor.create({
      data: {
        ...validatedInput,
        tenantId,
      },
    });

    revalidatePath('/debtors');

    await createNotificationForAction(
      'debtor_created',
      debtor.name,
      prisma,
      tenantId,
      debtor.id,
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
      entityType: 'debtor',
      entityId: debtor.id,
      entityName: debtor.name,
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId,
    });

    const validated = debtorSummarySchema.parse(debtor);
    return { success: true, data: validated };
  } catch (error) {
    registrarErrorDeAction('Error in createDebtor', error, {
      action: 'create-debtor',
    });

    const duplicado = mensajeDeDeudorDuplicado(error);
    if (duplicado) return { success: false, error: duplicado };

    // Un ZodError que llegue aquí no es de la entrada (esa se valida arriba):
    // su texto, legible, pero sin campos del formulario.
    const legible = erroresDeValidacion(error);
    return {
      success: false,
      error: legible
        ? legible.error
        : error instanceof Error
          ? error.message
          : 'Error al crear deudor',
    };
  }
}

/**
 * El mensaje para el usuario cuando el alta o la edición choca con la unique
 * de cédula o de correo (`P2002`). `null` si el error es otro.
 */
function mensajeDeDeudorDuplicado(error: unknown): string | null {
  if (
    !error ||
    typeof error !== 'object' ||
    !('code' in error) ||
    error.code !== 'P2002'
  ) {
    return null;
  }
  const meta = 'meta' in error ? (error.meta as { target?: string[] }) : null;
  const fields = meta?.target ?? [];
  if (fields.includes('idNumber')) {
    return 'Ya existe un deudor con ese número de cédula.';
  }
  if (fields.includes('email')) {
    return 'Ya existe un deudor con ese correo electrónico.';
  }
  return 'Ya existe un deudor con esos datos.';
}

/**
 * Columnas de `Debtor` que `updateDebtor` puede escribir: las claves de su
 * schema de entrada, que son las que llegan a `data`. Filtra el `select` del
 * diff para que una clave ajena al modelo no rompa la consulta.
 */
const COLUMNAS_EDITABLES_DEBTOR: ReadonlySet<string> = new Set(
  Object.keys(updateDebtorSchema.shape).filter((k) => k !== 'id'),
);

export async function updateDebtor(input: unknown): Promise<{
  success: boolean;
  data?: DebtorSummaryData;
  error?: string;
  /** Error de validación por campo, para el formulario. */
  fieldErrors?: Record<string, string>;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    // Check permission
    if (!user.permissions.includes(P.EDITAR_DEUDORES)) {
      return {
        success: false,
        error: 'No tiene permisos para: Editar deudores',
      };
    }

    // Validate input
    // Igual que createDebtor: la entrada se valida sin lanzar.
    const entrada = updateDebtorSchema.safeParse(input);
    if (!entrada.success) {
      return { success: false, ...erroresDeValidacion(entrada.error)! };
    }
    const validatedInput = entrada.data;
    const { id, ...rest } = validatedInput;

    // Lo que había antes, solo de las columnas que el payload trae (el
    // formulario reenvía todas, cambiadas o no). `email` va siempre: es el
    // dato del que depende el alcance "cliente" de `case-access`, y un cambio
    // suyo tiene que quedar con las dos direcciones.
    const antes = await prisma.debtor.findFirst({
      where: { id, tenantId },
      select: {
        ...selectDeCamposEnviados(rest, COLUMNAS_EDITABLES_DEBTOR),
        id: true,
        email: true,
      },
    });
    if (!antes) {
      return { success: false, error: 'Deudor no encontrado' };
    }

    const updatedDebtor = await prisma.debtor.update({
      where: {
        id,
        tenantId,
      },
      data: rest,
    });

    revalidatePath('/debtors');

    await createNotificationForAction(
      'debtor_updated',
      updatedDebtor.name,
      prisma,
      tenantId,
      updatedDebtor.id,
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
      action: 'updated',
      entityType: 'debtor',
      entityId: updatedDebtor.id,
      entityName: updatedDebtor.name,
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId,
      // Mismo formato que la auditoría de casos (`resumirCambios`: nombres de
      // los campos cambiados y conteos) y que la de usuarios (las dos
      // direcciones cuando cambia el correo). Del resto de campos se guarda
      // el nombre y no el valor: son datos personales del deudor (cédula,
      // ingresos, dirección), y el audit log no debe duplicarlos — el mismo
      // criterio de `CAMPOS_CON_VALOR_AUDITABLE` en `case/audit-diff.ts`.
      metadata: {
        ...resumirCambios(antes, rest),
        ...(rest.email !== undefined &&
          !mismoValor(antes.email, rest.email) && {
            previousEmail: antes.email,
            newEmail: updatedDebtor.email,
          }),
      },
    });

    const validated = debtorSummarySchema.parse(updatedDebtor);
    return { success: true, data: validated };
  } catch (error) {
    const duplicado = mensajeDeDeudorDuplicado(error);
    if (duplicado) return { success: false, error: duplicado };
    const legible = erroresDeValidacion(error);
    if (legible) return { success: false, error: legible.error };

    // El mensaje de un error de Prisma imprime los datos de la operación
    // (cédula, correo, ingresos del deudor): va completo al log y a Sentry,
    // y el usuario ve uno propio.
    logger.error('Error al actualizar el deudor', error, {
      action: 'updateDebtor',
    });
    return {
      success: false,
      error: 'No se pudo actualizar el deudor. Intenta de nuevo.',
    };
  }
}

export async function deleteDebtor(id: string): Promise<{
  success: boolean;
  data?: DebtorSummaryData;
  error?: string;
}> {
  try {
    const { user, tenantId } = await authenticateUser();

    // Check permission
    if (!user.permissions.includes(P.ELIMINAR_DEUDORES)) {
      throw new Error('No tiene permisos para: Eliminar deudores');
    }

    // Validate input
    const validatedId = deleteDebtorSchema.parse(id);

    // Un deudor con expedientes no se elimina, ni siquiera si están todos en
    // la papelera (decisión del 2026-11-08). Antes esta action borraba en
    // cascada todos sus casos, sin la confirmación escrita ni la auditoría
    // de `deleteCase`: era una segunda puerta para destruir expedientes.
    // Ahora hay que pasar por la vía auditada (papelera y, si corresponde,
    // eliminación definitiva) caso por caso. `incluyendoPapelera`: un caso en
    // la papelera también cuenta, porque su deudor tiene que seguir existiendo
    // para poder restaurarlo.
    const expedientes = await prisma.case.count({
      where: { debtorId: validatedId, tenantId, ...incluyendoPapelera },
    });
    if (expedientes > 0) {
      return {
        success: false,
        error: `Este deudor tiene ${expedientes} expediente${expedientes === 1 ? '' : 's'} (incluidos los de la papelera). Elimine primero sus casos.`,
      };
    }

    const deletedDebtor = await prisma.$transaction(async (tx) => {
      // Deudas y bienes cargados directo al deudor (sin caso)
      await tx.debt.deleteMany({ where: { debtorId: validatedId, tenantId } });
      await tx.asset.deleteMany({ where: { debtorId: validatedId, tenantId } });

      return tx.debtor.delete({
        where: {
          id: validatedId,
          tenantId,
        },
      });
    });

    revalidatePath('/debtors');

    await createNotificationForAction(
      'debtor_deleted',
      deletedDebtor.name,
      prisma,
      tenantId,
      deletedDebtor.id,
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
      entityType: 'debtor',
      entityId: deletedDebtor.id,
      entityName: deletedDebtor.name,
      actor: {
        userId: user.id,
        userName: user.name,
        userCedula: user.professionalCard,
      },
      tenantId,
    });

    const validated = debtorSummarySchema.parse(deletedDebtor);
    return { success: true, data: validated };
  } catch (error) {
    registrarErrorDeAction('Error in deleteDebtor', error, {
      action: 'delete-debtor',
    });
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al eliminar deudor',
    };
  }
}
