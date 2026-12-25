/**
 * Permiso propio para cambiar de fase (N-A1-14 del diagnóstico).
 *
 * El cambio de fase genera documentos y deja rastro en el expediente; antes
 * lo controlaba "Editar casos". Se prueba:
 *  - que `updateCasePhase` exige el permiso nuevo y no el de edición;
 *  - que la migración preserva el comportamiento (todo rol con "Editar casos"
 *    lo recibe) y es idempotente;
 *  - que el seed lo da a los mismos roles que tienen "Editar casos".
 */

process.env.JWT_SECRET = 'test-secret-key-for-unit-tests-only';

import fs from 'fs';
import path from 'path';

jest.mock('next/headers', () => require('../../__mocks__/next-headers'));
jest.mock('next/cache', () => require('../../__mocks__/next-cache'));
jest.mock('next/navigation', () => require('../../__mocks__/next-navigation'));

import mockPrisma, { resetAllMocks } from '../../__mocks__/prisma';
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: require('../../__mocks__/prisma').default,
}));

const mockAuthenticateUser = jest.fn();
jest.mock('@/features/auth/actions', () => ({
  authenticateUser: (...args: unknown[]) => mockAuthenticateUser(...args),
}));
jest.mock('@/features/document/generate-documents', () => ({
  generateDocumentsForNewCase: jest.fn().mockResolvedValue(undefined),
  generateDocumentsForAdmission: jest.fn().mockResolvedValue([]),
  generateDocumentsForAgreement: jest.fn().mockResolvedValue([]),
  generateDocumentsForFailure: jest.fn().mockResolvedValue([]),
}));
jest.mock('@/features/notification/actions', () => ({
  createNotificationForAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/audit-log/registro', () => ({
  createAuditLog: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/payment/actions', () => ({
  generatePaymentSchedule: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('@/features/document/case-folder', () => ({
  resolveCaseFolder: jest.fn().mockResolvedValue('drive-folder-1'),
}));

import { P, MODULES } from '@/lib/permissions';
import { updateCasePhase } from '@/features/case/actions';
import { TENANT, ADMIN_USER } from '../../helpers/fixtures';

const RAIZ = path.resolve(__dirname, '../../..');
const leer = (rel: string) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const MIGRACION = leer(
  'src/prisma/migrations/20261209000000_permiso_cambiar_fase/migration.sql',
);

function conPermisos(permissions: string[]) {
  mockAuthenticateUser.mockResolvedValue({
    user: { ...ADMIN_USER, permissions },
    tenantId: TENANT.id,
  });
}

const CASO = {
  id: 'case-1',
  phase: 'Inicial',
  caseNumber: 'INSOL-000001',
  debtorName: 'Juan Pérez',
  driveFolderId: 'drive-folder-1',
};

describe('updateCasePhase exige "Cambiar fase de casos"', () => {
  beforeEach(() => {
    resetAllMocks();
    jest.clearAllMocks();
    mockPrisma.case.findUnique.mockResolvedValue(CASO);
    mockPrisma.case.updateMany.mockResolvedValue({ count: 1 });
  });

  it('con "Editar casos" pero sin el permiso nuevo, se rechaza sin leer ni escribir', async () => {
    conPermisos([P.VER_CASOS, P.VER_TODOS_CASOS, P.EDITAR_CASOS]);

    const result = await updateCasePhase({
      caseId: 'case-1',
      newPhase: 'Admisión',
    });

    expect(result).toEqual({
      success: false,
      error: 'No tienes permiso para cambiar la fase de los casos',
    });
    expect(mockPrisma.case.findUnique).not.toHaveBeenCalled();
    expect(mockPrisma.case.update).not.toHaveBeenCalled();
    expect(mockPrisma.case.updateMany).not.toHaveBeenCalled();
  });

  it('con el permiso nuevo y sin "Editar casos", la transición pasa', async () => {
    conPermisos([P.VER_CASOS, P.VER_TODOS_CASOS, P.CAMBIAR_FASE_CASOS]);

    const result = await updateCasePhase({
      caseId: 'case-1',
      newPhase: 'Admisión',
    });

    expect(result.success).toBe(true);
  });

  it('el permiso aparece en el módulo de casos (editor de roles)', () => {
    expect(MODULES.cases.permissions).toContain(P.CAMBIAR_FASE_CASOS);
  });
});

describe('migración 20261209000000_permiso_cambiar_fase', () => {
  it('crea el permiso con el mismo nombre que P, en la categoría Casos', () => {
    expect(P.CAMBIAR_FASE_CASOS).toBe('Cambiar fase de casos');
    expect(MIGRACION).toContain(`'${P.CAMBIAR_FASE_CASOS}',\n       'Casos'`);
  });

  it('lo da a todo rol que ya tenía "Editar casos" (nadie pierde acceso)', () => {
    expect(MIGRACION).toMatch(/editar\."name" = 'Editar casos'/);
    // No se filtra por nombre de rol: los roles propios de cada centro
    // también conservan lo que podían hacer.
    expect(MIGRACION).not.toMatch(/r\."name"\s*=/);
  });

  it('es idempotente y no tiene DDL', () => {
    // Los dos INSERT, no la mención en el comentario.
    expect(MIGRACION.match(/ON CONFLICT \(/g)).toHaveLength(2);
    expect(MIGRACION).not.toMatch(/\b(ALTER|CREATE|DROP)\s+(TABLE|INDEX)/i);
  });

  it('está en LF, como exige .gitattributes para las migraciones', () => {
    expect(MIGRACION).not.toContain('\r\n');
  });
});

describe('seed', () => {
  const seed = leer('src/prisma/seed.ts');

  /** Cuerpo de la lista `const <nombre> = [ ... ];` del seed. */
  const lista = (nombre: string) => {
    const i = seed.indexOf(`const ${nombre}`);
    return seed.slice(i, seed.indexOf('];', i));
  };

  it('declara el permiso', () => {
    expect(seed).toContain(`name: '${P.CAMBIAR_FASE_CASOS}'`);
  });

  it.each([
    'adminPermissions',
    'operatorPermissions',
    'lawyerPermissions',
    'assistantPermissions',
    'secretaryPermissions',
    'userPermissions',
  ])('%s tiene el permiso nuevo si y solo si tiene "Editar casos"', (rol) => {
    const cuerpo = lista(rol);
    expect(cuerpo.includes(`'${P.CAMBIAR_FASE_CASOS}'`)).toBe(
      cuerpo.includes(`'${P.EDITAR_CASOS}'`),
    );
  });
});
