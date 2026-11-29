/**
 * Unit test: la clasificación de `scripts/diagnostico/documentos-de-otro-tipo.ts`
 * — de qué plantilla es un documento generado, por su nombre de archivo, y si
 * es del tipo de su caso. Con los nombres reales de `templates-config.ts`.
 */

import {
  clasificarDocumento,
  resumirPorCentro,
} from '../../../scripts/diagnostico/documentos-de-otro-tipo/clasificar';
import { ALL_TEMPLATES } from '@/features/document/templates-config';

const id = (doc: Parameters<typeof clasificarDocumento>[0]) => {
  const c = clasificarDocumento(doc, ALL_TEMPLATES);
  return c.estado === 'no-reconocido'
    ? c.estado
    : `${c.estado}:${c.plantilla.id}`;
};

describe('clasificarDocumento', () => {
  it('reconoce el nombre de la generación manual: {Nombre}_{caso}.{ext}', () => {
    expect(
      id({
        name: 'Tramite_Audiencia_CONC-000004.pdf',
        fileName: 'Tramite_Audiencia_CONC-000004.pdf',
        caseNumber: 'CONC-000004',
        caseType: 'CONCILIATION',
      }),
    ).toBe('de-otro-tipo:tramite-audiencia');
  });

  it('reconoce el de la generación automática: {caso}_{Nombre}.{ext}', () => {
    expect(
      id({
        name: 'Tramite Audiencia',
        fileName: 'INSOL-000007_Tramite_Audiencia.pdf',
        caseNumber: 'INSOL-000007',
        caseType: 'INSOLVENCY',
      }),
    ).toBe('del-tipo:tramite-audiencia');
  });

  it('con un sufijo de variante (un oficio por juzgado) y en .docx', () => {
    // `name` vacío: tiene que reconocerlo por el archivo, no por el respaldo.
    expect(
      id({
        name: '',
        fileName: 'Suspension_Juzgados_INSOL-000007_2_juzgado-3.docx',
        caseNumber: 'INSOL-000007',
        caseType: 'INSOLVENCY',
      }),
    ).toBe('del-tipo:suspension-juzgados');
    expect(
      id({
        name: 'Suspension Juzgados — Juzgado 3',
        fileName: null,
        caseNumber: 'INSOL-000007',
        caseType: 'INSOLVENCY',
      }),
    ).toBe('del-tipo:suspension-juzgados');
  });

  it('entre un nombre y otro que lo contiene, gana el más largo', () => {
    const conciliacion = ALL_TEMPLATES.find(
      (t) => t.name === 'Auto Desistimiento Conciliación',
    )!;
    const insolvencia = ALL_TEMPLATES.find(
      (t) => t.name === 'Auto Desistimiento',
    )!;
    expect(conciliacion.caseType).toBe('CONCILIATION');
    expect(insolvencia.caseType).toBe('INSOLVENCY');

    expect(
      id({
        name: 'Auto Desistimiento Conciliación',
        fileName: 'CONC-000001_Auto_Desistimiento_Conciliación.pdf',
        caseNumber: 'CONC-000001',
        caseType: 'CONCILIATION',
      }),
    ).toBe(`del-tipo:${conciliacion.id}`);
    expect(
      id({
        name: 'Auto_Desistimiento_CONC-000001.pdf',
        fileName: 'Auto_Desistimiento_CONC-000001.pdf',
        caseNumber: 'CONC-000001',
        caseType: 'CONCILIATION',
      }),
    ).toBe(`de-otro-tipo:${insolvencia.id}`);
  });

  it('un archivo que no calza con ninguna plantilla es "no reconocido"', () => {
    expect(
      id({
        name: 'Documento viejo',
        fileName: 'documento_viejo.pdf',
        caseNumber: 'INSOL-000001',
        caseType: 'INSOLVENCY',
      }),
    ).toBe('no-reconocido');
  });

  it('el número de caso tiene que ser el del documento', () => {
    expect(
      id({
        name: 'x',
        fileName: 'Tramite_Audiencia_INSOL-000099.pdf',
        caseNumber: 'INSOL-000001',
        caseType: 'INSOLVENCY',
      }),
    ).toBe('no-reconocido');
  });
});

describe('resumirPorCentro', () => {
  it('cuenta por centro, con casos afectados y detalle por plantilla', () => {
    const base = { name: '', caseType: 'CONCILIATION' };
    const resumen = resumirPorCentro(
      [
        {
          ...base,
          centro: 'armonia',
          caseId: 'c1',
          caseNumber: 'CONC-1',
          fileName: 'Tramite_Audiencia_CONC-1.pdf',
        },
        {
          ...base,
          centro: 'armonia',
          caseId: 'c1',
          caseNumber: 'CONC-1',
          fileName: 'Sentido_del_Voto_CONC-1.pdf',
        },
        {
          ...base,
          centro: 'armonia',
          caseId: 'c1',
          caseNumber: 'CONC-1',
          fileName: 'Acta_General_de_Conciliación_CONC-1.pdf',
        },
        {
          ...base,
          centro: 'constructores-paz',
          caseId: 'c2',
          caseNumber: 'CONC-2',
          fileName: 'raro.pdf',
        },
      ],
      ALL_TEMPLATES,
    );

    expect(resumen).toEqual([
      {
        centro: 'armonia',
        generados: 3,
        delTipo: 1,
        deOtroTipo: 2,
        noReconocidos: 0,
        casosAfectados: 1,
        detalle: {
          'CONCILIATION ← sentido-voto (INSOLVENCY)': 1,
          'CONCILIATION ← tramite-audiencia (INSOLVENCY)': 1,
        },
      },
      {
        centro: 'constructores-paz',
        generados: 1,
        delTipo: 0,
        deOtroTipo: 0,
        noReconocidos: 1,
        casosAfectados: 0,
        detalle: {},
      },
    ]);
  });
});
