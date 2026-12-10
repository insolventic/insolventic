/**
 * Obligatorios de conciliación y de acuerdo de apoyo (revisión general
 * 2026-12-05, 🟡-3): el «*» de la UI lo exige el esquema, en el alta y en la
 * edición, en el cliente y en el servidor.
 */

import {
  OBLIGATORIOS_POR_TIPO,
  cumpleObligatorio,
} from '@/features/case/obligatorios-por-tipo';
import {
  createCaseFormSchemaValidado,
  updateCaseFormSchemaValidado,
  updateCaseSchemaValidado,
} from '@/features/case/schemas';
import { readFileSync } from 'fs';
import { join } from 'path';

const rutasConError = (r: {
  success: boolean;
  error?: { issues: { path: PropertyKey[] }[] };
}) => (r.success ? [] : r.error!.issues.map((i) => String(i.path[0])));

const conciliacionCompleta = {
  concConvocadoName: 'Ana Ruiz',
  concConvocadoId: '1020304050',
};
const apoyoCompleto = {
  apoyoBeneficiarioName: 'Luis Díaz',
  apoyoBeneficiarioId: '123',
  apoyoPrestadorName: 'Marta Díaz',
  apoyoPrestadorId: '456',
};

describe('cumpleObligatorio', () => {
  it('en el alta exige texto', () => {
    expect(cumpleObligatorio({}, 'x', 'alta')).toBe(false);
    expect(cumpleObligatorio({ x: '   ' }, 'x', 'alta')).toBe(false);
    expect(cumpleObligatorio({ x: null }, 'x', 'alta')).toBe(false);
    expect(cumpleObligatorio({ x: 'a' }, 'x', 'alta')).toBe(true);
  });

  it('en la edición un campo que no llega no se toca', () => {
    expect(cumpleObligatorio({}, 'x', 'edicion')).toBe(true);
    expect(cumpleObligatorio({ x: '' }, 'x', 'edicion')).toBe(false);
    expect(cumpleObligatorio({ x: null }, 'x', 'edicion')).toBe(false);
  });
});

describe('alta (createCaseFormSchemaValidado)', () => {
  it.each([
    ['CONCILIATION', OBLIGATORIOS_POR_TIPO.CONCILIATION],
    ['SUPPORT_AGREEMENT', OBLIGATORIOS_POR_TIPO.SUPPORT_AGREEMENT],
  ])('%s sin sus partes marca cada obligatorio', (type, campos) => {
    const r = createCaseFormSchemaValidado.safeParse({ type });
    const rutas = rutasConError(r);
    for (const { campo } of campos) expect(rutas).toContain(campo);
  });

  it('marca los obligatorios aunque falten otros campos (no espera a corregir todo)', () => {
    // Sin debtorId ni operatorId el objeto ya falla; la regla corre igual.
    const r = createCaseFormSchemaValidado.safeParse({ type: 'CONCILIATION' });
    const rutas = rutasConError(r);
    expect(rutas).toContain('concConvocadoName');
    expect(rutas).toContain('concConvocadoId');
  });

  it('con las partes completas no agrega errores por tipo', () => {
    const conc = rutasConError(
      createCaseFormSchemaValidado.safeParse({
        type: 'CONCILIATION',
        ...conciliacionCompleta,
      }),
    );
    const apoyo = rutasConError(
      createCaseFormSchemaValidado.safeParse({
        type: 'SUPPORT_AGREEMENT',
        ...apoyoCompleto,
      }),
    );
    const porTipo = Object.values(OBLIGATORIOS_POR_TIPO)
      .flat()
      .map((c) => c.campo);
    expect(conc.filter((r) => porTipo.includes(r))).toEqual([]);
    expect(apoyo.filter((r) => porTipo.includes(r))).toEqual([]);
  });

  it('la insolvencia no pide partes de conciliación ni de apoyo', () => {
    const rutas = rutasConError(
      createCaseFormSchemaValidado.safeParse({ type: 'INSOLVENCY' }),
    );
    for (const { campo } of Object.values(OBLIGATORIOS_POR_TIPO).flat()) {
      expect(rutas).not.toContain(campo);
    }
  });
});

describe('edición (updateCaseSchemaValidado / updateCaseFormSchemaValidado)', () => {
  it.each([
    ['action', updateCaseSchemaValidado],
    ['formulario', updateCaseFormSchemaValidado],
  ])('%s: borrar el convocado de una conciliación se rechaza', (_, esquema) => {
    const r = esquema.safeParse({
      id: 'c1',
      type: 'CONCILIATION',
      concConvocadoName: '',
    });
    expect(r.success).toBe(false);
    expect(rutasConError(r)).toEqual(['concConvocadoName']);
  });

  it('un guardado parcial que no trae las partes pasa', () => {
    const r = updateCaseSchemaValidado.safeParse({
      id: 'c1',
      type: 'SUPPORT_AGREEMENT',
      apoyoBeneficiarioCorreo: 'x@y.co',
    });
    expect(r.success).toBe(true);
  });
});

describe('cableado', () => {
  const leer = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

  it('las actions validan con los esquemas que tienen las reglas', () => {
    const fuente = leer('src/features/case/actions.ts');
    expect(fuente).toContain('createCaseFormSchemaValidado.parse(input)');
    expect(fuente).toContain('updateCaseSchemaValidado.parse(input)');
  });

  it('los formularios usan los esquemas validados', () => {
    expect(leer('src/app/cases/components/create-case-dialog.tsx')).toContain(
      'zodResolver(createCaseFormSchemaValidado)',
    );
    expect(leer('src/app/cases/components/edit-case-dialog.tsx')).toContain(
      'zodResolver(updateCaseFormSchemaValidado)',
    );
  });

  it('la cédula de la conciliadora tiene campo en el formulario', () => {
    expect(
      leer(
        'src/app/cases/components/create-case-dialog/conciliation-parties-section.tsx',
      ),
    ).toContain("register('concConciliadoraCC')");
  });
});
