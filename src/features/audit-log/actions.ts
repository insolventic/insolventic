'use server';

import { z } from 'zod';
import prisma from '@/lib/prisma';
import { authenticateUser } from '@/features/auth/actions';
import { P } from '@/lib/permissions';
import { COLOMBIA_TZ, rangoDeDiasColombia } from '@/lib/date-colombia';
import { registrarErrorDeAction } from '@/lib/error-de-action';

// ---------------------------------------------------------------------------
// Query: getAuditLogs (paginated, filterable)
// ---------------------------------------------------------------------------

const getAuditLogsInputSchema = z.object({
  page: z.number().min(1).default(1),
  pageSize: z.number().min(1).max(100).default(20),
  entityType: z.string().optional(),
  entityId: z.string().optional(),
  action: z.string().optional(),
  userId: z.string().optional(),
  search: z.string().optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
});

export type GetAuditLogsInput = z.infer<typeof getAuditLogsInputSchema>;

/**
 * Los filtros de la pantalla, sin la paginación. La exportación validaba con
 * `getAuditLogsInputSchema` y `pageSize: 10000`, que pasa el tope de 100 de la
 * pantalla: la validación fallaba siempre y el Excel nunca se generó.
 */
const exportAuditLogInputSchema = getAuditLogsInputSchema.omit({
  page: true,
  pageSize: true,
});

/** Tope de filas del Excel de la auditoría. */
const MAX_FILAS_EXPORTACION = 10000;

export async function getAuditLogs(
  input: GetAuditLogsInput = { page: 1, pageSize: 20 },
) {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.VER_AUDITORIA)) {
      return {
        success: false,
        error: 'No tienes permisos para ver la auditoría',
      };
    }

    const validated = getAuditLogsInputSchema.parse(input);
    const {
      page,
      pageSize,
      entityType,
      entityId,
      action,
      userId,
      search,
      dateFrom,
      dateTo,
    } = validated;

    const where: Record<string, unknown> = { tenantId };

    if (entityType) where.entityType = entityType;
    if (entityId) where.entityId = entityId;
    if (action) where.action = action;
    if (userId) where.userId = userId;

    // Días de Colombia, no de la zona del servidor (ver rangoDeDiasColombia).
    const createdAt = rangoDeDiasColombia(dateFrom, dateTo);
    if (createdAt) where.createdAt = createdAt;

    if (search) {
      where.OR = [
        { entityName: { contains: search, mode: 'insensitive' } },
        { userName: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: pageSize,
        skip: (page - 1) * pageSize,
      }),
      prisma.auditLog.count({ where }),
    ]);

    return {
      success: true,
      data: {
        logs: logs.map((log) => ({
          id: log.id,
          action: log.action,
          entityType: log.entityType,
          entityId: log.entityId,
          entityName: log.entityName,
          userId: log.userId,
          userName: log.userName,
          userCedula: log.userCedula,
          description: log.description,
          metadata: log.metadata as Record<string, string> | null,
          createdAt: log.createdAt.toISOString(),
        })),
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
      },
    };
  } catch (error) {
    registrarErrorDeAction('Error getting audit logs', error, {
      action: 'get-audit-logs',
    });
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'Error al obtener registros de auditoría',
    };
  }
}

// ---------------------------------------------------------------------------
// Query: getAuditLogUsers (for filter dropdown)
// ---------------------------------------------------------------------------

export async function getAuditLogUsers() {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.VER_AUDITORIA)) {
      return {
        success: false,
        error: 'No tienes permisos para ver la auditoría',
      };
    }

    const users = await prisma.user.findMany({
      where: { tenantId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });

    return { success: true, data: users };
  } catch (error) {
    registrarErrorDeAction('Error getting audit log users', error, {
      action: 'get-audit-log-users',
    });
    return { success: false, error: 'Error al obtener usuarios' };
  }
}

// ---------------------------------------------------------------------------
// Export: exportAuditLogToExcel
// ---------------------------------------------------------------------------

export async function exportAuditLogToExcel(
  input: z.input<typeof exportAuditLogInputSchema> = {},
): Promise<{ success: boolean; data?: string; error?: string }> {
  try {
    const { user, tenantId } = await authenticateUser();

    if (!user.permissions.includes(P.VER_AUDITORIA)) {
      return { success: false, error: 'No tienes permisos para exportar' };
    }

    const validated = exportAuditLogInputSchema.parse(input);

    const where: Record<string, unknown> = { tenantId };
    if (validated.entityType) where.entityType = validated.entityType;
    if (validated.action) where.action = validated.action;
    if (validated.userId) where.userId = validated.userId;

    // Los mismos días de Colombia que la pantalla.
    const createdAt = rangoDeDiasColombia(validated.dateFrom, validated.dateTo);
    if (createdAt) where.createdAt = createdAt;

    if (validated.search) {
      where.OR = [
        { entityName: { contains: validated.search, mode: 'insensitive' } },
        { userName: { contains: validated.search, mode: 'insensitive' } },
        { description: { contains: validated.search, mode: 'insensitive' } },
      ];
    }

    const logs = await prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: MAX_FILAS_EXPORTACION,
    });

    const ExcelJS = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Auditoría');

    sheet.columns = [
      { header: 'Fecha', key: 'createdAt', width: 20 },
      { header: 'Acción', key: 'action', width: 12 },
      { header: 'Entidad', key: 'entityType', width: 12 },
      { header: 'Nombre Entidad', key: 'entityName', width: 25 },
      { header: 'Descripción', key: 'description', width: 50 },
      { header: 'Usuario', key: 'userName', width: 25 },
      { header: 'Cédula', key: 'userCedula', width: 15 },
    ];

    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1F2937' },
    };

    for (const log of logs) {
      sheet.addRow({
        // En Vercel el servidor está en UTC: sin la zona, la hora salía 5
        // horas adelantada.
        createdAt: log.createdAt.toLocaleString('es-CO', {
          timeZone: COLOMBIA_TZ,
        }),
        action: log.action,
        entityType: log.entityType,
        entityName: log.entityName,
        description: log.description,
        userName: log.userName,
        userCedula: log.userCedula,
      });
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const base64 = Buffer.from(buffer).toString('base64');

    return { success: true, data: base64 };
  } catch (error) {
    registrarErrorDeAction('Error exporting audit log', error, {
      action: 'export-audit-log-to-excel',
    });
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Error al exportar auditoría',
    };
  }
}
