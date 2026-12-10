/**
 * `reenviarEnlaceDeActivacion`: un enlace nuevo para una cuenta sin activar,
 * por correo y para copiar. Mismos límites que editar la cuenta.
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
const mockCreateAuditLog = jest.fn().mockResolvedValue(undefined);
jest.mock('@/features/audit-log/registro', () => ({
  createAuditLog: (...args: unknown[]) => mockCreateAuditLog(...args),
}));
const mockSendUserCreatedEmail = jest.fn();
jest.mock('@/lib/email', () => ({
  emailService: {
    sendUserCreatedEmail: (...args: unknown[]) =>
      mockSendUserCreatedEmail(...args),
  },
}));

import { reenviarEnlaceDeActivacion } from '@/features/user/actions';
import { huellaDeToken } from '@/features/auth/tokens-de-enlace';
import {
  CUENTA_YA_ACTIVADA,
  SIN_PERMISO_PARA_ACTIVAR,
} from '@/features/user/mensajes';
import { P } from '@/lib/permissions';

const CENTRO = 'cm3centroarmonia0000000001';

const cuenta = (extra: Record<string, unknown> = {}) => ({
  id: 'laura',
  name: 'Laura Gómez',
  email: 'laura@armonia.test',
  mustChangePassword: true,
  role: {
    name: 'Usuario',
    permissions: [{ permission: { name: P.VER_CASOS } }],
  },
  ...extra,
});

function comoAdmin(permisos: string[] = [P.EDITAR_USUARIOS, P.VER_CASOS]) {
  mockAuthenticateUser.mockResolvedValue({
    user: {
      id: 'admin',
      name: 'Admin',
      email: 'admin@armonia.test',
      roleName: 'Administrador',
      professionalCard: '',
      permissions: permisos,
    },
    tenantId: CENTRO,
    tenantSlug: 'armonia',
  });
}

beforeEach(() => {
  resetAllMocks();
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  comoAdmin();
  mockPrisma.user.findFirst.mockResolvedValue(cuenta());
  mockSendUserCreatedEmail.mockResolvedValue(true);
});

afterEach(() => jest.restoreAllMocks());

describe('reenviarEnlaceDeActivacion — límites', () => {
  it('sin «Editar usuarios» no hace nada', async () => {
    comoAdmin([P.VER_USUARIOS, P.CREAR_USUARIOS]);

    const r = await reenviarEnlaceDeActivacion('laura');

    expect(r).toEqual({ success: false, error: SIN_PERMISO_PARA_ACTIVAR });
    expect(mockPrisma.passwordResetToken.create).not.toHaveBeenCalled();
  });

  it('busca la cuenta solo en el centro de quien actúa', async () => {
    mockPrisma.user.findFirst.mockResolvedValue(null);

    const r = await reenviarEnlaceDeActivacion('de-otro-centro');

    expect(r.success).toBe(false);
    expect(mockPrisma.user.findFirst.mock.calls[0][0].where).toEqual({
      id: 'de-otro-centro',
      tenantId: CENTRO,
    });
    expect(mockPrisma.passwordResetToken.create).not.toHaveBeenCalled();
  });

  it('una cuenta ya activada no recibe enlace', async () => {
    mockPrisma.user.findFirst.mockResolvedValue(
      cuenta({ mustChangePassword: false }),
    );

    const r = await reenviarEnlaceDeActivacion('laura');

    expect(r).toEqual({ success: false, error: CUENTA_YA_ACTIVADA });
    expect(mockPrisma.passwordResetToken.create).not.toHaveBeenCalled();
  });

  it('no se puede con una cuenta que tiene permisos que uno no tiene', async () => {
    mockPrisma.user.findFirst.mockResolvedValue(
      cuenta({
        role: {
          name: 'Administrador',
          permissions: [{ permission: { name: P.ELIMINAR_ROLES } }],
        },
      }),
    );

    const r = await reenviarEnlaceDeActivacion('laura');

    expect(r.success).toBe(false);
    expect(r.error).toMatch(/permisos que el suyo no tiene/);
    expect(mockPrisma.passwordResetToken.create).not.toHaveBeenCalled();
    expect(mockSendUserCreatedEmail).not.toHaveBeenCalled();
  });
});

describe('reenviarEnlaceDeActivacion — enlace nuevo', () => {
  it('guarda la huella, anula los anteriores, envía y devuelve el enlace', async () => {
    const r = await reenviarEnlaceDeActivacion('laura');

    expect(r.success).toBe(true);
    expect(r.data?.correoEnviado).toBe(true);
    expect(r.data?.email).toBe('laura@armonia.test');

    const enlace = new URL(r.data!.enlace);
    expect(enlace.pathname).toBe('/reset-password');
    expect(enlace.searchParams.get('db')).toBe('armonia');
    const token = enlace.searchParams.get('token')!;
    const { data } = (mockPrisma.passwordResetToken.create as jest.Mock).mock
      .calls[0][0];
    expect(data.token).toBe(huellaDeToken(token));
    expect(data.tenantId).toBe(CENTRO);
    expect(mockPrisma.passwordResetToken.updateMany).toHaveBeenCalledWith({
      where: { email: 'laura@armonia.test', tenantId: CENTRO, used: false },
      data: { used: true },
    });

    expect(mockSendUserCreatedEmail).toHaveBeenCalledWith(
      'laura@armonia.test',
      expect.objectContaining({
        activationUrl: r.data!.enlace,
        expiresIn: '48 horas',
      }),
    );
  });

  it('si el correo no sale, igual devuelve el enlace para copiarlo', async () => {
    mockSendUserCreatedEmail.mockRejectedValue(new Error('SMTP caído'));

    const r = await reenviarEnlaceDeActivacion('laura');

    expect(r.success).toBe(true);
    expect(r.data?.correoEnviado).toBe(false);
    expect(r.data?.enlace).toContain('/reset-password?token=');
  });

  it('la auditoría registra el reenvío sin el enlace', async () => {
    const r = await reenviarEnlaceDeActivacion('laura');

    expect(mockCreateAuditLog).toHaveBeenCalledTimes(1);
    const registro = mockCreateAuditLog.mock.calls[0][0];
    expect(registro).toMatchObject({
      entityType: 'user',
      entityId: 'laura',
      tenantId: CENTRO,
      metadata: { correoEnviado: 'sí' },
    });
    const token = new URL(r.data!.enlace).searchParams.get('token')!;
    expect(JSON.stringify(registro)).not.toContain(token);
  });
});
