/**
 * Versiones de plantilla y fecha de vigencia (`template-versions.ts`).
 *
 * La regla de vigencia vive en `fechaDeReferenciaDeVigencia`: radicación, y
 * sin ella la creación del expediente, leídas en el calendario de Colombia.
 */
import {
  archivoDeVersion,
  esVersionArchivada,
  fechaDeReferenciaDeVigencia,
  problemasDeVersiones,
  SinVersionVigenteError,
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

// ---------------------------------------------------------------------------
// Selección por vigencia, con un registro de prueba
// ---------------------------------------------------------------------------

const PLANTILLA = { id: 'auto-admision', fileName: 'Auto de Admision.html' };

const REGISTRO_DE_PRUEBA = {
  'auto-admision': [
    {
      version: '1.0.0',
      archivo: 'Auto de Admision@1.0.0.html',
      vigenteDesde: null,
      vigenteHasta: '2026-06-01',
    },
    {
      version: '1.1.0',
      archivo: 'Auto de Admision@1.1.0.html',
      vigenteDesde: '2026-06-01',
      vigenteHasta: '2026-09-15',
      motivo: 'Cita de la Ley 2445 en el considerando',
    },
    {
      version: '2.0.0',
      archivo: 'Auto de Admision.html',
      vigenteDesde: '2026-09-15',
      vigenteHasta: null,
      motivo: 'Nueva estructura del resuelve',
    },
  ],
};

describe('seleccionarVersion: bordes de la vigencia', () => {
  const version = (fecha: string) =>
    versionDePlantilla(PLANTILLA, fecha, REGISTRO_DE_PRUEBA).version;

  it.each([
    ['1990-01-01', '1.0.0'],
    ['2026-05-31', '1.0.0'],
    // El día de corte ya rige la nueva: [desde, hasta).
    ['2026-06-01', '1.1.0'],
    ['2026-09-14', '1.1.0'],
    ['2026-09-15', '2.0.0'],
    ['2099-12-31', '2.0.0'],
  ])('el %s rige la %s', (fecha, esperada) => {
    expect(version(fecha)).toBe(esperada);
  });

  it('un caso radicado antes del corte sigue en la versión vieja, uno después en la nueva', () => {
    const antes = fechaDeReferenciaDeVigencia({
      filingDate: new Date('2026-05-31T22:00:00.000Z'), // 17:00 en Bogotá
    });
    const despues = fechaDeReferenciaDeVigencia({
      filingDate: new Date('2026-06-01T05:00:00.000Z'), // 00:00 en Bogotá
    });
    expect(version(antes)).toBe('1.0.0');
    expect(version(despues)).toBe('1.1.0');
  });

  it('falla cerrado si ninguna versión rige (hueco en el registro)', () => {
    const conHueco = {
      'auto-admision': [
        { ...REGISTRO_DE_PRUEBA['auto-admision'][0] },
        {
          ...REGISTRO_DE_PRUEBA['auto-admision'][2],
          vigenteDesde: '2026-07-01',
        },
      ],
    };
    expect(() => versionDePlantilla(PLANTILLA, '2026-06-15', conHueco)).toThrow(
      SinVersionVigenteError,
    );
    expect(() => versionDePlantilla(PLANTILLA, '2026-06-15', conHueco)).toThrow(
      'no tiene una versión vigente el 2026-06-15',
    );
  });
});

describe('una errata que rige para todos los casos (encabezado de template-versions.ts)', () => {
  const conErrata = {
    'auto-admision': [
      {
        version: '1.0.0',
        archivo: 'Auto de Admision@1.0.0.html',
        vigenteDesde: null,
        vigenteHasta: '1900-01-01',
      },
      {
        version: '1.0.1',
        archivo: 'Auto de Admision.html',
        vigenteDesde: '1900-01-01',
        vigenteHasta: null,
        motivo: 'Errata en la cita del artículo 538',
      },
    ],
  };

  it('el registro es válido', () => {
    expect(problemasDeVersiones(PLANTILLA, conErrata['auto-admision'])).toEqual(
      [],
    );
  });

  it('cualquier caso, también uno radicado hace años, recibe la corrección', () => {
    for (const fecha of ['1990-01-01', '2020-06-15', '2026-12-08']) {
      expect(versionDePlantilla(PLANTILLA, fecha, conErrata).version).toBe(
        '1.0.1',
      );
    }
  });
});

describe('problemasDeVersiones', () => {
  const base = REGISTRO_DE_PRUEBA['auto-admision'];

  it('un registro bien armado no tiene problemas', () => {
    expect(problemasDeVersiones(PLANTILLA, base)).toEqual([]);
  });

  it('detecta un hueco y un solape entre vigencias', () => {
    const hueco = [
      base[0],
      { ...base[1], vigenteDesde: '2026-06-02' },
      base[2],
    ];
    expect(problemasDeVersiones(PLANTILLA, hueco).join('\n')).toMatch(
      /1\.1\.0: empieza el 2026-06-02 y la anterior termina el 2026-06-01/,
    );
    const solape = [
      base[0],
      { ...base[1], vigenteDesde: '2026-05-01' },
      base[2],
    ];
    expect(problemasDeVersiones(PLANTILLA, solape).join('\n')).toMatch(
      /hueco o solape/,
    );
  });

  it('detecta versiones que no crecen, fechas invertidas y fin en la vigente', () => {
    const malos = problemasDeVersiones(PLANTILLA, [
      base[0],
      { ...base[1], version: '0.9.0' },
      { ...base[2], vigenteHasta: '2026-01-01' },
    ]).join('\n');
    expect(malos).toMatch(/0\.9\.0: no es mayor que 1\.0\.0/);
    expect(malos).toMatch(
      /2\.0\.0: vigenteDesde no es anterior a vigenteHasta/,
    );
    expect(malos).toMatch(/2\.0\.0: la vigente no puede tener fin/);
  });

  it('exige el archivo congelado para las anteriores y el de siempre para la vigente', () => {
    const malos = problemasDeVersiones(PLANTILLA, [
      { ...base[0], archivo: 'Auto de Admision.html' },
      base[1],
      { ...base[2], archivo: 'Auto de Admision@2.0.0.html' },
    ]).join('\n');
    expect(malos).toMatch(
      /1\.0\.0: el archivo debe ser "Auto de Admision@1\.0\.0\.html"/,
    );
    expect(malos).toMatch(
      /2\.0\.0: el archivo debe ser "Auto de Admision\.html"/,
    );
  });

  it('exige el motivo de cada versión posterior a la primera y que la primera rija desde siempre', () => {
    const malos = problemasDeVersiones(PLANTILLA, [
      { ...base[0], vigenteDesde: '2020-01-01' },
      { ...base[1], motivo: '  ' },
      base[2],
    ]).join('\n');
    expect(malos).toMatch(
      /1\.0\.0: la primera versión debe regir desde siempre/,
    );
    expect(malos).toMatch(/1\.1\.0: falta el motivo del cambio/);
  });

  it('una lista vacía es un problema', () => {
    expect(problemasDeVersiones(PLANTILLA, [])).toEqual([
      'auto-admision: sin versiones',
    ]);
  });
});

describe('archivos de versión', () => {
  it('reconoce la copia congelada y arma su nombre', () => {
    expect(archivoDeVersion('Auto de Admision.html', '1.0.0')).toBe(
      'Auto de Admision@1.0.0.html',
    );
    expect(esVersionArchivada('Auto de Admision@1.0.0.html')).toBe(true);
    expect(esVersionArchivada('Auto de Admision.html')).toBe(false);
    expect(esVersionArchivada('correo@centro.html')).toBe(false);
  });
});
