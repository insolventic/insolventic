/**
 * El cron de alertas contra Postgres real: recorre los centros que existen en
 * la base, con su `id` de verdad (un cuid), y no la lista fija de
 * `getAvailableTenants`, que tiene el slug en `id`.
 *
 * Hasta 2026-12-01 el cron iteraba esa lista y filtraba los casos por
 * `tenantId = 'armonia'`, que no existe: respondía `ok` sin revisar ningún caso
 * y no salió ninguna alerta en producción. Los tests unitarios no lo veían
 * porque le pasaban el slug a mano. Este test llega hasta la base con un
 * centro cuyo `id` no es su slug, que es la forma real de los datos.
 */

jest.mock('@/lib/email', () => ({
  emailService: { sendAlertEmail: jest.fn().mockResolvedValue(true) },
}));

import prisma from '@/lib/prisma';
import { P } from '@/lib/permissions';
import { emailService } from '@/lib/email';
import { GET } from '@/app/api/cron/alerts/route';
import {
  crearTenantDePrueba,
  purgeTenant,
  type TenantDePrueba,
} from './helpers/tenant';

const TAG = `e2ecron-${Date.now().toString(36)}`;
const SECRETO = 'secreto-de-prueba-del-cron';

let centro: TenantDePrueba;
const secretoOriginal = process.env.CRON_SECRET;
const correosOriginal = process.env.ALERTS_EMAIL_ENABLED;

beforeAll(async () => {
  process.env.CRON_SECRET = SECRETO;
  // Sin esto el escaneo solo crea la notificación de la campana: el correo
  // de alerta sale únicamente con ALERTS_EMAIL_ENABLED === 'true'.
  process.env.ALERTS_EMAIL_ENABLED = 'true';
  centro = await crearTenantDePrueba(TAG, [P.VER_CASOS]);
});

afterAll(async () => {
  process.env.CRON_SECRET = secretoOriginal;
  process.env.ALERTS_EMAIL_ENABLED = correosOriginal;
  if (centro) await purgeTenant(centro.tenantId);
});

async function casoConAudienciaManana() {
  const deudor = await prisma.debtor.create({
    data: {
      name: 'Deudor del cron',
      idNumber: `${TAG}-cc`,
      idType: 'CC',
      email: `${TAG}@deudor.test`,
      phone: '3000000000',
      address: 'Calle 1',
      city: 'Bogotá',
      department: 'Cundinamarca',
      occupation: 'Empleado',
      monthlyIncome: 1,
      totalDebt: 1,
      activeCases: 1,
      lastUpdate: new Date(),
      tenantId: centro.tenantId,
    },
  });
  return prisma.case.create({
    data: {
      caseNumber: `${TAG}-1`,
      debtorName: 'Deudor del cron',
      type: 'INSOLVENCY',
      totalDebt: 1000,
      creditors: 1,
      phase: 'Audiencia programada',
      hearingDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
      debtorId: deudor.id,
      operatorId: centro.userId,
      tenantId: centro.tenantId,
    },
  });
}

describe('cron de alertas con los centros de la base', () => {
  it('el centro de prueba tiene la forma real: su id no es su slug', () => {
    expect(centro.tenantId).not.toBe(centro.tenantSlug);
  });

  it('revisa el centro por su id y crea la alerta de la audiencia de mañana', async () => {
    const caso = await casoConAudienciaManana();

    const res = await GET(
      new Request('http://localhost/api/cron/alerts', {
        headers: { authorization: `Bearer ${SECRETO}` },
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    // El escaneo de este centro se hizo con su cuid.
    const escaneo = body.hearings.find(
      (h: { tenantId: string }) => h.tenantId === centro.tenantId,
    );
    expect(escaneo).toBeDefined();
    expect(escaneo.created).toBeGreaterThanOrEqual(1);

    const avisos = await prisma.notification.count({
      where: {
        tenantId: centro.tenantId,
        caseId: caso.id,
        type: 'hearing_upcoming',
      },
    });
    expect(avisos).toBe(1);
  });

  it('el correo nombra al centro por su slug, no por el cuid', async () => {
    // El escaneo manda el correo sin esperarlo (`void`): se le da tiempo a
    // que termine la búsqueda del operador y llegue al servicio de correo.
    const mock = emailService.sendAlertEmail as jest.Mock;
    const delCaso = () =>
      mock.mock.calls.filter(
        ([, datos]: [string, { database: string; lines: string[] }]) =>
          datos.lines.some((l) => l.includes(`${TAG}-1`)),
      );
    for (let i = 0; i < 50 && delCaso().length === 0; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const enviados = mock.mock.calls;
    const delCentro = enviados.filter(
      ([, datos]: [string, { database: string; lines: string[] }]) =>
        datos.lines.some((l) => l.includes(`${TAG}-1`)),
    );
    expect(delCentro.length).toBeGreaterThanOrEqual(1);
    expect(delCentro[0][1].database).toBe(centro.tenantSlug);
  });
});
