/**
 * Versiones de plantilla y fecha de vigencia (`template-versions.ts`).
 *
 * La regla de vigencia vive en `fechaDeReferenciaDeVigencia`: radicación, y
 * sin ella la creación del expediente, leídas en el calendario de Colombia.
 */
import {
  fechaDeReferenciaDeVigencia,
  versionDePlantilla,
  VERSION_INICIAL,
} from '@/features/document/template-versions';
import { prepareTemplate } from '@/features/document/prepare-template';
import { getTemplateById } from '@/features/document/templates-config';
import { huellaDeContenido } from '@/features/document/huella-plantilla';

describe('fechaDeReferenciaDeVigencia', () => {
  it('usa la radicación antes que la creación', () => {
    expect(
      fechaDeReferenciaDeVigencia({
        filingDate: new Date('2026-03-10T17:00:00.000Z'),
        createdDate: new Date('2026-02-01T17:00:00.000Z'),
      }),
    ).toBe('2026-03-10');
  });

  it('sin radicación, la creación del expediente', () => {
    expect(
      fechaDeReferenciaDeVigencia({
        filingDate: null,
        createdDate: new Date('2026-02-01T17:00:00.000Z'),
      }),
    ).toBe('2026-02-01');
  });

  it('un instante con hora se lee en Colombia: las 23:30 del 14 no son el 15', () => {
    // 2026-01-15T04:30Z = 2026-01-14 23:30 en Bogotá (UTC-5).
    expect(
      fechaDeReferenciaDeVigencia({
        filingDate: new Date('2026-01-15T04:30:00.000Z'),
      }),
    ).toBe('2026-01-14');
    // Y las 00:00 del 15 en Bogotá ya son el 15.
    expect(
      fechaDeReferenciaDeVigencia({
        filingDate: new Date('2026-01-15T05:00:00.000Z'),
      }),
    ).toBe('2026-01-15');
  });

  it('una fila vieja anclada a medianoche UTC conserva su día', () => {
    expect(
      fechaDeReferenciaDeVigencia({
        filingDate: new Date('2026-01-15T00:00:00.000Z'),
      }),
    ).toBe('2026-01-15');
  });

  it('acepta la fecha como texto YYYY-MM-DD', () => {
    expect(fechaDeReferenciaDeVigencia({ filingDate: '2025-12-31' })).toBe(
      '2025-12-31',
    );
  });

  it('sin ninguna fecha, hoy', () => {
    expect(fechaDeReferenciaDeVigencia({})).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('versionDePlantilla', () => {
  it('una plantilla sin versiones registradas está en la inicial, en su archivo', () => {
    const template = getTemplateById('solicitud-insolvencia')!;
    expect(versionDePlantilla(template, '2026-01-15')).toEqual({
      version: VERSION_INICIAL,
      archivo: template.fileName,
      vigenteDesde: null,
      vigenteHasta: null,
    });
  });
});

describe('prepareTemplate devuelve la procedencia de la emisión', () => {
  it('plantilla, variante, versión, fecha, huellas y datos', async () => {
    const template = getTemplateById('solicitud-insolvencia')!;
    const variante = {
      suffix: '_2',
      label: 'Juzgado 2',
      overlay: { JUZGADO: 'Segundo' },
    };
    const { htmlContent, procedencia } = await prepareTemplate(
      template,
      { NOMBRE_DEUDOR: 'Ana' },
      { deudas: [] },
      variante,
      { caseId: 'c1', fechaVigencia: '2026-03-10' },
    );

    expect(procedencia).toMatchObject({
      templateKey: 'solicitud-insolvencia',
      variantKey: '_2',
      templateVersion: VERSION_INICIAL,
      vigenciaFecha: '2026-03-10',
      templateContentSha256: huellaDeContenido(htmlContent),
    });
    expect(procedencia.templatePresentationSha256).toHaveLength(64);
    // Los datos son los que recibió el render, con el overlay aplicado.
    expect(JSON.parse(procedencia.datos.json)).toEqual({
      formato: 1,
      placeholders: { JUZGADO: 'Segundo', NOMBRE_DEUDOR: 'Ana' },
      contexto: { deudas: [] },
    });
  });
});
