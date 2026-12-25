/**
 * @jest-environment jsdom
 */

/**
 * Diálogo «Reenviar enlace de activación» (users-table.tsx).
 */
import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom';

const mockReenviar = jest.fn();
jest.mock('@/features/user/actions', () => ({
  reenviarEnlaceDeActivacion: (...args: unknown[]) => mockReenviar(...args),
}));
jest.mock('sonner', () => ({
  toast: { error: jest.fn(), success: jest.fn() },
}));

import { ReenviarActivacionDialog } from '@/app/users/components/reenviar-activacion-dialog';
import type { User } from '@/features/user/schemas';

const USUARIO = {
  id: 'laura',
  name: 'Laura Gómez',
  email: 'laura@armonia.test',
} as User;

const ENLACE = 'https://app.test/reset-password?token=abc&db=armonia';

beforeEach(() => jest.clearAllMocks());

function abrir(open = true) {
  return render(
    <ReenviarActivacionDialog
      user={USUARIO}
      open={open}
      onOpenChange={() => {}}
    />,
  );
}

it('no genera nada hasta que se confirma', () => {
  abrir();
  expect(
    screen.getByText(/El enlace anterior deja de funcionar/),
  ).toBeInTheDocument();
  expect(mockReenviar).not.toHaveBeenCalled();
});

it('al confirmar muestra el enlace para copiar y si salió el correo', async () => {
  mockReenviar.mockResolvedValue({
    success: true,
    data: { enlace: ENLACE, correoEnviado: true, email: USUARIO.email },
  });
  abrir();

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Generar y enviar/ }));
  });

  expect(mockReenviar).toHaveBeenCalledWith('laura');
  await waitFor(() =>
    expect(screen.getByLabelText('Enlace de activación')).toHaveValue(ENLACE),
  );
  expect(screen.getByRole('status')).toHaveTextContent(USUARIO.email);
  expect(
    screen.getByRole('button', { name: 'Copiar enlace de activación' }),
  ).toBeInTheDocument();
});

it('si el correo no salió lo dice y deja el enlace', async () => {
  mockReenviar.mockResolvedValue({
    success: true,
    data: { enlace: ENLACE, correoEnviado: false, email: USUARIO.email },
  });
  abrir();

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Generar y enviar/ }));
  });

  await waitFor(() =>
    expect(screen.getByRole('alert')).toHaveTextContent(
      /No se pudo enviar el correo/,
    ),
  );
  expect(screen.getByLabelText('Enlace de activación')).toHaveValue(ENLACE);
});

it('al cerrar y volver a abrir no muestra el enlace anterior', async () => {
  mockReenviar.mockResolvedValue({
    success: true,
    data: { enlace: ENLACE, correoEnviado: true, email: USUARIO.email },
  });
  const { rerender } = abrir();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Generar y enviar/ }));
  });
  await waitFor(() => screen.getByLabelText('Enlace de activación'));

  rerender(
    <ReenviarActivacionDialog
      user={USUARIO}
      open={false}
      onOpenChange={() => {}}
    />,
  );
  rerender(
    <ReenviarActivacionDialog user={USUARIO} open onOpenChange={() => {}} />,
  );

  expect(
    screen.queryByLabelText('Enlace de activación'),
  ).not.toBeInTheDocument();
});
