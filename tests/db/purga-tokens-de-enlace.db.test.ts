/**
 * La purga de enlaces vencidos (`purgarTokensDeEnlaceVencidos`, que corre en
 * el cron diario) contra Postgres real: borra lo vencido hace más de 7 días,
 * usado o no, y solo del centro que se le pide.
 *
 * El test unitario comprueba el `where`; este, que Postgres lo aplica como se
 * espera con fechas reales y que no toca otro centro.
 */

import prisma from '@/lib/prisma';
import { P } from '@/lib/permissions';
import {
  DIAS_ANTES_DE_PURGAR,
  purgarTokensDeEnlaceVencidos,
} from '@/features/auth/tokens-de-enlace';
import {
  crearTenantDePrueba,
  purgeTenant,
  type TenantDePrueba,
} from './helpers/tenant';

const TAG = `purga-tokens-${Date.now().toString(36)}`;
const DIA = 24 * 60 * 60 * 1000;
const AHORA = new Date();

let centro: TenantDePrueba;
let otroCentro: TenantDePrueba;

beforeAll(async () => {
  centro = await crearTenantDePrueba(TAG, [P.VER_CASOS, P.VER_TODOS_CASOS]);
  otroCentro = await crearTenantDePrueba(`${TAG}-b`, [
    P.VER_CASOS,
    P.VER_TODOS_CASOS,
  ]);
});

afterAll(async () => {
  for (const t of [centro, otroCentro]) {
    if (t) await purgeTenant(t.tenantId);
  }
  await prisma.$disconnect();
});

async function token(
  tenantId: string,
  nombre: string,
  venceHaceDias: number,
  used = false,
) {
  return prisma.passwordResetToken.create({
    data: {
      email: `${nombre}-${TAG}@correo.test`,
      token: `${TAG}-${tenantId}-${nombre}`,
      tenantId,
      expiresAt: new Date(AHORA.getTime() - venceHaceDias * DIA),
      used,
    },
  });
}

it('borra lo vencido hace más de 7 días, usado o no, y nada más', async () => {
  const viejo = await token(centro.tenantId, 'viejo', DIAS_ANTES_DE_PURGAR + 1);
  const viejoUsado = await token(
    centro.tenantId,
    'viejo-usado',
    DIAS_ANTES_DE_PURGAR + 30,
    true,
  );
  const recienVencido = await token(centro.tenantId, 'recien-vencido', 2, true);
  const vigente = await token(centro.tenantId, 'vigente', -1);
  const ajeno = await token(
    otroCentro.tenantId,
    'ajeno',
    DIAS_ANTES_DE_PURGAR + 1,
  );

  const borrados = await purgarTokensDeEnlaceVencidos({
    tenantId: centro.tenantId,
    ahora: AHORA,
  });

  expect(borrados).toBe(2);
  const quedan = await prisma.passwordResetToken.findMany({
    where: {
      id: {
        in: [viejo.id, viejoUsado.id, recienVencido.id, vigente.id, ajeno.id],
      },
    },
    select: { id: true },
  });
  expect(quedan.map((t) => t.id).sort()).toEqual(
    [recienVencido.id, vigente.id, ajeno.id].sort(),
  );
});
