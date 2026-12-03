/**
 * @jest-environment jsdom
 */

/**
 * Alta de usuario: los seis campos obligatorios se marcan y muestran su error,
 * y el aviso de correo no enviado llega a quien crea la cuenta.
 *
 * `createUserSchema` exige nombre, correo, teléfono, tarjeta profesional,
 * dirección y rol, pero la pantalla marcaba con `*` solo tres y no pintaba el
 * error de los otros: guardar con el teléfono vacío no hacía nada visible.
 */

import React from 'react';
import {
  render,
  screen,
  fireEvent,
  act,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom';

const mockToast = { success: jest.fn(), error: jest.fn(), warning: jest.fn() };
jest.mock('sonner', () => ({ toast: mockToast }));

const mockCreateUser = jest.fn();
jest.mock('@/features/user/actions', () => ({
  createUser: (...a: unknown[]) => mockCreateUser(...a),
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
    }) => (open ? <div>{children}</div> : null),
    DialogContent: Pass,
    DialogHeader: Pass,
    DialogFooter: Pass,
    DialogTitle: Pass,
    DialogDescription: Pass,
    DialogClose: Pass,
  };
});

// El Select de Radix no se deja manejar en jsdom: uno nativo con la misma API.
jest.mock('@/components/ui/select', () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value?: string;
    onValueChange: (v: string) => void;
    children: React.ReactNode;
  }) => (
    <select
      aria-label="Rol"
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    >
      <option value="">Seleccionar rol</option>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  SelectItem: ({
    value,
    children,
  }: {
    value: string;
    children: React.ReactNode;
  }) => <option value={value}>{children}</option>,
}));

import { CreateUserDialog } from '@/app/users/components/create-user-dialog';
import type { Role } from '@/features/role/schemas';

const ROLES = [
  {
    id: 'rol-1',
    name: 'Abogado',
    description: '',
    color: '',
    permissions: [],
  },
] as unknown as Role[];

const OBLIGATORIOS: Array<[string, string]> = [
  ['name', 'El nombre es requerido'],
  ['email', 'Email inválido'],
  ['phone', 'El teléfono es requerido'],
  ['professionalCard', 'La tarjeta profesional es requerida'],
  ['address', 'La dirección es requerida'],
];

function abrir() {
  render(<CreateUserDialog roles={ROLES} open onOpenChange={() => {}} />);
}

async function crear() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Crear Usuario/ }));
  });
}

async function llenarTodo() {
  const valores: Record<string, string> = {
    name: 'Laura Gómez',
    email: 'laura@armonia.test',
    phone: '3001234567',
    professionalCard: '123.456',
    address: 'Calle 1 # 2-3',
  };
  await act(async () => {
    for (const [id, valor] of Object.entries(valores)) {
      fireEvent.change(document.getElementById(id)!, {
        target: { value: valor },
      });
    }
    fireEvent.change(screen.getByLabelText('Rol'), {
      target: { value: 'rol-1' },
    });
  });
}

beforeEach(() => jest.clearAllMocks());

describe('Crear Nuevo Usuario', () => {
  it('marca con * los seis campos obligatorios', () => {
    abrir();
    for (const id of [...OBLIGATORIOS.map(([c]) => c), 'role']) {
      const label = document.querySelector(`label[for="${id}"]`);
      expect(label?.textContent).toMatch(/\*\s*$/);
    }
  });

  it('guardar vacío muestra el error de cada campo obligatorio', async () => {
    abrir();
    await crear();

    await waitFor(() => {
      for (const [, mensaje] of OBLIGATORIOS) {
        expect(screen.getByText(mensaje)).toBeInTheDocument();
      }
      expect(screen.getByText('El rol es requerido')).toBeInTheDocument();
    });
    expect(mockCreateUser).not.toHaveBeenCalled();
  });

  it('si el correo de activación no salió, avisa con qué hacer', async () => {
    mockCreateUser.mockResolvedValue({
      success: true,
      data: { name: 'Laura Gómez' },
      aviso: 'No se pudo enviar el correo de activación a laura@armonia.test.',
    });
    abrir();
    await llenarTodo();
    await crear();

    await waitFor(() => expect(mockToast.warning).toHaveBeenCalledTimes(1));
    const [titulo, opciones] = mockToast.warning.mock.calls[0];
    expect(titulo).toContain('Laura Gómez');
    expect(opciones.description).toContain('laura@armonia.test');
    expect(mockToast.success).not.toHaveBeenCalled();
  });

  it('si el correo salió, confirma sin aviso', async () => {
    mockCreateUser.mockResolvedValue({
      success: true,
      data: { name: 'Laura Gómez' },
    });
    abrir();
    await llenarTodo();
    await crear();

    await waitFor(() => expect(mockToast.success).toHaveBeenCalledTimes(1));
    expect(mockToast.warning).not.toHaveBeenCalled();
    expect(mockToast.success.mock.calls[0][1].description).toMatch(
      /enlace para crear su contraseña/,
    );
  });
});
