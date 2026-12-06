/**
 * @jest-environment jsdom
 */

/**
 * Un caso de Conciliación o de Acuerdo de apoyo se guarda desde la edición, y
 * si algo falta, «Guardar Cambios» lo dice.
 *
 * Revisión general 2026-12-05, 🟠-15, encontrado en el QA del Preview de la
 * 1.0.0: «Guardar Cambios» no hacía nada en un caso de conciliación o de
 * apoyo. No había aviso, ningún campo se marcaba y el diálogo quedaba
 * abierto. `updateCaseSchema` exigía `creditors >= 1`, una regla de
 * insolvencia, y esos casos tienen 0 acreedores. Además la edición no tenía
 * `onInvalid`, así que el error no se veía en ninguna parte.
 *
 * Mocks como en `edit-case-dialog-documentos.test.tsx`.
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

const mockToast = {
  success: jest.fn(),
  error: jest.fn(),
  warning: jest.fn(),
  info: jest.fn(),
};
jest.mock('sonner', () => ({ toast: mockToast }));

const mockUpdateCase = jest.fn();
const mockGetCaseById = jest.fn();
jest.mock('@/features/case/actions', () => ({
  updateCase: (...a: unknown[]) => mockUpdateCase(...a),
  getCaseById: (...a: unknown[]) => mockGetCaseById(...a),
}));
const mockUploadCaseDocument = jest.fn();
jest.mock('@/features/document/actions', () => ({
  uploadCaseDocument: (...a: unknown[]) => mockUploadCaseDocument(...a),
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
    DialogContent: Pass,
    DialogHeader: Pass,
    DialogFooter: Pass,
    DialogTitle: ({ children }: { children?: React.ReactNode }) => (
      <h2>{children}</h2>
    ),
    DialogDescription: Pass,
    DialogClose: Pass,
  };
});

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
global.ResizeObserver = ResizeObserverMock;
Element.prototype.hasPointerCapture = () => false;
Element.prototype.setPointerCapture = () => {};
Element.prototype.releasePointerCapture = () => {};
Element.prototype.scrollTo = function scrollTo() {};

import { EditCaseDialog } from '@/app/cases/components/edit-case-dialog';
import type { CaseListItem } from '@/features/case/schemas';

type Tipo = 'Conciliación' | 'Acuerdo de Apoyo';

function casoDe(tipo: Tipo) {
  const lista = {
    id: 'caso-1',
    debtorId: 'deudor-1',
    debtorName: 'Ana Martínez López',
    type: tipo,
    totalDebt: 0,
    // Un caso de conciliación o de apoyo no tiene acreedores.
    creditors: 0,
    operatorId: 'operador-1',
    causes: [],
  } as unknown as CaseListItem;
  const completo = {
    ...lista,
    version: 1,
    debts: [],
    assets: [],
    libranzas: [],
    suspendedServices: [],
    dependents: [],
    legalProcesses: [],
    apoderados: [],
    monthlyIncome: 0,
    monthlyExpenses: 0,
  };
  return { lista, completo };
}

async function abrir(tipo: Tipo) {
  const { lista, completo } = casoDe(tipo);
  mockGetCaseById.mockResolvedValue({ success: true, data: completo });
  const onOpenChange = jest.fn();
  render(
    <EditCaseDialog
      open
      onOpenChange={onOpenChange}
      case={lista}
      onCaseUpdated={() => {}}
    />,
  );
  // Las pestañas del tipo aparecen cuando termina de cargar el caso.
  await screen.findByRole('tab', { name: '2. Partes' });
  return { onOpenChange };
}

async function guardar() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Guardar Cambios' }));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUpdateCase.mockResolvedValue({ success: true });
  mockUploadCaseDocument.mockResolvedValue({ success: true });
});

describe.each<[Tipo, string]>([
  ['Conciliación', 'CONCILIATION'],
  ['Acuerdo de Apoyo', 'SUPPORT_AGREEMENT'],
])('EditCaseDialog — %s sin acreedores', (tipo, tipoEnvio) => {
  it('«Guardar Cambios» guarda y cierra', async () => {
    const { onOpenChange } = await abrir(tipo);

    await guardar();

    await waitFor(() => expect(mockUpdateCase).toHaveBeenCalledTimes(1));
    expect(mockUpdateCase.mock.calls[0][0]).toEqual(
      expect.objectContaining({ type: tipoEnvio, creditors: 0 }),
    );
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(mockToast.success).toHaveBeenCalledWith(
      'Caso actualizado exitosamente',
    );
    expect(mockToast.error).not.toHaveBeenCalled();
  });
});

describe('EditCaseDialog — un error de validación se avisa', () => {
  it('una cláusula sin número no guarda y el aviso dice qué falta', async () => {
    const { onOpenChange } = await abrir('Conciliación');
    await act(async () => {
      fireEvent.mouseDown(
        screen.getByRole('tab', { name: '3. Conciliación' }),
        { button: 0 },
      );
    });
    const clausulas = within(
      await screen.findByRole('group', { name: 'Cláusulas del Acuerdo' }),
    );
    await act(async () => {
      fireEvent.click(clausulas.getByRole('button', { name: 'Agregar' }));
    });
    await act(async () => {
      fireEvent.change(
        screen.getByRole('textbox', { name: 'Texto de la cláusula 1' }),
        { target: { value: 'PRUEBA texto' } },
      );
    });

    await guardar();

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        'Campos incompletos',
        expect.objectContaining({
          description: expect.stringContaining(
            'Cláusulas del acuerdo: cada cláusula agregada necesita número y texto',
          ),
        }),
      ),
    );
    expect(mockUpdateCase).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(
      screen.getByRole('textbox', { name: 'Número de la cláusula 1' }),
    ).toHaveAttribute('aria-invalid', 'true');
  });
});
