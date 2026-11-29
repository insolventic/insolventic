/**
 * Solo lectura. Cuenta, por centro, los documentos generados cuya plantilla
 * no corresponde al tipo de su caso: los que dejó la generación manual de
 * /documents antes de fix/generacion-manual-tipo-caso, cuando "Paquete N" o
 * "Todos los paquetes" mezclaba plantillas de insolvencia, conciliación y
 * acuerdo de apoyo.
 *
 * Uso:
 *   npx tsx scripts/diagnostico/documentos-de-otro-tipo.ts
 *
 * La base es la de `DATABASE_URL`, y se imprime antes de leer. Corre en una
 * transacción `READ ONLY`: Postgres rechaza cualquier escritura. No modifica
 * ni borra nada, ni en la base ni en Drive.
 *
 * Qué muestra: por centro (slug), cuántos documentos generados hay, cuántos
 * son del tipo de su caso, cuántos de otro tipo, en cuántos casos, y el
 * detalle por plantilla. No muestra números de caso, nombres ni datos del
 * deudor. Los casos en la papelera cuentan (este cliente de Prisma no lleva
 * el filtro de la papelera): sus documentos siguen en Drive.
 *
 * Cómo reconoce la plantilla: por el nombre de archivo (ver `clasificar.ts`).
 * Un documento que no calza con ninguna plantilla actual sale como "no
 * reconocido" (plantillas renombradas o de antes del formato actual): no se
 * puede afirmar de qué tipo es.
 */

import 'dotenv/config';

import { PrismaClient } from '@prisma/client';

import { ALL_TEMPLATES } from '../../src/features/document/templates-config';
import { hostDeLaBase } from '../imagenes-privadas/base';
import { resumirPorCentro } from './documentos-de-otro-tipo/clasificar';

async function main() {
  console.log(`Base: ${hostDeLaBase()}\n`);

  const prisma = new PrismaClient();
  try {
    const filas = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const documentos = await tx.document.findMany({
        where: { isGenerated: true },
        select: {
          name: true,
          fileName: true,
          caseId: true,
          case: {
            select: {
              caseNumber: true,
              type: true,
              tenant: { select: { slug: true } },
            },
          },
        },
      });
      return documentos.map((d) => ({
        name: d.name,
        fileName: d.fileName,
        caseId: d.caseId,
        caseNumber: d.case.caseNumber,
        caseType: d.case.type,
        centro: d.case.tenant.slug,
      }));
    });

    const resumen = resumirPorCentro(filas, ALL_TEMPLATES);
    if (resumen.length === 0) {
      console.log('No hay documentos generados.');
      return;
    }

    for (const r of resumen) {
      console.log(`Centro: ${r.centro}`);
      console.log(`  Generados:             ${r.generados}`);
      console.log(`  Del tipo del caso:     ${r.delTipo}`);
      console.log(`  De otro tipo:          ${r.deOtroTipo}`);
      console.log(`  Casos con alguno:      ${r.casosAfectados}`);
      console.log(`  No reconocidos:        ${r.noReconocidos}`);
      for (const [clave, n] of Object.entries(r.detalle).sort()) {
        console.log(`    ${clave}: ${n}`);
      }
      console.log('');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
