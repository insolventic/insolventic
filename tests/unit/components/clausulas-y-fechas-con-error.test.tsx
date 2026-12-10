/**
 * @jest-environment jsdom
 */

/**
 * Conciliación y apoyo: una fila agregada a medias o una fecha futura
 * bloquean "Crear Caso", y ahora se ve cuál es el campo.
 *
 * Revisión general 2026-12-05, 🟡-13, reproducido en el Preview en los dos
 * tipos: se agrega una cláusula, se escribe solo el texto y "Crear Caso" no
 * crea, con el aviso genérico «Por favor complete todos los campos
 * requeridos…» y nada marcado en pantalla. El esquema exige número y texto en
 * cada fila (`concClausulaSchema`), pero los repetidores no mostraban el
 * error, `onInvalid` solo juntaba mensajes de primer nivel y `getTabForField`
 * no conocía los campos `conc*`/`apoyo*`.
 *
 * Mocks como en `create-case-dialog-crear.test.tsx` (Select nativo).
 */

import React from 'react';
import {
  render,
  within,
  screen,
  fireEvent,
  waitFor,
  act,
} from '@testing-library/react';
import '@testing-library/jest-dom';

// ─── Mocks ──────────────────────────────────────────────────────────────────

const mockToast = {
  success: jest.fn(),
  error: jest.fn(),
  warning: jest.fn(),
  info: jest.fn(),
};
jest.mock('sonner', () => ({ toast: mockToast }));

const mockCreateCase = jest.fn();
const mockUploadCaseDocuments = jest.fn();
jest.mock('@/features/case/actions', () => ({
  createCase: (...args: unknown[]) => mockCreateCase(...args),
}));
jest.mock('@/features/creditor/actions', () => ({
  getAllCreditors: jest.fn().mockResolvedValue({ success: true, data: [] }),
}));
jest.mock('@/features/debtor/actions', () => ({
  getAllDebtors: jest.fn().mockResolvedValue({
    success: true,
    data: [
      {
        id: 'deudor-1',
        name: 'Ana Martínez López',
        idNumber: '41234567',
        email: 'ana@example.com',
        phone: '3001234567',
        address: 'Calle 1',
        city: 'Bogotá',
        department: 'Cundinamarca',
        monthlyIncome: 0,
        monthlyExpenses: 0,
      },
    ],
  }),
  createDebtor: jest.fn(),
}));
jest.mock('@/features/user/actions', () => ({
  getAssignableOperators: jest.fn().mockResolvedValue({
    success: true,
    data: [{ id: 'operador-1', name: 'Olga Operadora', roleName: 'Operadora' }],
  }),
}));
jest.mock('@/features/document/actions', () => ({
  uploadCaseDocument: (...args: unknown[]) => mockUploadCaseDocuments(...args),
}));

jest.mock('@/components/ui/dialog', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  );
  return {
    Dialog: ({
      children,
      open,
    }: {
      children: React.ReactNode;
      open?: boolean;
    }) => (open ? <div data-testid="dialog">{children}</div> : null),
    DialogContent: React.forwardRef<
      HTMLDivElement,
      { children?: React.ReactNode }
    >(function DialogContent({ children }, ref) {
      return <div ref={ref}>{children}</div>;
    }),
    DialogHeader: Pass,
    DialogFooter: Pass,
    DialogTitle: ({ children }: { children?: React.ReactNode }) => (
      <h2>{children}</h2>
    ),
    DialogDescription: Pass,
    DialogClose: Pass,
  };
});

jest.mock('@/components/ui/select', () => ({
  __esModule: true,
  Select: ({
    children,
    value,
    onValueChange,
    disabled,
  }: {
    children: React.ReactNode;
    value?: string;
    onValueChange?: (v: string) => void;
    disabled?: boolean;
  }) => (
    <select
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onValueChange?.(e.target.value)}
    >
      <option value="" />
      {children}
    </select>
  ),
  SelectTrigger: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  SelectContent: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  SelectValue: () => null,
  SelectItem: ({
    children,
    value,
  }: {
    children: React.ReactNode;
    value: string;
  }) => <option value={value}>{children}</option>,
}));

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
global.ResizeObserver = ResizeObserverMock;
Element.prototype.scrollTo = function scrollTo() {};
Element.prototype.scrollIntoView = function scrollIntoView() {};

import { CreateCaseDialog } from '@/app/cases/components/create-case-dialog';
import { llenarPartesObligatoriasVisibles } from '../../helpers/partes-obligatorias';

// ─── Helpers ────────────────────────────────────────────────────────────────

type Tipo = 'CONCILIATION' | 'SUPPORT_AGREEMENT';

function selectCon(value: string): HTMLSelectElement {
  const option = document.querySelector(`select option[value="${value}"]`);
  if (!option?.parentElement) throw new Error(`No hay select con ${value}`);
  return option.parentElement as HTMLSelectElement;
}

async function elegir(value: string) {
  await act(async () => {
    fireEvent.change(selectCon(value), { target: { value } });
  });
}

async function pulsar(boton: HTMLElement) {
  await act(async () => {
    fireEvent.click(boton);
  });
}

async function escribir(campo: HTMLElement, valor: string) {
  await act(async () => {
    fireEvent.change(campo, { target: { value: valor } });
  });
}

