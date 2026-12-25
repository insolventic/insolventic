/**
 * Trinquete de tipos de `tests/` (scripts/tipos-de-tests/trinquete.ts): la
 * deuda de tipos de los tests no puede crecer.
 */

import fs from 'fs';
import path from 'path';

import {
  RUTA_LINEA_BASE,
  comparar,
  contarErrores,
  problemaDeLaCorrida,
} from '../../../scripts/tipos-de-tests/trinquete';

const SALIDA = [
  "tests/unit/a.test.ts(3,7): error TS2345: Argument of type 'x' is not assignable.",
  "tests/unit/a.test.ts(9,1): error TS2322: Type 'y' is not assignable.",
  'tests\\unit\\b.test.ts(1,1): error TS2339: Property does not exist.',
  "error TS5083: Cannot read file 'tsconfig.otro.json'.",
  '  Detalle que tsc imprime en la línea siguiente, sin "error TS".',
].join('\n');

describe('contarErrores', () => {
  it('cuenta por archivo, con barras normales, y los de configuración aparte', () => {
    expect(contarErrores(SALIDA)).toEqual({
      '': 1,
      'tests/unit/a.test.ts': 2,
      'tests/unit/b.test.ts': 1,
    });
  });

  it('sin errores da un conteo vacío', () => {
    expect(contarErrores('')).toEqual({});
  });
});

describe('comparar', () => {
  const base = { 'tests/a.ts': 2, 'tests/b.ts': 1 };

  it('igual que la línea base pasa', () => {
    expect(comparar(base, { ...base })).toEqual({
      empeoraron: [],
      mejoraron: [],
    });
  });

  it('un archivo con más errores falla', () => {
    const r = comparar(base, { 'tests/a.ts': 3, 'tests/b.ts': 1 });
    expect(r.empeoraron).toEqual([
      { archivo: 'tests/a.ts', antes: 2, ahora: 3 },
    ]);
  });

  it('un archivo nuevo con errores falla', () => {
    const r = comparar(base, { ...base, 'tests/nuevo.ts': 1 });
    expect(r.empeoraron).toEqual([
      { archivo: 'tests/nuevo.ts', antes: 0, ahora: 1 },
    ]);
  });

  it('bajar no falla, y se informa para actualizar la línea base', () => {
    const r = comparar(base, { 'tests/a.ts': 1 });
    expect(r.empeoraron).toEqual([]);
    expect(r.mejoraron).toEqual([
      { archivo: 'tests/a.ts', antes: 2, ahora: 1 },
      { archivo: 'tests/b.ts', antes: 1, ahora: 0 },
    ]);
  });

  it('un error de configuración falla siempre', () => {
    const r = comparar(base, { ...base, '': 1 });
    expect(r.empeoraron).toEqual([
      { archivo: '(configuración)', antes: 0, ahora: 1 },
    ]);
  });
});

describe('problemaDeLaCorrida', () => {
  const CON_ERRORES =
    "tests/a.test.ts(1,1): error TS2322: Type 'y' is not assignable.";

  it('acepta una corrida sin errores (0) y una con errores de tipos (1 o 2)', () => {
    expect(
      problemaDeLaCorrida({ status: 0, signal: null, salida: '' }),
    ).toBeNull();
    expect(
      problemaDeLaCorrida({ status: 2, signal: null, salida: CON_ERRORES }),
    ).toBeNull();
    expect(
      problemaDeLaCorrida({ status: 1, signal: null, salida: CON_ERRORES }),
    ).toBeNull();
  });

  it('rechaza un tsc sin memoria: estado 134 y ningún error que contar', () => {
    // Lo que devuelve tsc con --max-old-space-size=64. Antes de esto el
    // trinquete contaba cero errores y aprobaba.
    const salida =
      'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory';
    expect(problemaDeLaCorrida({ status: 134, signal: null, salida })).toMatch(
      /estado 134/,
    );
  });

  it('rechaza un tsc terminado por una señal', () => {
    expect(
      problemaDeLaCorrida({ status: null, signal: 'SIGKILL', salida: '' }),
    ).toMatch(/SIGKILL/);
  });

  it('rechaza un estado de error sin ningún «error TS» en la salida', () => {
    expect(
      problemaDeLaCorrida({ status: 2, signal: null, salida: 'algo raro' }),
    ).toMatch(/sin informar errores/);
  });
});

describe('linea-base.json', () => {
  const lineaBase = JSON.parse(fs.readFileSync(RUTA_LINEA_BASE, 'utf8'));

  it('solo nombra archivos que existen, sin errores de configuración', () => {
    expect(lineaBase['']).toBeUndefined();
    for (const archivo of Object.keys(lineaBase)) {
      expect(fs.existsSync(path.join(process.cwd(), archivo))).toBe(true);
    }
  });

  it('el CI la revisa', () => {
    const pr = fs.readFileSync(
      path.join(process.cwd(), '.github/workflows/pr.yml'),
      'utf8',
    );
    expect(pr).toContain('scripts/tipos-de-tests/trinquete.ts revisar');
  });
});
