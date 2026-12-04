/**
 * El filtro de fechas de la auditoría corta en los días de Colombia.
 *
 * Hacía lo mismo que el reporte de Estado de Casos antes de #240:
 * `new Date(desde)` y `setHours(23, 59, 59, 999)` sobre `new Date(hasta)`, que
 * en Vercel (UTC) dejan fuera lo hecho después de las 19:00 del último día y
 * meten lo del día anterior al primero. Ahora usa `rangoDeDiasColombia`, igual
 * que los reportes. El Excel, además, imprimía la hora en UTC, y no se
 * generaba nunca: la validación de la paginación lo rechazaba siempre.
 */

process.env.JWT_SECRET = 'test-secret-key-for-unit-tests-only';

jest.mock('next/headers', () => require('../../__mocks__/next-headers'));
jest.mock('next/cache', () => require('../../__mocks__/next-cache'));
jest.mock('next/navigation', () => require('../../__mocks__/next-navigation'));

import mockPrisma, { resetAllMocks } from '../../__mocks__/prisma';
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: require('../../__mocks__/prisma').default,
}));

const mockAuthenticateUser = jest.fn();
jest.mock('@/features/auth/actions', () => ({
  authenticateUser: (...args: unknown[]) => mockAuthenticateUser(...args),
}));

import ExcelJS from 'exceljs';

import {
  exportAuditLogToExcel,
  getAuditLogs,
} from '@/features/audit-log/actions';
import { P } from '@/lib/permissions';

const CENTRO = 'centro-1';

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockAuthenticateUser.mockResolvedValue({
    user: { id: 'admin', name: 'Admin', permissions: [P.VER_AUDITORIA] },
    tenantId: CENTRO,
  });
  mockPrisma.auditLog.findMany.mockResolvedValue([]);
  mockPrisma.auditLog.count.mockResolvedValue(0);
});

afterEach(() => jest.restoreAllMocks());

const DIA_DE_COLOMBIA = {
  gte: new Date('2026-12-01T05:00:00.000Z'),
  lte: new Date('2026-12-04T04:59:59.999Z'),
};

describe('auditoría — exportación a Excel', () => {
  it('genera el archivo con los filtros de la pantalla (antes fallaba siempre)', async () => {
    // Lo mismo que manda la pantalla. Hasta este cambio la validación exigía
    // pageSize <= 100 y la exportación pedía 10000: nunca se generó un Excel.
    const r = await exportAuditLogToExcel({
      entityType: 'CASE',
      search: 'INS',
      dateFrom: '2026-12-01',
    });

    expect(r).toEqual({ success: true, data: expect.any(String) });
    const { where, take } = mockPrisma.auditLog.findMany.mock.calls[0][0];
    expect(where.tenantId).toBe(CENTRO);
    expect(where.entityType).toBe('CASE');
    expect(take).toBe(10000);
  });

  it('sin el permiso no consulta nada', async () => {
    mockAuthenticateUser.mockResolvedValue({
      user: { id: 'op', name: 'Op', permissions: [] },
      tenantId: CENTRO,
    });
    const r = await exportAuditLogToExcel({});
    expect(r.success).toBe(false);
    expect(mockPrisma.auditLog.findMany).not.toHaveBeenCalled();
  });
});

describe('auditoría — filtro de fechas', () => {
  it('la pantalla filtra por días de Colombia, no de la zona del servidor', async () => {
    const r = await getAuditLogs({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-03',
    });

    expect(r.success).toBe(true);
    const { where } = mockPrisma.auditLog.findMany.mock.calls[0][0];
    expect(where.tenantId).toBe(CENTRO);
    expect(where.createdAt).toEqual(DIA_DE_COLOMBIA);
    expect(mockPrisma.auditLog.count.mock.calls[0][0].where.createdAt).toEqual(
      DIA_DE_COLOMBIA,
    );
  });

  it('acepta un solo extremo, y sin fechas no filtra por fecha', async () => {
    await getAuditLogs({ dateTo: '2026-12-03' });
    expect(
      mockPrisma.auditLog.findMany.mock.calls[0][0].where.createdAt,
    ).toEqual({ lte: DIA_DE_COLOMBIA.lte });

    await getAuditLogs({});
    expect(
      mockPrisma.auditLog.findMany.mock.calls[1][0].where,
    ).not.toHaveProperty('createdAt');
  });

  it('una fecha mal formada o que no existe devuelve un error, sin consultar', async () => {
    for (const dateFrom of ['03/12/2026', '2026-02-30']) {
      const r = await getAuditLogs({ dateFrom });
      expect(r.success).toBe(false);
      expect(r.error).toMatch(/AAAA-MM-DD/);
    }
    expect(mockPrisma.auditLog.findMany).not.toHaveBeenCalled();
  });

  it('el Excel usa los mismos días que la pantalla', async () => {
    await exportAuditLogToExcel({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-03',
    });
    expect(
      mockPrisma.auditLog.findMany.mock.calls[0][0].where.createdAt,
    ).toEqual(DIA_DE_COLOMBIA);
  });

  it('el Excel imprime la hora de Colombia', async () => {
    mockPrisma.auditLog.findMany.mockResolvedValue([
      {
        // 02:30 UTC del 4 de diciembre = 21:30 del 3 de diciembre en Colombia.
        createdAt: new Date('2026-12-04T02:30:00.000Z'),
        action: 'UPDATE',
        entityType: 'CASE',
        entityName: 'INS-2026-001',
        description: 'Editó el caso',
        userName: 'Admin',
        userCedula: '',
      },
    ]);

    const r = await exportAuditLogToExcel({});
    expect(r.success).toBe(true);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(r.data!, 'base64'));
    const fecha = String(wb.worksheets[0].getRow(2).getCell(1).value);

    expect(fecha).toMatch(/^3\/12\/2026/);
    expect(fecha).toMatch(/9:30/);
  });
});
