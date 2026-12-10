/**
 * Numeración automática de casos con reintento ante choques (C7).
 *
 * El mock de Prisma no tiene índice único: el choque se simula haciendo que
 * `crear` lance el P2002 que lanzaría Postgres.
 */

jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: require('../../__mocks__/prisma').default,
}));

import { Prisma } from '@prisma/client';

import mockPrisma, { resetAllMocks } from '../../__mocks__/prisma';
import {
  MAX_INTENTOS_NUMERACION,
  conNumeroDeCasoLibre,
  esChoqueDeNumeroDeCaso,
  prefijoDeCaso,
  siguienteNumeroDeCaso,
} from '@/features/case/numeracion';

const choque = (target: unknown) =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target },
  });

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
});

describe('prefijoDeCaso', () => {
  it.each([
    ['INSOLVENCY', 'INSOL'],
    ['CONCILIATION', 'CONC'],
    ['SUPPORT_AGREEMENT', 'APOYO'],
    [undefined, 'INSOL'],
  ])('%s → %s', (tipo, prefijo) => {
    expect(prefijoDeCaso(tipo)).toBe(prefijo);
  });
});

describe('siguienteNumeroDeCaso', () => {
  it('suma uno al último del mismo prefijo, con seis cifras', async () => {
    mockPrisma.case.findFirst.mockResolvedValue({ caseNumber: 'CONC-000041' });
    await expect(siguienteNumeroDeCaso('t-1', 'CONC')).resolves.toBe(
      'CONC-000042',
    );
  });

  it('sin casos previos empieza en 1', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(null);
    await expect(siguienteNumeroDeCaso('t-1', 'INSOL')).resolves.toBe(
      'INSOL-000001',
    );
  });

  it('busca en el centro y cuenta los casos de la papelera', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(null);
    await siguienteNumeroDeCaso('t-1', 'APOYO');
    const { where } = (mockPrisma.case.findFirst as jest.Mock).mock.calls[0][0];
    expect(where.tenantId).toBe('t-1');
    expect(where.caseNumber).toEqual({ startsWith: 'APOYO-' });
    // `incluyendoPapelera` nombra `deletedAt`, así la extensión no filtra.
    expect(Object.prototype.hasOwnProperty.call(where, 'deletedAt')).toBe(true);
  });
});

describe('esChoqueDeNumeroDeCaso', () => {
  it('reconoce el índice del número por campos o por nombre', () => {
    expect(esChoqueDeNumeroDeCaso(choque(['caseNumber', 'tenantId']))).toBe(
      true,
    );
    expect(esChoqueDeNumeroDeCaso(choque('Case_caseNumber_tenantId_key'))).toBe(
      true,
    );
  });

  it('no confunde otros índices únicos ni otros errores', () => {
    expect(esChoqueDeNumeroDeCaso(choque(['email', 'tenantId']))).toBe(false);
    expect(esChoqueDeNumeroDeCaso(new Error('otro'))).toBe(false);
  });
});

describe('conNumeroDeCasoLibre', () => {
  it('si otra alta se llevó el número, recalcula y reintenta', async () => {
    mockPrisma.case.findFirst
      .mockResolvedValueOnce({ caseNumber: 'INSOL-000007' })
      // La otra alta ya escribió el 8.
      .mockResolvedValueOnce({ caseNumber: 'INSOL-000008' });
    const crear = jest
      .fn()
      .mockRejectedValueOnce(choque(['caseNumber', 'tenantId']))
      .mockResolvedValueOnce({ id: 'case-nuevo' });

    const r = await conNumeroDeCasoLibre({
      tenantId: 't-1',
      tipo: 'INSOLVENCY',
      crear,
    });

    expect(crear.mock.calls.map((c) => c[0])).toEqual([
      'INSOL-000008',
      'INSOL-000009',
    ]);
    expect(r).toEqual({
      resultado: { id: 'case-nuevo' },
      numero: 'INSOL-000009',
    });
  });

  it('un número escrito a mano se usa una vez y su choque sube', async () => {
    const crear = jest.fn().mockRejectedValue(choque(['caseNumber']));

    await expect(
      conNumeroDeCasoLibre({
        tenantId: 't-1',
        tipo: 'INSOLVENCY',
        numeroManual: 'INSOL-000003',
        crear,
      }),
    ).rejects.toThrow('Unique constraint failed');
    expect(crear).toHaveBeenCalledTimes(1);
    expect(mockPrisma.case.findFirst).not.toHaveBeenCalled();
  });

  it('otro error no se reintenta', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(null);
    const crear = jest
      .fn()
      .mockRejectedValue(new Error('Deudor no encontrado'));

    await expect(
      conNumeroDeCasoLibre({ tenantId: 't-1', tipo: 'CONCILIATION', crear }),
    ).rejects.toThrow('Deudor no encontrado');
    expect(crear).toHaveBeenCalledTimes(1);
  });

  it('se rinde después del máximo de intentos', async () => {
    mockPrisma.case.findFirst.mockResolvedValue(null);
    const crear = jest.fn().mockRejectedValue(choque(['caseNumber']));

    await expect(
      conNumeroDeCasoLibre({ tenantId: 't-1', tipo: 'INSOLVENCY', crear }),
    ).rejects.toThrow('Unique constraint failed');
    expect(crear).toHaveBeenCalledTimes(MAX_INTENTOS_NUMERACION);
  });
});
