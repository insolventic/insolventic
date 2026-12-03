/**
 * El aviso de choque de audiencias contra Postgres real: la consulta de
 * `buscarChoquesDeAudiencia` (centro, operador, casos abiertos, papelera y
 * fechas guardadas a mediodía UTC) tiene que dar los mismos choques que dice la
 * regla, y nada de otro centro.
 */

jest.mock('next/headers', () => require('../__mocks__/next-headers'));
jest.mock('next/cache', () => require('../__mocks__/next-cache'));

import prisma from '@/lib/prisma';
import { P } from '@/lib/permissions';
import { buscarChoquesDeAudiencia } from '@/features/calendar/actions';
import { mockCookies } from '../__mocks__/next-headers';
import {
  crearTenantDePrueba,
  purgeTenant,
  type TenantDePrueba,
} from './helpers/tenant';

const TAG = `e2echoq-${Date.now().toString(36)}`;
const PERMISOS = [P.VER_CASOS, P.EDITAR_CASOS, P.VER_TODOS_CASOS];
const FECHA = '2099-11-20';
const mediodia = (ymd: string) => new Date(`${ymd}T12:00:00.000Z`);

let centro: TenantDePrueba;
let otroCentro: TenantDePrueba;
let n = 0;

async function caso(
  t: TenantDePrueba,
  extra: Record<string, unknown> = {},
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
  const { id } = await prisma.case.create({
    data: {
      caseNumber: `${TAG}-${n}`,
      debtorName: `Deudor ${n}`,
      type: 'INSOLVENCY',
      totalDebt: 1000,
      creditors: 1,
      phase: 'En negociación',
      debtorId: deudor.id,
      operatorId: t.userId,
      tenantId: t.tenantId,
      ...extra,
    },
  });
  return id;
}

beforeAll(async () => {
  centro = await crearTenantDePrueba(TAG, PERMISOS);
  otroCentro = await crearTenantDePrueba(`${TAG}-b`, PERMISOS);
});

afterAll(async () => {
  if (centro) await purgeTenant(centro.tenantId);
  if (otroCentro) await purgeTenant(otroCentro.tenantId);
});

describe('buscarChoquesDeAudiencia contra la base', () => {
  it('avisa de la audiencia del mismo operador a menos de una hora, y solo de esa', async () => {
    const programando = await caso(centro);
    const choca = await caso(centro, {
      hearingDate: mediodia(FECHA),
      hearingTime: '10:00',
    });
    // No chocan: a una hora justa, otro día, cerrado y en la papelera.
    await caso(centro, { hearingDate: mediodia(FECHA), hearingTime: '11:30' });
    await caso(centro, {
      hearingDate: mediodia('2099-11-21'),
      hearingTime: '10:30',
    });
    await caso(centro, {
      hearingDate: mediodia(FECHA),
      hearingTime: '10:15',
      phase: 'Terminado',
    });
    await caso(centro, {
      hearingDate: mediodia(FECHA),
      hearingTime: '10:20',
      deletedAt: new Date(),
      deletedByName: 'Prueba',
    });
    // Otro centro a la misma hora: nunca aparece.
    await caso(otroCentro, {
      hearingDate: mediodia(FECHA),
      hearingTime: '10:30',
    });

    mockCookies.setToken('access-token', centro.token);
    const r = await buscarChoquesDeAudiencia({
      caseId: programando,
      fecha: FECHA,
      hora: '10:30',
    });

    const numero = (
      await prisma.case.findUniqueOrThrow({ where: { id: choca } })
    ).caseNumber;
    expect(r.success).toBe(true);
    expect(r.choques).toEqual([
      {
        hora: '10:00',
        caso: { caseNumber: numero, debtorName: expect.any(String) },
      },
    ]);
  });

  it('el propio caso no choca consigo mismo al reprogramarlo', async () => {
    const propio = await caso(centro, {
      hearingDate: mediodia('2099-12-01'),
      hearingTime: '09:00',
    });

    mockCookies.setToken('access-token', centro.token);
    const r = await buscarChoquesDeAudiencia({
      caseId: propio,
      fecha: '2099-12-01',
      hora: '09:30',
    });

    expect(r).toEqual({ success: true, choques: [] });
  });

  it('un caso de otro centro no se puede consultar', async () => {
    const ajeno = await caso(otroCentro);

    mockCookies.setToken('access-token', centro.token);
    const r = await buscarChoquesDeAudiencia({
      caseId: ajeno,
      fecha: FECHA,
      hora: '10:30',
    });

    expect(r.success).toBe(false);
  });
});
