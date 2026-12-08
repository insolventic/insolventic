/**
 * Registro de emisión contra Postgres real: generar, regenerar y purgar.
 *
 * POR QUÉ EXISTE. `tests/unit/documents/emision.test.ts` verifica la secuencia
 * de llamadas con Prisma mockeado. Lo que solo la base garantiza se prueba
 * acá:
 *  - regenerar deja las dos revisiones, enlazadas, y una sola vigente;
 *  - el índice único de `currentKey` resuelve dos regeneraciones simultáneas
 *    en una cadena lineal, sin dos vigentes;
 *  - los datos usados se deduplican por caso y caen con el caso al purgarlo;
 *  - un centro no puede reemplazar el documento de otro;
 *  - una fila LEGACY no entra en la cadena.
 *
 * Drive no se toca: los casos son v0 (`layoutVersion` 0), así que el archivo
 * de la revisión anterior no se mueve (`historial.ts`).
 *
 * SEGURIDAD: `tests/db/setup.ts` aborta si DATABASE_URL no es una base local de
 * prueba. Cada corrida crea sus tenants y los borra al terminar.
 */

jest.mock('next/headers', () => require('../__mocks__/next-headers'));
jest.mock('next/cache', () => require('../__mocks__/next-cache'));

import prisma from '@/lib/prisma';
import { P } from '@/lib/permissions';
import { incluyendoPapelera } from '@/lib/papelera';
import { purgeCase } from '@/features/case/actions-papelera';
import {
  CasoFueraDelCentroError,
  PROCEDENCIA,
  procedenciaConSalida,
  registrarEmision,
} from '@/features/document/emision';
import { datosDeEmision } from '@/features/document/datos-de-emision';
import { persistGeneratedDocuments } from '@/features/document/persistence';
import type { GeneratedDocument } from '@/features/document/generate-documents';
import type { ProcedenciaDeEmision } from '@/features/document/emision';
import { mockCookies } from '../__mocks__/next-headers';
import {
  crearTenantDePrueba,
  purgeTenant,
  type TenantDePrueba,
} from './helpers/tenant';

const TAG = `emision-${Date.now().toString(36)}`;
const PERMISOS = [
  P.CREAR_CASOS,
  P.VER_CASOS,
  P.EDITAR_CASOS,
  P.VER_TODOS_CASOS,
  P.ELIMINAR_CASOS,
  P.ELIMINAR_CASOS_DEFINITIVAMENTE,
];

let centro: TenantDePrueba;
let otroCentro: TenantDePrueba;
let n = 0;

async function caso(
  t: TenantDePrueba,
): Promise<{ id: string; numero: string }> {
  n++;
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
  const numero = `${TAG}-${n}`;
  const { id } = await prisma.case.create({
    data: {
      caseNumber: numero,
      debtorName: `Deudor ${n}`,
      type: 'INSOLVENCY',
      totalDebt: 1000,
      creditors: 1,
      phase: 'Inicial',
      debtorId: deudor.id,
      operatorId: t.userId,
      tenantId: t.tenantId,
    },
  });
  return { id, numero };
}

function procedencia(nombre: string, valor: string): ProcedenciaDeEmision {
  return {
    templateKey: 'solicitud-insolvencia',
    variantKey: '',
    templateVersion: '1.0.0',
    vigenciaFecha: '2026-03-10',
    templateContentSha256: 'a'.repeat(64),
    templatePresentationSha256: 'b'.repeat(64),
    datos: datosDeEmision({ placeholders: { [nombre]: valor } }),
  };
}

function generado(
  driveId: string,
  datos: ProcedenciaDeEmision,
): GeneratedDocument {
  const pdf = Buffer.from(`%PDF ${driveId}`);
  return {
    templateId: 'solicitud-insolvencia',
    templateName: 'Solicitud de Insolvencia',
    fileName: 'Solicitud.pdf',
    googleDriveId: driveId,
    googleDriveUrl: `https://drive.google.com/file/d/${driveId}/view`,
    status: 'success',
    procedencia: procedenciaConSalida(datos, 'pdf', pdf),
  };
}

const filas = (caseId: string) =>
  prisma.document.findMany({
    where: { caseId },
    orderBy: { uploadDate: 'asc' },
  });

beforeAll(async () => {
  centro = await crearTenantDePrueba(TAG, PERMISOS);
  otroCentro = await crearTenantDePrueba(`${TAG}-b`, PERMISOS);
});

