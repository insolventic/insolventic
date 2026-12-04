/**
 * Reporte «Estado de Casos» y su exportación a Excel (criterio F8).
 *
 * Hasta acá los reportes solo tenían tests de alcance por rol
 * (`report-role-scoping.test.ts`), que miran el `where`, no los números. Este
 * archivo fija lo que la pantalla y el Excel muestran a partir de lo que
 * devuelve la base:
 *
 * - totales, por fase y por servicio, con el monto solo en insolvencia;
 * - el filtro de fechas en días de Colombia, no de la zona del servidor;
 * - el Excel: hojas, resumen, filas y fechas.
 *
 * Que la base agrupe y excluya la papelera y los otros centros lo prueba
 * `tests/db/reportes.db.test.ts` contra Postgres.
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
import { Prisma } from '@prisma/client';

import {
  exportCasesToExcel,
  getCaseStatusReport,
} from '@/features/report/actions';
import { rangoDeDiasColombia } from '@/lib/date-colombia';
import { P } from '@/lib/permissions';
import { _resetRateLimitStore } from '@/lib/rate-limit';

const CENTRO = 'centro-1';
const D = (n: number) => new Prisma.Decimal(n);

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
  _resetRateLimitStore();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockAuthenticateUser.mockResolvedValue({
    user: {
      id: 'admin',
      name: 'Admin',
      email: 'admin@centro.test',
      professionalCard: '',
      permissions: [P.VER_REPORTES, P.VER_TODOS_CASOS],
    },
    tenantId: CENTRO,
  });
});

afterEach(() => jest.restoreAllMocks());

describe('rangoDeDiasColombia', () => {
  it('un día de Colombia va de las 05:00 UTC a las 04:59:59.999 UTC del día siguiente', () => {
    expect(rangoDeDiasColombia('2026-12-01', '2026-12-03')).toEqual({
      gte: new Date('2026-12-01T05:00:00.000Z'),
      lte: new Date('2026-12-04T04:59:59.999Z'),
    });
  });

  it('acepta un solo extremo, y nada si no hay ninguno', () => {
    expect(rangoDeDiasColombia('2026-12-01')).toEqual({
      gte: new Date('2026-12-01T05:00:00.000Z'),
    });
    expect(rangoDeDiasColombia(undefined, '2026-12-03')).toEqual({
      lte: new Date('2026-12-04T04:59:59.999Z'),
    });
    expect(rangoDeDiasColombia()).toBeUndefined();
    expect(rangoDeDiasColombia('', '')).toBeUndefined();
  });

  it('rechaza lo que no es AAAA-MM-DD en vez de filtrar con una fecha inválida', () => {
    expect(() => rangoDeDiasColombia('03/12/2026')).toThrow(/AAAA-MM-DD/);
    expect(() => rangoDeDiasColombia('2026-13-45')).toThrow(/AAAA-MM-DD/);
  });

  it('rechaza un día que no existe en vez de correrlo al mes siguiente', () => {
    expect(() => rangoDeDiasColombia('2026-02-30')).toThrow(/AAAA-MM-DD/);
    expect(() => rangoDeDiasColombia(undefined, '2026-04-31')).toThrow(
      /AAAA-MM-DD/,
    );
    expect(() => rangoDeDiasColombia('2026-02-29')).toThrow(/AAAA-MM-DD/);
    // 2028 es bisiesto.
    expect(rangoDeDiasColombia('2028-02-29')?.gte?.toISOString()).toBe(
      '2028-02-29T05:00:00.000Z',
    );
  });
});

describe('getCaseStatusReport — números', () => {
  beforeEach(() => {
    mockPrisma.case.groupBy.mockImplementation(
      async ({ by }: { by: string[] }) =>
        by[0] === 'phase'
          ? [
              {
                phase: 'En negociación',
                _count: { id: 3 },
                _sum: { totalDebt: D(30_000_000) },
              },
              { phase: null, _count: { id: 1 }, _sum: { totalDebt: null } },
            ]
          : [
              {
                type: 'INSOLVENCY',
                _count: { id: 2 },
                _sum: { totalDebt: D(25_500_000) },
              },
              {
                type: 'CONCILIATION',
                _count: { id: 1 },
                _sum: { totalDebt: D(4_500_000) },
              },
              {
                type: 'SUPPORT_AGREEMENT',
                _count: { id: 1 },
                _sum: { totalDebt: null },
              },
            ],
    );
    mockPrisma.case.aggregate.mockResolvedValue({
      _sum: { totalDebt: D(25_500_000) },
    });
    mockPrisma.case.count.mockResolvedValue(4);
  });

  it('el total y el monto vienen de insolvencia; los otros servicios no muestran monto', async () => {
    const r = await getCaseStatusReport();

    expect(r.success).toBe(true);
    expect(r.data).toMatchObject({ totalCases: 4, totalAmount: 25_500_000 });
    expect(mockPrisma.case.aggregate.mock.calls[0][0].where).toMatchObject({
      type: 'INSOLVENCY',
    });
    expect(r.data!.byType).toEqual([
      expect.objectContaining({
        type: 'Insolvencia',
        count: 2,
        amount: 25_500_000,
        showMonetary: true,
        monetaryLabel: 'Monto en proceso',
      }),
      expect.objectContaining({
        type: 'Conciliación',
        count: 1,
        amount: 0,
        showMonetary: false,
        entityLabel: 'Partes involucradas',
      }),
      expect.objectContaining({
        type: 'Acuerdo de Apoyo',
        count: 1,
        amount: 0,
        showMonetary: false,
      }),
    ]);
  });

  it('los casos sin fase se suman a los «Inicial», en una sola fila', async () => {
    mockPrisma.case.groupBy.mockImplementation(
      async ({ by }: { by: string[] }) =>
        by[0] === 'phase'
          ? [
              {
                phase: 'Inicial',
                _count: { id: 2 },
                _sum: { totalDebt: D(6_000_000) },
              },
              {
                phase: 'Admitido',
                _count: { id: 1 },
                _sum: { totalDebt: D(1) },
              },
              {
                phase: null,
                _count: { id: 1 },
                _sum: { totalDebt: D(1_000_000) },
              },
            ]
          : [],
    );

    const r = await getCaseStatusReport();

    expect(r.data!.byPhase).toEqual([
      { phase: 'Inicial', count: 3, amount: 7_000_000 },
      { phase: 'Admitido', count: 1, amount: 1 },
    ]);
  });

  it('un caso sin fase cuenta como «Inicial», y sin deuda suma 0', async () => {
    const r = await getCaseStatusReport();

    expect(r.data!.byPhase).toEqual([
      { phase: 'En negociación', count: 3, amount: 30_000_000 },
      { phase: 'Inicial', count: 1, amount: 0 },
    ]);
  });

  it('sin casos, todo en cero', async () => {
    mockPrisma.case.groupBy.mockResolvedValue([]);
    mockPrisma.case.aggregate.mockResolvedValue({ _sum: { totalDebt: null } });
    mockPrisma.case.count.mockResolvedValue(0);

    const r = await getCaseStatusReport();

    expect(r.data).toEqual({
      totalCases: 0,
      totalAmount: 0,
      byPhase: [],
      byType: [],
    });
  });

  it('las cuatro consultas filtran por los mismos días de Colombia', async () => {
    await getCaseStatusReport({ dateFrom: '2026-12-01', dateTo: '2026-12-03' });

    const rango = {
      gte: new Date('2026-12-01T05:00:00.000Z'),
      lte: new Date('2026-12-04T04:59:59.999Z'),
    };
    const wheres = [
      ...mockPrisma.case.groupBy.mock.calls,
      ...mockPrisma.case.aggregate.mock.calls,
      ...mockPrisma.case.count.mock.calls,
    ].map(([args]) => args.where);
    expect(wheres).toHaveLength(4);
    for (const where of wheres) {
      expect(where.createdDate).toEqual(rango);
      expect(where.tenantId).toBe(CENTRO);
    }
  });

  it('una fecha mal formada devuelve un error, sin consultar', async () => {
    const r = await getCaseStatusReport({ dateFrom: 'ayer' });

    expect(r.success).toBe(false);
    expect(r.error).toMatch(/AAAA-MM-DD/);
    expect(mockPrisma.case.count).not.toHaveBeenCalled();
  });

  it('sin el permiso no consulta nada', async () => {
    mockAuthenticateUser.mockResolvedValue({
      user: { id: 'u', permissions: [P.VER_TODOS_CASOS] },
      tenantId: CENTRO,
    });

    const r = await getCaseStatusReport();

    expect(r).toEqual({
      success: false,
      error: 'No tienes permisos para ver reportes',
    });
    expect(mockPrisma.case.groupBy).not.toHaveBeenCalled();
  });
});

describe('exportCasesToExcel', () => {
  const CASOS = [
    {
      caseNumber: 'INS-2026-001',
      debtorName: 'Ana Martínez',
      type: 'INSOLVENCY',
      phase: 'Admitido',
      totalDebt: D(20_000_000),
      creditors: 3,
      // 20:30 en Colombia del 3 de diciembre: en UTC ya es el 4.
      createdDate: new Date('2026-12-04T01:30:00.000Z'),
      hearingDate: new Date('2026-12-15T12:00:00.000Z'),
      hearingTime: '09:30',
      firstHearingDate: null,
      firstHearingTime: null,
      city: 'Bogotá',
    },
    {
      caseNumber: 'INS-2026-002',
      debtorName: 'Luis Pérez',
      type: 'INSOLVENCY',
      phase: null,
      totalDebt: D(5_500_000),
      creditors: 1,
      createdDate: new Date('2026-12-02T15:00:00.000Z'),
      hearingDate: null,
      hearingTime: null,
      firstHearingDate: null,
      firstHearingTime: null,
      city: null,
    },
    {
      caseNumber: 'CON-2026-001',
      debtorName: 'Marta Gil',
      type: 'CONCILIATION',
      phase: 'Inicial',
      totalDebt: D(4_500_000),
      creditors: 2,
      createdDate: new Date('2026-12-01T15:00:00.000Z'),
      hearingDate: null,
      hearingTime: null,
      firstHearingDate: null,
      firstHearingTime: null,
      city: 'Medellín',
    },
  ];

  async function libro(base64: string) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(base64, 'base64'));
    return wb;
  }

  const filas = (hoja: ExcelJS.Worksheet) => {
    const salida: unknown[][] = [];
    hoja.eachRow((row, n) => {
      if (n > 1) salida.push((row.values as unknown[]).slice(1));
    });
    return salida;
  };

  beforeEach(() => {
    mockPrisma.case.findMany.mockResolvedValue(CASOS);
  });

  it('arma el resumen y una hoja por servicio, en ese orden', async () => {
    const r = await exportCasesToExcel();
    expect(r.success).toBe(true);
    const wb = await libro(r.data!);

    expect(wb.worksheets.map((h) => h.name)).toEqual([
      'Resumen',
      'Insolvencia',
      'Conciliación',
      'Acuerdos de Apoyo',
    ]);
    expect(filas(wb.getWorksheet('Resumen')!)).toEqual([
      ['Insolvencia', 2, 25_500_000],
      ['Conciliación', 1, 4_500_000],
      ['Acuerdos de Apoyo', 0, 0],
      ['TOTAL', 3, 30_000_000],
    ]);
  });

  it('cada fila lleva sus datos, el monto como número y la fecha de creación en hora de Colombia', async () => {
    const wb = await libro((await exportCasesToExcel()).data!);
    const insolvencia = wb.getWorksheet('Insolvencia')!;

    expect((insolvencia.getRow(1).values as unknown[]).slice(1)).toEqual([
      'Caso',
      'Deudor / Solicitante',
      'Servicio',
      'Fase',
      'Monto',
      'Partes',
      'Ciudad',
      'Fecha Creación',
      'Audiencia',
    ]);
    const [primera, segunda] = filas(insolvencia);
    expect(primera.slice(0, 8)).toEqual([
      'INS-2026-001',
      'Ana Martínez',
      'Insolvencia',
      'Admitido',
      20_000_000,
      3,
      'Bogotá',
      '3/12/2026',
    ]);
    expect(primera[8]).toMatch(/15/);
    expect(primera[8]).toMatch(/9:30|09:30/);
    // Sin fase sale «Inicial»; sin ciudad ni audiencia, vacío.
    expect(segunda.slice(0, 8)).toEqual([
      'INS-2026-002',
      'Luis Pérez',
      'Insolvencia',
      'Inicial',
      5_500_000,
      1,
      '',
      '2/12/2026',
    ]);
    // Columna 5, «Monto»: las claves de columna no viajan en el archivo.
    expect(insolvencia.getRow(2).getCell(5).numFmt).toBe('"$"#,##0');
    expect(filas(wb.getWorksheet('Acuerdos de Apoyo')!)).toEqual([]);
  });

  it('usa los mismos días de Colombia que el reporte en pantalla', async () => {
    await exportCasesToExcel({ dateFrom: '2026-12-01', dateTo: '2026-12-03' });

    expect(mockPrisma.case.findMany.mock.calls[0][0].where).toMatchObject({
      tenantId: CENTRO,
      createdDate: {
        gte: new Date('2026-12-01T05:00:00.000Z'),
        lte: new Date('2026-12-04T04:59:59.999Z'),
      },
    });
  });

  it('frena las exportaciones seguidas de un mismo usuario', async () => {
    for (let i = 0; i < 8; i++) {
      expect((await exportCasesToExcel()).success).toBe(true);
    }
    const r = await exportCasesToExcel();
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Demasiadas solicitudes de exportación/);
  });
});