/** Abre el wizard del tipo, elige deudor y operador y va a la última pestaña. */
async function hastaLaUltimaPestana(tipo: Tipo) {
  render(
    <CreateCaseDialog
      open
      onOpenChange={() => {}}
      onCaseCreated={jest.fn()}
      initialType={tipo}
    />,
  );
  await waitFor(() => selectCon('deudor-1'));
  await waitFor(() => selectCon('operador-1'));
  await elegir('deudor-1');
  await elegir('operador-1');
  while (screen.queryByRole('button', { name: 'Siguiente' })) {
    await llenarPartesObligatoriasVisibles();
    await pulsar(screen.getByRole('button', { name: 'Siguiente' }));
  }
}

function seccion(nombre: string) {
  return within(screen.getByRole('group', { name: nombre }));
}

function avisosDeCamposIncompletos() {
  return mockToast.error.mock.calls.filter(([t]) => t === 'Campos incompletos');
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCreateCase.mockResolvedValue({ success: true, data: { id: 'caso-1' } });
  mockUploadCaseDocuments.mockResolvedValue({ success: true });
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe.each<[Tipo, string, string, string]>([
  ['CONCILIATION', 'Cláusulas del Acuerdo', 'Agregar', 'concClausulasAcuerdo'],
  [
    'SUPPORT_AGREEMENT',
    'Cláusulas del acuerdo',
    'Agregar cláusula',
    'apoyoClausulas',
  ],
])('%s: cláusula agregada sin número', (tipo, grupo, botonAgregar, campo) => {
  it('no crea, marca el número, lo nombra en el aviso y crea al completarlo', async () => {
    await hastaLaUltimaPestana(tipo);

    await pulsar(seccion(grupo).getByRole('button', { name: botonAgregar }));
    await escribir(
      screen.getByRole('textbox', { name: 'Texto de la cláusula 1' }),
      'PRUEBA texto de la cláusula',
    );

    await pulsar(screen.getByRole('button', { name: 'Crear Caso' }));

    const numero = screen.getByRole('textbox', {
      name: 'Número de la cláusula 1',
    });
    await waitFor(() => expect(numero).toHaveAttribute('aria-invalid', 'true'));
    expect(mockCreateCase).not.toHaveBeenCalled();
    expect(screen.getByText('Número requerido')).toBeInTheDocument();
    expect(numero).toHaveAttribute(
      'aria-describedby',
      `${campo}.0.NUMERO_CLAUSULA-error`,
    );
    // El texto sí está: no se marca.
    expect(
      screen.getByRole('textbox', { name: 'Texto de la cláusula 1' }),
    ).not.toHaveAttribute('aria-invalid');

    // El aviso dice qué falta, no el genérico.
    expect(avisosDeCamposIncompletos()).toHaveLength(1);
    const [, { description }] = avisosDeCamposIncompletos()[0];
    expect(description).toMatch(/cláusula.*número y texto/i);
    expect(mockToast.error).not.toHaveBeenCalledWith(
      expect.stringContaining('Por favor complete todos los campos'),
    );

    // Y el foco queda en el campo que falta.
    await waitFor(() => expect(numero).toHaveFocus());

    // Con el número, crea y envía la cláusula completa.
    await escribir(numero, 'PRIMERA');
    await pulsar(screen.getByRole('button', { name: 'Crear Caso' }));
    await waitFor(() => expect(mockCreateCase).toHaveBeenCalledTimes(1));
    expect(mockCreateCase.mock.calls[0][0][campo]).toEqual([
      {
        NUMERO_CLAUSULA: 'PRIMERA',
        TEXTO_CLAUSULA: 'PRUEBA texto de la cláusula',
      },
    ]);
  });
});

describe('CONCILIATION: otras filas y fechas', () => {
  it('un menor agregado sin nombre se marca y se nombra en el aviso', async () => {
    await hastaLaUltimaPestana('CONCILIATION');

    await pulsar(
      seccion('Menores de edad — Alimentos').getByRole('button', {
        name: 'Agregar',
      }),
    );
    await pulsar(screen.getByRole('button', { name: 'Crear Caso' }));

    const menor = seccion('Menores de edad — Alimentos').getByRole('textbox');
    await waitFor(() => expect(menor).toHaveAttribute('aria-invalid', 'true'));
    expect(mockCreateCase).not.toHaveBeenCalled();
    expect(screen.getByText('Nombre requerido')).toBeInTheDocument();
    const [, { description }] = avisosDeCamposIncompletos()[0];
    expect(description).toContain('Menores (alimentos)');
  });

  it('una fecha de solicitud futura se marca con su mensaje', async () => {
    await hastaLaUltimaPestana('CONCILIATION');

    const fecha = screen.getByLabelText('Fecha de solicitud');
    await escribir(fecha, '2999-01-01');
    await pulsar(screen.getByRole('button', { name: 'Crear Caso' }));

    await waitFor(() => expect(fecha).toHaveAttribute('aria-invalid', 'true'));
    expect(mockCreateCase).not.toHaveBeenCalled();
    expect(
      screen.getByText('La fecha no puede ser futura'),
    ).toBeInTheDocument();
    expect(fecha).toHaveAttribute(
      'aria-describedby',
      'concFechaSolicitud-error',
    );
  });
});
