/**
 * Un campo opcional que NO viene en el payload se acepta.
 *
 * Al pasar de zod 4.1 a 4.6, una unión con `z.undefined()` dejó de aceptar la
 * clave ausente («expected nonoptional»): solo vale si el esquema se declara
 * `.optional()`. Los montos (`entradaDeMonto`) y los gastos por concepto
 * (`valorDeEntrada`) usaban la unión; con la actualización fallaron 85 tests de
 * alta y edición de casos. Esto fija el comportamiento en un solo lugar.
 */

import { z } from 'zod';

import { gastosMensualesEntradaSchema } from '@/features/case/gastos-mensuales';
import { montoOpcional } from '@/features/case/schemas';

describe('montoOpcional: clave ausente', () => {
  const esquema = z.object({ owedCapital: montoOpcional() });

  it('sin la clave, valida y queda sin valor', () => {
    const r = esquema.safeParse({});
    expect(r.success).toBe(true);
    expect(r.success && r.data.owedCapital).toBeUndefined();
  });

  it('con la clave en undefined, null o vacía, también', () => {
    for (const valor of [undefined, null, '']) {
      expect(esquema.safeParse({ owedCapital: valor }).success).toBe(true);
    }
  });

  it('el parseo y el mínimo siguen igual', () => {
    expect(esquema.parse({ owedCapital: '1.500.000' }).owedCapital).toBe(
      1500000,
    );
    expect(esquema.safeParse({ owedCapital: -1 }).success).toBe(false);
  });
});

describe('gastos por concepto: valor ausente', () => {
  it('un concepto sin la clave `valor` valida igual que con el valor vacío', () => {
    const sinClave = gastosMensualesEntradaSchema.safeParse({
      conceptos: { ARRIENDO: { periodicidad: 'MENSUAL' } },
    });
    const vacio = gastosMensualesEntradaSchema.safeParse({
      conceptos: { ARRIENDO: { valor: '', periodicidad: 'MENSUAL' } },
    });
    expect(vacio.success).toBe(true);
    expect(sinClave.success).toBe(true);
  });
});