afterAll(async () => {
  if (centro) await purgeTenant(centro.tenantId);
  if (otroCentro) await purgeTenant(otroCentro.tenantId);
  await prisma.$disconnect();
});

describe('registro de emisión contra la base', () => {
  it('generar y regenerar: las dos revisiones existen, enlazadas, y una sola es vigente', async () => {
    const { id: caseId } = await caso(centro);
    const contexto = { generatedById: centro.userId };

    await persistGeneratedDocuments(
      [generado('drive-v1', procedencia('NOMBRE', 'Ana'))],
      caseId,
      centro.tenantId,
      contexto,
    );
    await persistGeneratedDocuments(
      [generado('drive-v2', procedencia('NOMBRE', 'Ana María'))],
      caseId,
      centro.tenantId,
      contexto,
    );

    const [v1, v2] = await filas(caseId);
    // La primera sigue ahí, con su archivo, reemplazada por la segunda.
    expect(v1).toMatchObject({
      googleDriveId: 'drive-v1',
      url: 'https://drive.google.com/file/d/drive-v1/view',
      supersededById: v2.id,
      currentKey: null,
      provenance: PROCEDENCIA.REGISTRADA,
    });
    expect(v2).toMatchObject({
      googleDriveId: 'drive-v2',
      supersededById: null,
      currentKey: `${caseId}:solicitud-insolvencia::pdf`,
      provenance: PROCEDENCIA.REGISTRADA,
      templateKey: 'solicitud-insolvencia',
      templateVersion: '1.0.0',
      vigenciaFecha: '2026-03-10',
      outputFormat: 'pdf',
      generatedById: centro.userId,
    });
    expect(v2.outputSha256).toHaveLength(64);
    expect(v2.outputSha256).not.toBe(v1.outputSha256);

    // Cada una con sus datos: distintos datos, distinta fila de snapshot.
    expect(v1.dataSnapshotId).not.toBeNull();
    expect(v2.dataSnapshotId).not.toBe(v1.dataSnapshotId);
  });

  it('los mismos datos comparten una sola fila de snapshot', async () => {
    const { id: caseId } = await caso(centro);
    const mismos = procedencia('NOMBRE', 'Igual');
    await persistGeneratedDocuments(
      [generado('d1', mismos)],
      caseId,
      centro.tenantId,
    );
    await persistGeneratedDocuments(
      [generado('d2', mismos)],
      caseId,
      centro.tenantId,
    );
    expect(await prisma.documentDataSnapshot.count({ where: { caseId } })).toBe(
      1,
    );
    const [a, b] = await filas(caseId);
    expect(a.dataSnapshotId).toBe(b.dataSnapshotId);
  });

  it('el PDF y el DOCX del mismo documento son revisiones independientes', async () => {
    const { id: caseId } = await caso(centro);
    const datos = procedencia('NOMBRE', 'Ana');
    const fila = (g: string) => ({
      name: 'Solicitud',
      type: 'generated',
      status: 'Generado',
      url: `https://drive.example/${g}`,
      googleDriveId: g,
      fileName: g,
      mimeType: 'application/pdf',
    });
    await registrarEmision({
      tenantId: centro.tenantId,
      caseId,
      documento: fila('pdf'),
      procedencia: procedenciaConSalida(datos, 'pdf', Buffer.from('p')),
    });
    await registrarEmision({
      tenantId: centro.tenantId,
      caseId,
      documento: fila('docx'),
      procedencia: procedenciaConSalida(datos, 'docx', Buffer.from('d')),
    });
    const vigentes = await prisma.document.findMany({
      where: { caseId, supersededById: null },
    });
    expect(vigentes.map((d) => d.outputFormat).sort()).toEqual(['docx', 'pdf']);
  });

  it('regeneraciones simultáneas quedan en una cadena lineal, con una sola vigente', async () => {
    const { id: caseId } = await caso(centro);
    await persistGeneratedDocuments(
      [generado('base', procedencia('N', '0'))],
      caseId,
      centro.tenantId,
    );

    await Promise.all(
      ['1', '2', '3'].map((v) =>
        persistGeneratedDocuments(
          [generado(`simultanea-${v}`, procedencia('N', v))],
          caseId,
          centro.tenantId,
        ),
      ),
    );

    const todas = await filas(caseId);
    expect(todas).toHaveLength(4);
    const vigentes = todas.filter((d) => d.currentKey !== null);
    expect(vigentes).toHaveLength(1);
    expect(todas.filter((d) => d.supersededById === null)).toHaveLength(1);
    // Lineal: cada revisión reemplaza a lo sumo a una, y la cadena las recorre todas.
    const sucesores = todas.map((d) => d.supersededById).filter(Boolean);
    expect(new Set(sucesores).size).toBe(sucesores.length);
    const porSucesor = new Map(todas.map((d) => [d.supersededById, d]));
    let actual = vigentes[0];
    let recorridas = 1;
    while (porSucesor.get(actual.id)) {
      actual = porSucesor.get(actual.id)!;
      recorridas++;
    }
    expect(recorridas).toBe(4);
    expect(actual.googleDriveId).toBe('base');
  });

  it('una fila LEGACY del mismo documento no entra en la cadena', async () => {
    const { id: caseId } = await caso(centro);
    const legacy = await prisma.document.create({
      data: {
        name: 'Solicitud de Insolvencia',
        type: 'generated',
        status: 'completed',
        url: 'https://drive.example/legacy',
        googleDriveId: 'legacy',
        caseId,
        tenantId: centro.tenantId,
        isGenerated: true,
        provenance: PROCEDENCIA.LEGACY,
      },
    });
    await persistGeneratedDocuments(
      [generado('nuevo', procedencia('N', '1'))],
      caseId,
      centro.tenantId,
    );
    const despues = await prisma.document.findUniqueOrThrow({
      where: { id: legacy.id },
    });
    expect(despues).toMatchObject({
      supersededById: null,
      currentKey: null,
      provenance: PROCEDENCIA.LEGACY,
      googleDriveId: 'legacy',
    });
  });

  it('un centro no puede registrar documentos en el caso de otro', async () => {
    const { id: caseId } = await caso(centro);
    await persistGeneratedDocuments(
      [generado('propio', procedencia('N', '1'))],
      caseId,
      centro.tenantId,
    );

    // El otro centro, con el id del caso ajeno: `registrarEmision` comprueba
    // que el caso sea del centro antes de escribir nada.
    await expect(
      registrarEmision({
        tenantId: otroCentro.tenantId,
        caseId,
        documento: {
          name: 'Intruso',
          type: 'generated',
          status: 'completed',
          url: 'https://drive.example/intruso',
          googleDriveId: 'intruso',
          fileName: 'intruso.pdf',
          mimeType: 'application/pdf',
        },
        // En DOCX: una clave que el caso todavía no tiene, así que el índice
        // único no lo pararía. Lo para la comprobación de centro.
        procedencia: procedenciaConSalida(
          procedencia('N', 'intruso'),
          'docx',
          Buffer.from('x'),
        ),
      }),
    ).rejects.toBeInstanceOf(CasoFueraDelCentroError);
    expect(
      await prisma.documentDataSnapshot.count({
        where: { tenantId: otroCentro.tenantId },
      }),
    ).toBe(0);

    const todas = await filas(caseId);
    expect(todas).toHaveLength(1);
    expect(todas[0]).toMatchObject({
      googleDriveId: 'propio',
      tenantId: centro.tenantId,
      supersededById: null,
    });
  });

  it('purgar el caso desde la papelera borra sus revisiones y sus datos', async () => {
    const { id: caseId, numero } = await caso(centro);
    await persistGeneratedDocuments(
      [generado('p1', procedencia('N', '1'))],
      caseId,
      centro.tenantId,
    );
    await persistGeneratedDocuments(
      [generado('p2', procedencia('N', '2'))],
      caseId,
      centro.tenantId,
    );
    expect(await prisma.documentDataSnapshot.count({ where: { caseId } })).toBe(
      2,
    );

    await prisma.case.update({
      where: { id: caseId, ...incluyendoPapelera },
      data: { deletedAt: new Date(), deletedByName: 'Prueba' },
    });
    mockCookies.setToken('access-token', centro.token);
    const resultado = await purgeCase({
      id: caseId,
      confirmCaseNumber: numero,
    });
    expect(resultado).toEqual({ success: true });

    expect(await prisma.document.count({ where: { caseId } })).toBe(0);
    expect(await prisma.documentDataSnapshot.count({ where: { caseId } })).toBe(
      0,
    );
  });
});
