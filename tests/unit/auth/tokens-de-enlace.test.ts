/**
 * Enlaces por correo (activación y recuperación de contraseña):
 * huella en la base, un solo enlace vigente por cuenta, consumo atómico, y
 * los enlaces viejos en claro siguen sirviendo hasta que vencen.
 */
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: require('../../__mocks__/prisma').default,
}));

import mockPrisma, { resetAllMocks } from '../../__mocks__/prisma';
import {
  buscarTokenDeEnlace,
  consumirTokenDeEnlace,
  emitirTokenDeEnlace,
  enlaceDeNuevaContrasena,
  huellaDeToken,
  purgarTokensDeEnlaceVencidos,
  vencimientoDeActivacion,
} from '@/features/auth/tokens-de-enlace';

const VENCE = new Date('2026-12-11T00:00:00Z');

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
});

describe('emitirTokenDeEnlace', () => {
  it('guarda la huella, no el token, y devuelve el token', async () => {
    const token = await emitirTokenDeEnlace({
      email: 'ana@centro.test',
      tenantId: 't-1',
      expiresAt: VENCE,
    });

    const { data } = (mockPrisma.passwordResetToken.create as jest.Mock).mock
      .calls[0][0];
    expect(data.token).toBe(huellaDeToken(token));
    expect(data.token).not.toBe(token);
    expect(data).toMatchObject({
      email: 'ana@centro.test',
      tenantId: 't-1',
      expiresAt: VENCE,
    });
    // 32 bytes aleatorios en base64url.
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('anula los enlaces anteriores sin usar de la misma cuenta, antes de crear', async () => {
    await emitirTokenDeEnlace({
      email: 'ana@centro.test',
      tenantId: 't-1',
      expiresAt: VENCE,
    });

    expect(mockPrisma.passwordResetToken.updateMany).toHaveBeenCalledWith({
      where: { email: 'ana@centro.test', tenantId: 't-1', used: false },
      data: { used: true },
    });
    const anular = (mockPrisma.passwordResetToken.updateMany as jest.Mock).mock
      .invocationCallOrder[0];
    const crear = (mockPrisma.passwordResetToken.create as jest.Mock).mock
      .invocationCallOrder[0];
    expect(anular).toBeLessThan(crear);
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('dos emisiones dan tokens distintos', async () => {
    const datos = { email: 'a@b.test', tenantId: 't', expiresAt: VENCE };
    expect(await emitirTokenDeEnlace(datos)).not.toBe(
      await emitirTokenDeEnlace(datos),
    );
  });
});

describe('buscarTokenDeEnlace', () => {
  const FILA = { id: 'fila-1' };

  it('busca por la huella', async () => {
    mockPrisma.passwordResetToken.findUnique.mockResolvedValueOnce(FILA);

    await expect(buscarTokenDeEnlace('abc')).resolves.toBe(FILA);
    expect(mockPrisma.passwordResetToken.findUnique).toHaveBeenCalledWith({
      where: { token: huellaDeToken('abc') },
    });
  });

  it('un enlace viejo (UUID en claro) se sigue encontrando', async () => {
    const uuid = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    mockPrisma.passwordResetToken.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(FILA);

    await expect(buscarTokenDeEnlace(uuid)).resolves.toBe(FILA);
    expect(mockPrisma.passwordResetToken.findUnique).toHaveBeenLastCalledWith({
      where: { token: uuid },
    });
  });

  it('la huella copiada de la base no sirve como token', async () => {
    mockPrisma.passwordResetToken.findUnique.mockResolvedValue(null);

    await expect(
      buscarTokenDeEnlace(huellaDeToken('token-real')),
    ).resolves.toBeNull();
    // Solo la búsqueda por huella: no hay búsqueda en claro.
    expect(mockPrisma.passwordResetToken.findUnique).toHaveBeenCalledTimes(1);
  });
});

describe('consumirTokenDeEnlace', () => {
  it('lo marca usado solo si sigue sin usar y sin vencer', async () => {
    mockPrisma.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });

    await expect(consumirTokenDeEnlace('fila-1')).resolves.toBe(true);
    expect(mockPrisma.passwordResetToken.updateMany).toHaveBeenCalledWith({
      where: { id: 'fila-1', used: false, expiresAt: { gt: expect.any(Date) } },
      data: { used: true },
    });
  });

  it('si otro envío lo usó primero, devuelve false', async () => {
    mockPrisma.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });
    await expect(consumirTokenDeEnlace('fila-1')).resolves.toBe(false);
  });
});

describe('enlaces', () => {
  it('la activación dura 48 horas', () => {
    const desde = new Date('2026-12-09T12:00:00Z');
    expect(vencimientoDeActivacion(desde).toISOString()).toBe(
      '2026-12-11T12:00:00.000Z',
    );
  });

  it('el enlace lleva el token y el slug del centro, escapados', () => {
    const anterior = process.env.APP_URL;
    process.env.APP_URL = 'https://app.test';
    try {
      expect(enlaceDeNuevaContrasena('a-b_c', 'armonia')).toBe(
        'https://app.test/reset-password?token=a-b_c&db=armonia',
      );
    } finally {
      process.env.APP_URL = anterior;
    }
  });
});

describe('purgarTokensDeEnlaceVencidos', () => {
  const AHORA = new Date('2026-12-20T12:00:00Z');

  it('borra solo los del centro vencidos hace más de 7 días, usados o no', async () => {
    (mockPrisma.passwordResetToken.deleteMany as jest.Mock).mockResolvedValue({
      count: 3,
    });

    const borrados = await purgarTokensDeEnlaceVencidos({
      tenantId: 'centro-1',
      ahora: AHORA,
    });

    expect(borrados).toBe(3);
    expect(mockPrisma.passwordResetToken.deleteMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'centro-1',
        expiresAt: { lt: new Date('2026-12-13T12:00:00Z') },
      },
    });
  });

  it('no filtra por `used`: un enlace usado y vencido tampoco se conserva', async () => {
    await purgarTokensDeEnlaceVencidos({ tenantId: 'centro-1', ahora: AHORA });
    const { where } = (mockPrisma.passwordResetToken.deleteMany as jest.Mock)
      .mock.calls[0][0];
    expect(where).not.toHaveProperty('used');
  });
});
