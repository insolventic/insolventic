/**
 * Colores de cada centro (src/lib/tenant-theme.ts).
 *
 * 1. Contraste WCAG AA (4,5:1) entre el acento y su texto, en claro y en
 *    oscuro. El acento es `--primary`: fondo de los botones con texto encima,
 *    y color de enlaces e íconos sobre el fondo de la página. El naranja de
 *    Armonía daba 2,78:1 (diagnóstico 2026-12-09).
 * 2. El script de `layout.tsx` que pinta el color antes de que cargue React
 *    repite los valores a mano: tiene que decir lo mismo que TENANT_THEMES.
 */

import fs from 'fs';
import path from 'path';

import { TENANT_THEMES } from '@/lib/tenant-theme';

const AA = 4.5;

function hslARgb(hsl: string): [number, number, number] {
  const [h, s, l] = hsl.replaceAll('%', '').split(/\s+/).map(Number);
  const sat = s / 100;
  const lum = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sat * Math.min(lum, 1 - lum);
  const f = (n: number) =>
    lum - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

function luminancia(hsl: string): number {
  const canal = (v: number) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = hslARgb(hsl).map(canal);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contraste(a: string, b: string): number {
  const [claro, oscuro] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (claro + 0.05) / (oscuro + 0.05);
}

const BLANCO = '0 0% 100%';

describe('contraste (sanidad del cálculo)', () => {
  it('negro sobre blanco es 21:1 y blanco sobre blanco 1:1', () => {
    expect(contraste('0 0% 0%', BLANCO)).toBeCloseTo(21, 1);
    expect(contraste(BLANCO, BLANCO)).toBeCloseTo(1, 5);
  });

  it('reproduce el valor medido del naranja anterior', () => {
    expect(contraste('25 95% 53%', BLANCO)).toBeCloseTo(2.78, 2);
  });
});

describe.each(Object.values(TENANT_THEMES))('$name', (tema) => {
  it('modo claro: el texto del botón se lee sobre el acento', () => {
    expect(
      contraste(tema.accentLight, tema.accentForegroundLight),
    ).toBeGreaterThanOrEqual(AA);
  });

  it('modo claro: el acento se lee como texto sobre blanco', () => {
    expect(contraste(tema.accentLight, BLANCO)).toBeGreaterThanOrEqual(AA);
  });

  it('modo oscuro: el texto del botón se lee sobre el acento', () => {
    expect(
      contraste(tema.accentDark, tema.accentForegroundDark),
    ).toBeGreaterThanOrEqual(AA);
  });
});

describe('layout.tsx repite los colores de TENANT_THEMES', () => {
  const layout = fs.readFileSync(
    path.join(process.cwd(), 'src/app/layout.tsx'),
    'utf8',
  );

  it.each(Object.entries(TENANT_THEMES))('%s', (id, tema) => {
    const clave = id.includes('-') ? `'${id}'` : id;
    expect(layout).toContain(
      `${clave}:{l:'${tema.accentLight}',fl:'${tema.accentForegroundLight}',d:'${tema.accentDark}',fd:'${tema.accentForegroundDark}'}`,
    );
  });
});
