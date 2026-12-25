/**
 * Alta y baja de usuarios: lo que antes fallaba en silencio o en crudo.
 *
 * - `createUser` ignoraba lo que devolvía `sendUserCreatedEmail`. Si el correo
 *   de activación no salía, el administrador veía «Se ha enviado un email» y
 *   la persona nueva no tenía cómo entrar. Si el envío lanzaba, el alta ya
 *   hecha se informaba como error. Ahora la cuenta se crea igual y vuelve un
 *   `aviso` que dice qué hacer.
 * - `deleteUser` llegaba hasta `prisma.user.delete` con un operador de casos,
 *   y la base lo rechazaba (`Case.operatorId` es RESTRICT) con un error de
 *   clave foránea en crudo. Ahora se niega antes, dice cuántos casos son,
 *   incluidos los de la papelera, y qué hacer.
 */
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
jest.mock('@/features/notification/actions', () => ({
  createNotificationForAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/audit-log/registro', () => ({
  createAuditLog: jest.fn().mockResolvedValue(undefined),
}));
const mockSendUserCreatedEmail = jest.fn();
jest.mock('@/lib/email', () => ({
  emailService: {
    sendUserCreatedEmail: (...args: unknown[]) =>
      mockSendUserCreatedEmail(...args),
  },
}));

import { createUser, deleteUser, getAllUsers } from '@/features/user/actions';
import {
  avisoCorreoDeActivacionNoEnviado,
  mensajeOperadorConCasos,
} from '@/features/user/mensajes';
import { P } from '@/lib/permissions';

const CENTRO = 'cm3centroarmonia0000000001';

const NUEVO = {
  name: 'Laura Gómez',
  email: 'laura@armonia.test',
  phone: '3001234567',
  address: 'Calle 1 # 2-3',
  professionalCard: '123.456',
  roleId: 'rol',
};

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockAuthenticateUser.mockResolvedValue({
    user: {
      id: 'admin',
      name: 'Admin',
      email: 'admin@armonia.test',
      roleName: 'Administrador',
      professionalCard: '',
      permissions: [P.CREAR_USUARIOS, P.ELIMINAR_USUARIOS],
    },
    tenantId: CENTRO,
    tenantSlug: 'armonia',
  });
  mockPrisma.role.findFirst.mockResolvedValue({
    id: 'rol',
    name: 'Usuario',
    permissions: [],
  });
  mockPrisma.user.create.mockImplementation(
    async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'nuevo',
      ...data,
      roleId: 'rol',
      role: { name: 'Usuario' },
      lastLogin: null,
      createdDate: new Date(),
    }),
  );
});

afterEach(() => jest.restoreAllMocks());

describe('createUser — correo de activación', () => {
  it('si el correo sale, no hay aviso', async () => {
    mockSendUserCreatedEmail.mockResolvedValue(true);

    const r = await createUser(NUEVO);

    expect(r.success).toBe(true);
    expect(r.aviso).toBeUndefined();
  });

  it('si el correo no sale, la cuenta se crea y vuelve un aviso con qué hacer', async () => {
    mockSendUserCreatedEmail.mockResolvedValue(false);

    const r = await createUser(NUEVO);

    expect(r.success).toBe(true);
    expect(r.data?.email).toBe(NUEVO.email);
    expect(mockPrisma.user.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.passwordResetToken.create).toHaveBeenCalledTimes(1);
    expect(r.aviso).toBe(avisoCorreoDeActivacionNoEnviado(NUEVO.email));
    expect(r.aviso).toContain(NUEVO.email);
    // La etiqueta exacta del botón de la lista de usuarios.
    expect(r.aviso).toContain('«Reenviar enlace de activación»');
    expect(r.aviso).toMatch(/soporte técnico/);
  });

  it('si el envío lanza, el alta ya hecha no se informa como error', async () => {
    mockSendUserCreatedEmail.mockRejectedValue(new Error('SMTP caído'));

    const r = await createUser(NUEVO);

    expect(r.success).toBe(true);
    expect(r.error).toBeUndefined();
    expect(r.aviso).toBe(avisoCorreoDeActivacionNoEnviado(NUEVO.email));
  });
});

