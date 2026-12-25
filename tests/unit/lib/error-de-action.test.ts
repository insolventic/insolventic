/**
 * `registrarErrorDeAction`: lo esperado (permiso, validación) no sube a
 * Sentry como fallo; lo demás sí.
 */
const mockError = jest.fn();
const mockInfo = jest.fn();
jest.mock('@/lib/logger', () => ({
  logger: {
    error: (...a: unknown[]) => mockError(...a),
    info: (...a: unknown[]) => mockInfo(...a),
  },
}));

import { z } from 'zod';

import { esErrorEsperado, registrarErrorDeAction } from '@/lib/error-de-action';

beforeEach(() => jest.clearAllMocks());

const errorDeZod = () => {
  const r = z.object({ a: z.string() }).safeParse({});
  if (r.success) throw new Error('debía fallar');
  return r.error;
};

describe('esErrorEsperado', () => {
  it.each([
    ['falta de permiso', new Error('No tiene permisos para: Ver acreedores')],
    [
      'falta de permiso (tú)',
      new Error('No tienes permiso para cambiar la fase'),
    ],
    ['validación', errorDeZod()],
  ])('%s → esperado', (_, error) => {
    expect(esErrorEsperado(error)).toBe(true);
  });

  it.each([
    ['error de base', new Error('Connection refused')],
    [
      'mensaje que menciona permisos en medio',
      new Error('Fallo al leer permisos'),
    ],
    ['no es Error', 'texto'],
  ])('%s → fallo', (_, error) => {
    expect(esErrorEsperado(error)).toBe(false);
  });
});

describe('registrarErrorDeAction', () => {
  it('un fallo va a logger.error con su contexto', () => {
    const error = new Error('Connection refused');
    registrarErrorDeAction('Error fetching roles', error, {
      action: 'get-all-roles',
    });
    expect(mockError).toHaveBeenCalledWith('Error fetching roles', error, {
      action: 'get-all-roles',
    });
    expect(mockInfo).not.toHaveBeenCalled();
  });

  it('una falta de permiso va a info, sin el error', () => {
    registrarErrorDeAction(
      'Error fetching roles',
      new Error('No tiene permisos para: Ver roles'),
      { action: 'get-all-roles' },
    );
    expect(mockError).not.toHaveBeenCalled();
    expect(mockInfo).toHaveBeenCalledWith('Error fetching roles', {
      action: 'get-all-roles',
      motivo: 'permiso',
    });
  });

  it('una validación va a info', () => {
    registrarErrorDeAction('Error creating contact', errorDeZod(), {
      action: 'create-contact',
    });
    expect(mockInfo.mock.calls[0][1]).toMatchObject({ motivo: 'validacion' });
  });
});
