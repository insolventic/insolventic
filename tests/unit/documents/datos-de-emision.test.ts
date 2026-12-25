/**
 * Datos usados en una emisión (`datos-de-emision.ts`).
 *
 * Lo que tiene que valer: los mismos datos dan siempre la misma huella, sin
 * importar el orden de las claves; las imágenes incrustadas no se guardan,
 * solo su huella; lo comprimido se lee de vuelta idéntico y una alteración se
 * detecta.
 */
import { Prisma } from '@prisma/client';

import {
  comprimirDatos,
  datosDeEmision,
  FORMATO_DATOS,
  jsonCanonico,
  leerDatos,
} from '@/features/document/datos-de-emision';
import { sha256 } from '@/features/document/huella-plantilla';
import { mapCaseToPlaceholders } from '@/features/document/placeholder-mapper';

import { SCENARIOS, SCENARIO_NAMES } from '../../helpers/mapper-scenarios';

describe('jsonCanonico', () => {
  it('ordena las claves en todos los niveles', () => {
    expect(jsonCanonico({ b: 1, a: { d: 2, c: 3 } })).toBe(
      '{"a":{"c":3,"d":2},"b":1}',
    );
    expect(jsonCanonico({ a: { c: 3, d: 2 }, b: 1 })).toBe(
      jsonCanonico({ b: 1, a: { d: 2, c: 3 } }),
    );
  });

  it('respeta el orden de los arreglos', () => {
    expect(jsonCanonico([3, 1, 2])).toBe('[3,1,2]');
  });

  it('fechas en ISO, Decimal por su valor, sin undefined ni funciones', () => {
    expect(
      jsonCanonico({
        fecha: new Date('2026-12-07T05:00:00.000Z'),
        invalida: new Date('x'),
        monto: new Prisma.Decimal('1500000.50'),
        nada: undefined,
        f: () => 1,
        nulo: null,
        infinito: Infinity,
      }),
    ).toBe(
      '{"fecha":"2026-12-07T05:00:00.000Z","infinito":null,"invalida":null,"monto":"1500000.5","nulo":null}',
    );
  });

  it('reemplaza una imagen incrustada por su huella, también anidada', () => {
    const firma = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
    const json = jsonCanonico({ FIRMA: firma, lista: [{ img: firma }] });
    expect(json).not.toContain('base64');
    expect(json).toContain(`sha256:${sha256(firma)}`);
    expect(JSON.parse(json).lista[0].img).toBe(`sha256:${sha256(firma)}`);
  });

  it('no toca un texto que solo menciona "data:" en medio', () => {
    expect(jsonCanonico({ t: 'metadata: x' })).toBe('{"t":"metadata: x"}');
  });
});

describe('datosDeEmision', () => {
  it('misma huella con las claves en otro orden; otra huella si cambia un valor', () => {
    const a = datosDeEmision({
      placeholders: { NOMBRE: 'Ana', CEDULA: '1' },
      contexto: { deudas: [{ monto: 1 }] },
    });
    const b = datosDeEmision({
      placeholders: { CEDULA: '1', NOMBRE: 'Ana' },
      contexto: { deudas: [{ monto: 1 }] },
    });
    const c = datosDeEmision({
      placeholders: { CEDULA: '1', NOMBRE: 'Ana ' },
      contexto: { deudas: [{ monto: 1 }] },
    });
    expect(a).toEqual(b);
    expect(a.sha256).toBe(sha256(a.json));
    expect(c.sha256).not.toBe(a.sha256);
  });

  it('sin contexto equivale a un contexto vacío', () => {
    expect(datosDeEmision({ placeholders: { X: '1' } })).toEqual(
      datosDeEmision({ placeholders: { X: '1' }, contexto: {} }),
    );
  });
});

describe('comprimirDatos / leerDatos', () => {
  const datos = datosDeEmision({
    placeholders: { NOMBRE: 'José Ñúñez', MONTO: '$ 1.500.000' },
    contexto: { deudas: [{ acreedor: 'Banco', monto: '1.000' }] },
  });

  it('ida y vuelta: lo leído es lo que recibió el render', () => {
    const { formato, bytes, tamanoOriginal } = comprimirDatos(datos);
    expect(formato).toBe(FORMATO_DATOS);
    expect(tamanoOriginal).toBe(Buffer.byteLength(datos.json, 'utf-8'));
    expect(leerDatos(bytes, formato, datos.sha256)).toEqual({
      placeholders: { MONTO: '$ 1.500.000', NOMBRE: 'José Ñúñez' },
      contexto: { deudas: [{ acreedor: 'Banco', monto: '1.000' }] },
    });
  });

  it('rechaza una huella que no coincide y un formato desconocido', () => {
    const { formato, bytes } = comprimirDatos(datos);
    expect(() => leerDatos(bytes, formato, sha256('otra cosa'))).toThrow(
      'no coinciden con su huella',
    );
    expect(() => leerDatos(bytes, 'json-v0', datos.sha256)).toThrow(
      'Formato de datos de emisión desconocido',
    );
  });
});

describe('con los escenarios del golden master', () => {
  it.each(SCENARIO_NAMES)(
    '%s: la huella es estable y lo comprimido cabe holgado',
    (nombre) => {
      const caso = SCENARIOS[nombre].build();
      const placeholders = mapCaseToPlaceholders(caso as never);
      const una = datosDeEmision({ placeholders });
      const otra = datosDeEmision({
        placeholders: mapCaseToPlaceholders(SCENARIOS[nombre].build() as never),
      });
      expect(otra.sha256).toBe(una.sha256);

      const { bytes } = comprimirDatos(una);
      // Medido: 20 a 73 KB de JSON por caso. Comprimido, muy por debajo.
      expect(bytes.length).toBeLessThan(64 * 1024);
      expect(bytes.length).toBeLessThan(Buffer.byteLength(una.json) / 2);
    },
  );
});
