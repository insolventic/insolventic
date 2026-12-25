/**
 * La versión elegida por la fecha decide qué archivo se lee al generar.
 *
 * Con un registro de prueba en el que la Solicitud de Insolvencia cambia el
 * 2026-06-01: un expediente radicado antes genera con el archivo de la versión
 * vieja y su procedencia lo dice; uno radicado después, con el vigente. El
 * archivo "viejo" es otra plantilla real de la misma carpeta, para no escribir
 * nada en templates/.
 */
jest.mock('@/features/document/template-versions', () => {
  const real = jest.requireActual('@/features/document/template-versions');
  const registro = {
    'solicitud-insolvencia': [
      {
        version: '1.0.0',
        archivo: 'Check List.html',
        vigenteDesde: null,
        vigenteHasta: '2026-06-01',
      },
      {
        version: '1.1.0',
        archivo: 'Solicitud de Insolvencia.html',
        vigenteDesde: '2026-06-01',
        vigenteHasta: null,
        motivo: 'prueba',
      },
    ],
  };
  return {
    ...real,
    versionDePlantilla: (t: never, fecha: string) =>
      real.versionDePlantilla(t, fecha, registro),
  };
});

import fs from 'fs';
import path from 'path';

import { huellaDeContenido } from '@/features/document/huella-plantilla';
import {
  prepareTemplate,
  SIN_VARIANTE,
} from '@/features/document/prepare-template';
import { getTemplateById } from '@/features/document/templates-config';
import { fechaDeReferenciaDeVigencia } from '@/features/document/template-versions';

const leer = (archivo: string) =>
  fs.readFileSync(
    path.join(process.cwd(), 'templates/insolvency', archivo),
    'utf-8',
  );

async function generarPara(filingDate: Date) {
  return prepareTemplate(
    getTemplateById('solicitud-insolvencia')!,
    {},
    {},
    SIN_VARIANTE,
    {
      caseId: 'c1',
      fechaVigencia: fechaDeReferenciaDeVigencia({ filingDate }),
    },
  );
}

describe('la fecha de radicación elige la versión que se genera', () => {
  it('radicado el día anterior al cambio: versión vieja, con su archivo', async () => {
    const { htmlContent, procedencia } = await generarPara(
      new Date('2026-05-31T15:00:00.000Z'),
    );
    expect(htmlContent).toBe(leer('Check List.html'));
    expect(procedencia).toMatchObject({
      templateKey: 'solicitud-insolvencia',
      templateVersion: '1.0.0',
      vigenciaFecha: '2026-05-31',
      templateContentSha256: huellaDeContenido(leer('Check List.html')),
    });
  });

  it('radicado el día del cambio: versión nueva', async () => {
    const { htmlContent, procedencia } = await generarPara(
      new Date('2026-06-01T15:00:00.000Z'),
    );
    expect(htmlContent).toBe(leer('Solicitud de Insolvencia.html'));
    expect(procedencia.templateVersion).toBe('1.1.0');
    expect(procedencia.vigenciaFecha).toBe('2026-06-01');
  });
});
