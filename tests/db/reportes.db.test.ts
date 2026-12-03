/**
 * Reporte «Estado de Casos» y su Excel contra Postgres real (criterio F8).
 *
 * Con el mock de Prisma, los `groupBy` y `aggregate` devuelven lo que el test
 * les dice: no prueban que la base agrupe bien, ni que la extensión de la
 * papelera alcance a esas operaciones, ni que el rango de fechas corte donde
 * corta un día de Colombia. Eso se prueba acá:
 *
 * 1. Totales, por fase y por servicio, sin los casos de la papelera ni los de
 *    otro centro.
 * 2. El filtro de fechas toma el día de Colombia (05:00 UTC a 04:59 UTC del
 *    día siguiente) en los dos extremos.
 * 3. El Excel da los mismos casos y montos que la pantalla.
 *
 * Los textos y el formato los fija `tests/unit/reports/reporte-estado-casos.test.ts`.
 */

jest.mock('next/headers', () => require('../__mocks__/next-headers'));
jest.mock('next/cache', () => require('../__mocks__/next-cache'));

import ExcelJS from 'exceljs';

import prisma from '@/lib/prisma';
import { P } from '@/lib/permissions';
import {
  exportCasesToExcel,
  getCaseStatusReport,
} from '@/features/report/actions';
import { _resetRateLimitStore } from '@/lib/rate-limit';
import { mockCookies } from '../__mocks__/next-headers';
import {
  crearTenantDePrueba,
  purgeTenant,
  type TenantDePrueba,
} from './helpers/tenant';

const TAG = `e2erep-${Date.now().toString(36)}`;
const PERMISOS = [P.VER_CASOS, P.VER_TODOS_CASOS, P.VER_REPORTES];

let centro: TenantDePrueba;
let centroFechas: TenantDePrueba;
let otroCentro: TenantDePrueba;
let n = 0;

async function caso(
  t: TenantDePrueba,
  datos: {
    type?: string;
    phase?: string | null;
    totalDebt: number;
    createdDate?: Date;
    enPapelera?: boolean;
  },
): Promise<string> {
  n += 1;
  const deudor = await prisma.debtor.create({
    data: {
      name: `Deudor ${n}`,
      idNumber: `${TAG}-${n}`,
      idType: 'CC',
      email: `${TAG}-${n}@deudor.test`,
      phone: '3000000000',
      address: 'Calle 1',
      city: 'Bogotá',
      department: 'Cundinamarca',
      occupation: 'Empleado',
      monthlyIncome: 1,
      totalDebt: 1,
      activeCases: 1,
      lastUpdate: new Date(),
      tenantId: t.tenantId,
    },
  });
  const caseNumber = `${TAG}-${n}`;
  await prisma.case.create({
    data: {
      caseNumber,
      debtorName: `Deudor ${n}`,
      type: datos.type ?? 'INSOLVENCY',
      totalDebt: datos.totalDebt,
      creditors: 1,
      phase: datos.phase === undefined ? 'Admitido' : datos.phase,
      debtorId: deudor.id,
      operatorId: t.userId,
      tenantId: t.tenantId,
      ...(datos.createdDate ? { createdDate: datos.createdDate } : {}),
      ...(datos.enPapelera
        ? { deletedAt: new Date(), deletedByName: 'Prueba' }
        : {}),
    },
  });
  return caseNumber;
}

const numerosEn: Record<string, string> = {};

beforeAll(async () => {
  centro = await crearTenantDePrueba(TAG, PERMISOS);
  centroFechas = await crearTenantDePrueba(`${TAG}-f`, PERMISOS);
  otroCentro = await crearTenantDePrueba(`${TAG}-b`, PERMISOS);

  numerosEn.ins1 = await caso(centro, { totalDebt: 10_000_000 });
  numerosEn.ins2 = await caso(centro, { totalDebt: 5_500_000 });
  numerosEn.insSinFase = await caso(centro, {
    totalDebt: 1_000_000,
    phase: null,
  });
  numerosEn.con = await caso(centro, {
    type: 'CONCILIATION',
    phase: 'Inicial',
    totalDebt: 4_000_000,
  });
  numerosEn.apo = await caso(centro, {
    type: 'SUPPORT_AGREEMENT',
    phase: 'Inicial',
    totalDebt: 2_000_000,
  });
  // No cuentan: en la papelera, y de otro centro.
  numerosEn.papelera = await caso(centro, {
    totalDebt: 99_000_000,
    enPapelera: true,
  });
  numerosEn.otro = await caso(otroCentro, { totalDebt: 77_000_000 });

  // Bordes del rango 2099-12-01 .. 2099-12-03, en hora de Colombia.
  numerosEn.antes = await caso(centroFechas, {
    totalDebt: 1,
    createdDate: new Date('2099-12-01T04:59:59.999Z'), // 30-nov 23:59 COT
  });
  numerosEn.primero = await caso(centroFechas, {
    totalDebt: 10,
    createdDate: new Date('2099-12-01T05:00:00.000Z'), // 1-dic 00:00 COT
  });
  numerosEn.ultimoDeNoche = await caso(centroFechas, {
    totalDebt: 100,
    createdDate: new Date('2099-12-04T04:30:00.000Z'), // 3-dic 23:30 COT
  });
  numerosEn.despues = await caso(centroFechas, {
    totalDebt: 1000,
    createdDate: new Date('2099-12-04T05:00:00.000Z'), // 4-dic 00:00 COT
  });
});

