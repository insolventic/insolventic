/**
 * @jest-environment jsdom
 */

/**
 * El detalle del caso muestra los ingresos y gastos del DEUDOR.
 *
 * Ningún camino escribe `Case.monthlyIncome` ni sus vecinos: los guarda la
 * ficha del deudor (#223). La sección los leía del caso, así que todo caso
 * nuevo mostraba $0 de ingresos y de recursos disponibles, aunque la
 * Solicitud imprimiera bien la cifra (auditoría independiente 2026-12-01,
 * 🟢-5).
 */

import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import { IncomeSection } from '@/app/cases/components/case-details-dialog/income-section';

// Los montos se comparan sin depender del separador de miles del entorno.
const monto = (n: number) =>
  new RegExp(`\\$${n.toLocaleString().replace(/[.,]/g, '[.,]')}$`);

function caso(extra: Record<string, unknown> = {}, deudor = {}) {
  return {
    monthlyIncome: null,
    monthlyExpenses: null,
    otherIncomeAmount: null,
    otherIncomeDescription: null,
    hasEmployerCertification: null,
    gastosMensualesDetalle: null,
    dependents: [],
    serviciosManutencion: [],
    debtor: {
      monthlyIncome: 2_500_000,
      monthlyExpenses: 1_000_000,
      otherIncomeAmount: 300_000,
      otherIncomeDescription: 'Arriendo de un cuarto',
      hasEmployerCertification: true,
      ...deudor,
    },
    ...extra,
  } as never;
}

describe('detalle del caso: ingresos y gastos', () => {
  it('un caso nuevo muestra los valores de la ficha del deudor, no $0', () => {
    render(<IncomeSection caseData={caso()} />);

    expect(screen.getByText(monto(2_500_000))).toBeInTheDocument();
    expect(screen.getByText(monto(1_000_000))).toBeInTheDocument();
    expect(screen.getByText('Arriendo de un cuarto')).toBeInTheDocument();
    expect(screen.getByText(monto(300_000))).toBeInTheDocument();
    // Recursos disponibles: 2.500.000 + 300.000 − 1.000.000.
    expect(screen.getByText(monto(1_800_000))).toBeInTheDocument();
    expect(screen.getByText('Sí')).toBeInTheDocument();
  });

  it('si el caso tiene su propio valor, manda el del caso (como en la Solicitud)', () => {
    render(<IncomeSection caseData={caso({ monthlyIncome: 4_000_000 })} />);
    expect(screen.getByText(monto(4_000_000))).toBeInTheDocument();
  });
});
