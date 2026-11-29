/**
 * @jest-environment jsdom
 */

/**
 * I-2 (revisión 2026-11-28): en la edición de caso, la pestaña Ingresos no
 * puede contradecir al detalle de gastos por concepto.
 *
 * Antes `IncomeSection` tenía su propio campo libre "Valor Total de Gastos
 * Mensuales" y calculaba "Recursos disponibles" con él, mientras los
 * documentos y las reglas del trámite usaban el detalle. Ahora el gasto se
 * muestra como solo lectura: el total del detalle si hay alguno cargado o, en
 * un caso viejo sin detalle, el gasto guardado del deudor.
 */

import { useForm, FormProvider } from 'react-hook-form';
import { render, screen, act } from '@testing-library/react';
import '@testing-library/jest-dom';

import { IncomeSection } from '@/app/cases/components/create-case-dialog/income-section';
import { entradaGastosVacia } from '@/features/case/gastos-mensuales';

type Valores = Record<string, unknown>;

function montar(valores: Valores) {
  let setValue: (n: string, v: unknown) => void = () => {};
  function Host() {
    const form = useForm({
      defaultValues: {
        monthlyIncome: '5.000.000',
        otherIncomeAmount: '',
        otherIncomeDescription: '',
        hasEmployerCertification: false,
        ...valores,
      } as never,
    });
    setValue = form.setValue as never;
    return (
      <FormProvider {...form}>
        <IncomeSection />
      </FormProvider>
    );
  }
  render(<Host />);
  return { setValue: (n: string, v: unknown) => setValue(n, v) };
}

const gastos = (arriendo: string) => {
  const e = entradaGastosVacia();
  e.conceptos.ARRIENDO = { ...e.conceptos.ARRIENDO, valor: arriendo };
  return e;
};

const campoGasto = () =>
  document.getElementById('monthlyExpenses') as HTMLInputElement;

function valorJuntoA(etiqueta: string): string {
  const label = screen.getByText(etiqueta);
  return (label.parentElement!.querySelector('input') as HTMLInputElement)
    .value;
}

describe('IncomeSection (editar caso) — el gasto sale del detalle', () => {
  it('el gasto mensual no es editable', () => {
    montar({
      monthlyExpenses: '2000000',
      gastosMensuales: gastos('2.000.000'),
    });
    expect(campoGasto()).toHaveAttribute('readonly');
  });

  it('escenario del informe: subir el detalle de 2.000.000 a 3.000.000 se refleja aunque el deudor siga en 2.000.000', () => {
    const { setValue } = montar({
      // Lo que precarga el diálogo: el gasto guardado del deudor.
      monthlyExpenses: '2000000',
      gastosMensuales: gastos('2.000.000'),
    });
    expect(campoGasto().value).toBe('2.000.000');

    act(() => {
      setValue('gastosMensuales.conceptos.ARRIENDO.valor', '3.000.000');
    });

    expect(campoGasto().value).toBe('3.000.000');
    expect(valorJuntoA('Gasto Mensual')).toBe('3.000.000');
    expect(valorJuntoA('Disponible')).toBe('2.000.000');
  });

  it('sin gastos por concepto (caso viejo) muestra el gasto guardado del deudor', () => {
    montar({
      monthlyExpenses: '1450000',
      gastosMensuales: entradaGastosVacia(),
    });
    expect(campoGasto().value).toBe('1.450.000');
    expect(valorJuntoA('Disponible')).toBe('3.550.000');
    expect(
      screen.getByText(/Es el gasto registrado del deudor/),
    ).toBeInTheDocument();
  });

  it('un detalle cargado en cero declara gasto cero, no el del deudor', () => {
    montar({ monthlyExpenses: '1450000', gastosMensuales: gastos('0') });
    expect(campoGasto().value).toBe('0');
  });
});