afterAll(async () => {
  for (const t of [centro, centroFechas, otroCentro]) {
    if (t) await purgeTenant(t.tenantId);
  }
});

beforeEach(() => {
  _resetRateLimitStore();
  mockCookies.clear();
});

describe('Estado de Casos contra la base', () => {
  it('totales, fases y servicios sin la papelera ni otro centro', async () => {
    mockCookies.setToken('access-token', centro.token);

    const r = await getCaseStatusReport();

    expect(r.success).toBe(true);
    expect(r.data!.totalCases).toBe(5);
    // Solo insolvencia: 10 + 5,5 + 1 millones.
    expect(r.data!.totalAmount).toBe(16_500_000);

    const porTipo = Object.fromEntries(
      r.data!.byType.map((t) => [t.type, [t.count, t.amount]]),
    );
    expect(porTipo).toEqual({
      Insolvencia: [3, 16_500_000],
      Conciliación: [1, 0],
      'Acuerdo de Apoyo': [1, 0],
    });

    const porFase = Object.fromEntries(
      r.data!.byPhase.map((f) => [f.phase, [f.count, f.amount]]),
    );
    expect(porFase).toEqual({
      Admitido: [2, 15_500_000],
      Inicial: [3, 7_000_000],
    });
  });

  it('el rango de fechas corta en los días de Colombia, en los dos extremos', async () => {
    mockCookies.setToken('access-token', centroFechas.token);

    const r = await getCaseStatusReport({
      dateFrom: '2099-12-01',
      dateTo: '2099-12-03',
    });

    expect(r.success).toBe(true);
    // Entran el de las 00:00 del primer día y el de las 23:30 del último.
    expect(r.data!.totalCases).toBe(2);
    expect(r.data!.totalAmount).toBe(110);
  });
});

describe('Excel contra la base', () => {
  async function exportar(t: TenantDePrueba, filtros = {}) {
    mockCookies.setToken('access-token', t.token);
    const r = await exportCasesToExcel(filtros);
    expect(r.success).toBe(true);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(r.data!, 'base64'));
    return wb;
  }

  function columna(hoja: ExcelJS.Worksheet, col: number): unknown[] {
    const salida: unknown[] = [];
    hoja.eachRow((row, i) => {
      if (i > 1) salida.push(row.getCell(col).value);
    });
    return salida;
  }

  it('da los mismos casos y montos que la pantalla', async () => {
    const wb = await exportar(centro);

    const resumen = Object.fromEntries(
      (() => {
        const filas: [string, unknown[]][] = [];
        wb.getWorksheet('Resumen')!.eachRow((row, i) => {
          if (i > 1)
            filas.push([
              String(row.getCell(1).value),
              [row.getCell(2).value, row.getCell(3).value],
            ]);
        });
        return filas;
      })(),
    );
    // El Excel suma el monto de cada servicio; la pantalla lo muestra solo
    // en insolvencia. La cantidad de casos coincide.
    expect(resumen).toEqual({
      Insolvencia: [3, 16_500_000],
      Conciliación: [1, 4_000_000],
      'Acuerdos de Apoyo': [1, 2_000_000],
      TOTAL: [5, 22_500_000],
    });

    const numeros = [
      ...columna(wb.getWorksheet('Insolvencia')!, 1),
      ...columna(wb.getWorksheet('Conciliación')!, 1),
      ...columna(wb.getWorksheet('Acuerdos de Apoyo')!, 1),
    ];
    expect(numeros.sort()).toEqual(
      [
        numerosEn.ins1,
        numerosEn.ins2,
        numerosEn.insSinFase,
        numerosEn.con,
        numerosEn.apo,
      ].sort(),
    );
    expect(numeros).not.toContain(numerosEn.papelera);
    expect(numeros).not.toContain(numerosEn.otro);
  });

  it('con fechas, los mismos casos que el reporte y la fecha de Colombia', async () => {
    const wb = await exportar(centroFechas, {
      dateFrom: '2099-12-01',
      dateTo: '2099-12-03',
    });
    const hoja = wb.getWorksheet('Insolvencia')!;

    const filas: Record<string, unknown> = {};
    hoja.eachRow((row, i) => {
      if (i > 1) filas[String(row.getCell(1).value)] = row.getCell(8).value;
    });
    expect(filas).toEqual({
      [numerosEn.ultimoDeNoche]: '3/12/2099',
      [numerosEn.primero]: '1/12/2099',
    });
  });
});