describe('deleteUser — operador de casos', () => {
  beforeEach(() => {
    mockPrisma.user.findFirst.mockResolvedValue({
      name: 'Pedro Ruiz',
      role: { permissions: [] },
    });
    mockPrisma.user.delete.mockResolvedValue({
      id: 'pedro',
      name: 'Pedro Ruiz',
      email: 'pedro@armonia.test',
      phone: '3000000000',
      address: 'Calle 2',
      professionalCard: '654.321',
      roleId: 'rol',
      lastLogin: null,
      createdDate: new Date(),
    });
  });

  /** Primer conteo: todos los casos; segundo: solo los de la papelera. */
  function casos(total: number, enPapelera: number) {
    mockPrisma.case.count.mockImplementation(
      async ({ where }: { where: { deletedAt?: unknown } }) =>
        where.deletedAt === undefined ? total : enPapelera,
    );
  }

  it('se niega con un mensaje que dice cuántos casos y qué hacer, sin tocar la base', async () => {
    casos(3, 1);

    const r = await deleteUser('pedro');

    expect(r).toEqual({
      success: false,
      error: mensajeOperadorConCasos('Pedro Ruiz', 3, 1),
    });
    expect(r.error).not.toMatch(/foreign key|constraint/i);
    expect(mockPrisma.user.delete).not.toHaveBeenCalled();
  });

  it('cuenta los casos de la papelera y los del centro, nada más', async () => {
    casos(1, 1);

    const r = await deleteUser('pedro');

    expect(r.success).toBe(false);
    const filtros = (mockPrisma.case.count as jest.Mock).mock.calls.map(
      ([args]) => args.where,
    );
    // `deletedAt: undefined` es `incluyendoPapelera`: sin él, la extensión de
    // Prisma dejaría fuera los casos de la papelera, que también bloquean.
    expect(filtros).toEqual(
      expect.arrayContaining([
        { operatorId: 'pedro', tenantId: CENTRO, deletedAt: undefined },
        { operatorId: 'pedro', tenantId: CENTRO, deletedAt: { not: null } },
      ]),
    );
    expect(filtros[0]).toHaveProperty('deletedAt');
    expect(mockPrisma.user.delete).not.toHaveBeenCalled();
  });

  it('sin casos, elimina', async () => {
    casos(0, 0);

    const r = await deleteUser('pedro');

    expect(r.success).toBe(true);
    expect(mockPrisma.user.delete).toHaveBeenCalledTimes(1);
  });

  it('a quien no puede tocar la cuenta no le dice cuántos casos opera', async () => {
    // La cuenta tiene un permiso que quien elimina no tiene.
    mockPrisma.user.findFirst.mockResolvedValue({
      name: 'Pedro Ruiz',
      role: {
        permissions: [{ permission: { name: P.VER_AUDITORIA } }],
      },
    });
    casos(3, 1);

    const r = await deleteUser('pedro');

    expect(r.success).toBe(false);
    expect(r.error).not.toMatch(/caso/);
    expect(mockPrisma.case.count).not.toHaveBeenCalled();
    expect(mockPrisma.user.delete).not.toHaveBeenCalled();
  });
});

describe('getAllUsers — casos activos y de la papelera, por separado', () => {
  beforeEach(() => {
    mockAuthenticateUser.mockResolvedValue({
      user: { id: 'admin', name: 'Admin', permissions: [P.VER_USUARIOS] },
      tenantId: CENTRO,
    });
    mockPrisma.user.findMany.mockResolvedValue([
      {
        id: 'pedro',
        name: 'Pedro Ruiz',
        email: 'pedro@armonia.test',
        phone: '3000000000',
        address: 'Calle 2',
        professionalCard: '654.321',
        roleId: 'rol',
        lastLogin: null,
        createdDate: new Date(),
        mustChangePassword: false,
        role: {
          id: 'rol',
          name: 'Usuario',
          description: '',
          color: '',
          permissions: [],
        },
        assignedCases: [{ id: 'caso-1' }, { id: 'caso-2' }],
        _count: { assignedCases: 1 },
      },
    ]);
  });

  it('assignedCases trae solo los activos, y los de la papelera van contados aparte', async () => {
    const r = await getAllUsers();

    expect(r.success).toBe(true);
    expect(r.data![0].assignedCases).toHaveLength(2);
    expect(r.data![0].casosEnPapelera).toBe(1);
    expect(r.data![0]).not.toHaveProperty('_count');

    const { select } = (mockPrisma.user.findMany as jest.Mock).mock.calls[0][0];
    // Lectura anidada: la extensión de la papelera no la filtra.
    expect(select.assignedCases.where).toEqual({ deletedAt: null });
    expect(select._count.select.assignedCases.where).toEqual({
      deletedAt: { not: null },
    });
  });
});

describe('mensajeOperadorConCasos', () => {
  it.each([
    [
      1,
      0,
      'Pedro es operador de 1 caso. Reasígnelo a otra persona antes de eliminar la cuenta.',
    ],
    [
      4,
      0,
      'Pedro es operador de 4 casos. Reasígnelos a otra persona antes de eliminar la cuenta.',
    ],
    [
      1,
      1,
      'Pedro es operador de 1 caso, que está en la papelera. Reasígnelo a otra persona antes de eliminar la cuenta. El de la papelera hay que restaurarlo para reasignarlo, o eliminarlo definitivamente.',
    ],
    [
      2,
      2,
      'Pedro es operador de 2 casos, todos en la papelera. Reasígnelos a otra persona antes de eliminar la cuenta. Los de la papelera hay que restaurarlos para reasignarlos, o eliminarlos definitivamente.',
    ],
    [
      5,
      2,
      'Pedro es operador de 5 casos (2 en la papelera). Reasígnelos a otra persona antes de eliminar la cuenta. Los de la papelera hay que restaurarlos para reasignarlos, o eliminarlos definitivamente.',
    ],
  ])('%i casos, %i en la papelera', (total, enPapelera, texto) => {
    expect(mensajeOperadorConCasos('Pedro', total, enPapelera)).toBe(texto);
  });
});
