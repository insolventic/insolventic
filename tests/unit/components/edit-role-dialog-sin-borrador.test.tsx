/**
 * @jest-environment jsdom
 */

/**
 * M-3 (revisión 2026-11-28): la edición de un rol no restaura borradores.
 *
 * Los otros diálogos de edición descartan el borrador si el registro cambió
 * después de guardarlo (`versionEntidad`). `Role` no tiene versión ni fecha de
 * modificación, así que un borrador viejo se restauraría sobre un rol que otra
 * persona cambió, y guardarlo revertiría ese cambio en silencio. Por eso la
 * edición de roles no ofrece ni guarda borrador.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('sonner', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}));
jest.mock('@/features/role/actions', () => ({
  updateRole: jest.fn(),
}));
jest.mock('@/features/permission/actions', () => ({
  getAllPermissions: jest.fn().mockResolvedValue({ success: true, data: [] }),
}));
// Si el diálogo usara el borrador, esta sesión le daría la identidad para
// encontrar el que se siembra abajo.
const ANA = { id: 'u-ana', tenantId: 't-armonia' };
jest.mock('@/features/auth/actions', () => ({
  validateSession: jest.fn().mockResolvedValue({ valid: true, user: ANA }),
}));

// Dialog sin portal ni animaciones: solo renderiza si open=true.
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

import { EditRoleDialog } from '@/app/users/components/edit-role-dialog';
import { DEBOUNCE_BORRADOR_MS } from '@/hooks/use-borrador-formulario';
import { guardarBorrador, PREFIJO_BORRADOR } from '@/lib/borradores';
import type { Role } from '@/features/role/schemas';

const IDENTIDAD = { userId: ANA.id, tenantId: ANA.tenantId };

/** El rol tal como está hoy: otra persona lo renombró después del borrador. */
const ROL_ACTUAL = {
  id: 'rol-1',
  name: 'Coordinación general',
  description: 'Coordina casos y audiencias',
  permissions: ['Ver casos'],
  color: 'bg-muted text-foreground',
  users: [],
} as unknown as Role;

const borradoresGuardados = () =>
  Object.keys(localStorage).filter((k) => k.startsWith(PREFIJO_BORRADOR));

async function montar() {
  render(<EditRoleDialog role={ROL_ACTUAL} open onOpenChange={() => {}} />);
  // Deja correr la identidad, la lectura de permisos y los efectos de apertura.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  localStorage.clear();
});

describe('EditRoleDialog — sin borrador (M-3)', () => {
  it('no restaura ni ofrece un borrador guardado antes de que el rol cambiara', async () => {
    // Un borrador de una versión anterior del diálogo, sobre el rol viejo.
    guardarBorrador(localStorage, IDENTIDAD, 'rol-edicion', 'rol-1', 1, {
      name: 'Coordinador',
      description: 'Versión vieja',
      permissions: ['Ver casos', 'Eliminar casos definitivamente'],
      color: 'bg-muted text-foreground',
    });

    await montar();

    expect(screen.getByLabelText('Nombre del Rol *')).toHaveValue(
      'Coordinación general',
    );
    expect(screen.getByLabelText('Descripción')).toHaveValue(
      'Coordina casos y audiencias',
    );
    expect(screen.queryByText(/borrador sin guardar/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Restaurar/ }),
    ).not.toBeInTheDocument();
  });

  it('editar el rol no guarda un borrador en el navegador', async () => {
    jest.useFakeTimers();
    try {
      await montar();
      fireEvent.change(screen.getByLabelText('Nombre del Rol *'), {
        target: { value: 'Coordinación regional' },
      });
      act(() => {
        jest.advanceTimersByTime(DEBOUNCE_BORRADOR_MS * 3);
      });
      expect(borradoresGuardados()).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });
});
