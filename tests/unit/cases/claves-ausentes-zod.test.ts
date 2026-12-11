/**
 * Un campo opcional que NO viene en el payload se acepta.
 *
 * Al pasar de zod 4.1 a 4.6, una unión con `z.undefined()` dejó de aceptar la
 * clave ausente («expected nonoptional»): solo vale si el esquema se declara
 * `.optional()`. Los montos (`entradaDeMonto`) y los gastos por concepto
 * (`valorDeEntrada`) usaban la unión; con la actualización fallaron 85 tests de
 * alta y edición de casos. Esto fija el comportamiento en un solo lugar.
 *
 * `decimalToNumber` (`z.any()`, salida de Prisma en caso, deudor y acreedor)
 * cambió igual, pero ahí se deja exigiendo la clave a propósito: ver su
 * comentario y el último bloque.
 */

import { z } from 'zod';

import {
  calcularGastos,
  gastosMensualesEntradaSchema,
} from '@/features/case/gastos-mensuales';
import {
  dashboardStatsSchema,
  montoOpcional,
  montoRequerido,
} from '@/features/case/schemas';
import { creditorSchema } from '@/features/creditor/schemas';
import { debtorSchema } from '@/features/debtor/schemas';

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

describe('montoRequerido: clave ausente', () => {
  // Comparte `entradaDeMonto` con el opcional: un `.optional()` mal puesto
  // volvería opcional también la deuda total.
  const esquema = z.object({
    totalDebt: montoRequerido('La deuda total es requerida'),
  });

  it('sin la clave, se rechaza con su mensaje', () => {
    const r = esquema.safeParse({});
    expect(r.success).toBe(false);
    expect(!r.success && r.error.issues[0]?.message).toBe(
      'La deuda total es requerida',
    );
  });

  it('vacía, también', () => {
    const r = esquema.safeParse({ totalDebt: '' });
    expect(!r.success && r.error.issues[0]?.message).toBe(
      'La deuda total es requerida',
    );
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
    // El esquema de entrada no transforma: lo que tiene que coincidir es lo
    // que se guarda, y los dos quedan sin gastos (la cadena legada decide).
    expect(
      calcularGastos(sinClave.data as Parameters<typeof calcularGastos>[0]),
    ).toEqual(
      calcularGastos(vacio.data as Parameters<typeof calcularGastos>[0]),
    );
    expect(
      calcularGastos(sinClave.data as Parameters<typeof calcularGastos>[0]),
    ).toEqual({ ok: true, detalle: null });
  });
});

describe('decimalToNumber: la clave tiene que venir', () => {
  // Una copia por módulo; se prueba cada una a través de un esquema exportado.
  const campos = {
    caso: dashboardStatsSchema.shape.totalDebt,
    deudor: debtorSchema.shape.monthlyIncome,
    acreedor: creditorSchema.shape.debts.element.shape.amount,
  };

  it.each(Object.entries(campos))(
    '%s: sin la clave se rechaza («expected nonoptional»)',
    (_, campo) => {
      const r = z.object({ monto: campo }).safeParse({});
      expect(r.success).toBe(false);
      expect(!r.success && r.error.issues[0]?.path).toEqual(['monto']);
    },
  );

  it.each(Object.entries(campos))(
    '%s: con un Decimal de Prisma o un número, convierte',
    (_, campo) => {
      const esquema = z.object({ monto: campo });
      expect(
        esquema.parse({ monto: { toNumber: () => 1500000.5 } }).monto,
      ).toBe(1500000.5);
      expect(esquema.parse({ monto: '250' }).monto).toBe(250);
    },
  );
});
