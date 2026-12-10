/**
 * Type-check de `tests/` con trinquete: los errores de tipos no pueden crecer.
 *
 * `tsconfig.json` excluye `tests/` (lo necesita el build de Next), así que un
 * mock con la forma equivocada o un test que llama a una función con
 * argumentos que ya no acepta pasaban el CI sin que nadie lo viera
 * (diagnóstico 2026-12-09, N-E-02). Al medirlo había 135 errores en ~40
 * archivos: arreglarlos todos de una vez tocaba archivos de PRs abiertos.
 *
 * El trinquete deja la deuda donde está y no la deja crecer:
 *  - `revisar` (lo corre el CI): falla si un archivo tiene MÁS errores que en
 *    `linea-base.json`, o si aparece con errores un archivo que no está ahí.
 *    Si alguno bajó, lo dice para que se actualice la línea base.
 *  - `actualizar`: reescribe la línea base con lo de hoy, solo para BAJARLA.
 *    Se niega si algún archivo sube o aparece uno nuevo: subirla para que pase
 *    el CI es justo lo que esto evita. Si de verdad hace falta (un cambio de
 *    tipos en `src/` que no se puede arreglar en el mismo PR), se pasa
 *    `--permitir-subir` y el diff de `linea-base.json` queda a la vista.
 *
 * Uso:
 *   npx tsx scripts/tipos-de-tests/trinquete.ts revisar
 *   npx tsx scripts/tipos-de-tests/trinquete.ts actualizar
 */

import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

export const RUTA_LINEA_BASE = path.join(__dirname, 'linea-base.json');

export type Conteo = Record<string, number>;

const ERROR_CON_ARCHIVO = /^(.+?)\(\d+,\d+\): error TS\d+:/;

/**
 * Errores por archivo en la salida de `tsc --pretty false`. Los errores sin
 * archivo (de configuración) van bajo `''`: siempre hacen fallar `revisar`.
 */
export function contarErrores(salida: string): Conteo {
  const conteo: Conteo = {};
  for (const linea of salida.split(/\r?\n/)) {
    if (!/error TS\d+:/.test(linea)) continue;
    const m = ERROR_CON_ARCHIVO.exec(linea);
    const archivo = m ? m[1].replaceAll('\\', '/') : '';
    conteo[archivo] = (conteo[archivo] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(conteo).sort(([a], [b]) => a.localeCompare(b)),
  );
}

export interface Comparacion {
  /** Archivos con más errores que en la línea base (o nuevos con errores). */
  empeoraron: { archivo: string; antes: number; ahora: number }[];
  /** Archivos con menos errores: la línea base se puede bajar. */
  mejoraron: { archivo: string; antes: number; ahora: number }[];
}

export function comparar(lineaBase: Conteo, actual: Conteo): Comparacion {
  const empeoraron: Comparacion['empeoraron'] = [];
  const mejoraron: Comparacion['mejoraron'] = [];
  const archivos = new Set([...Object.keys(lineaBase), ...Object.keys(actual)]);
  for (const archivo of [...archivos].sort()) {
    const antes = lineaBase[archivo] ?? 0;
    const ahora = actual[archivo] ?? 0;
    // Un error sin archivo es de configuración: nunca entra en la línea base.
    if (archivo === '' && ahora > 0) {
      empeoraron.push({ archivo: '(configuración)', antes: 0, ahora });
    } else if (ahora > antes) {
      empeoraron.push({ archivo, antes, ahora });
    } else if (ahora < antes) {
      mejoraron.push({ archivo, antes, ahora });
    }
  }
  return { empeoraron, mejoraron };
}

export interface CorridaDeTsc {
  status: number | null;
  signal: NodeJS.Signals | null;
  salida: string;
}

/**
 * Por qué no se puede confiar en la salida de una corrida de `tsc`, o `null`
 * si se puede. Sin esto, un `tsc` que se cae (sin memoria, un crash) no
 * imprime ningún «error TS», todo cuenta como «bajó» y el CI queda en verde:
 * pasó al probarlo con `--max-old-space-size=64` (estado 134, cero errores).
 *
 * `tsc --noEmit` termina con 0 si no hay errores de tipos y con 1 o 2 si los
 * hay. Cualquier otro estado, una señal, o un 1/2 sin ningún «error TS» que
 * contar, es que no terminó de revisar.
 */
export function problemaDeLaCorrida({
  status,
  signal,
  salida,
}: CorridaDeTsc): string | null {
  if (signal) return `tsc terminó por la señal ${signal}`;
  if (status === null || ![0, 1, 2].includes(status)) {
    return `tsc terminó con el estado ${status}`;
  }
  if (status !== 0 && !/error TS\d+:/.test(salida)) {
    return `tsc terminó con el estado ${status} sin informar errores de tipos`;
  }
  return null;
}

function correrTsc(): CorridaDeTsc {
  // Node con el tsc del proyecto, sin shell: igual en Windows y en el CI.
  const r = spawnSync(
    process.execPath,
    [
      require.resolve('typescript/lib/tsc.js'),
      '--noEmit',
      '--pretty',
      'false',
      '-p',
      'tsconfig.tests.json',
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.error) throw r.error;
  return {
    status: r.status,
    signal: r.signal,
    salida: `${r.stdout ?? ''}${r.stderr ?? ''}`,
  };
}

/**
 * Sin archivo, la línea base es vacía: `revisar` falla con cualquier error y
 * `actualizar` solo la crea con `--permitir-subir`, que es el caso de montar
 * el trinquete de cero.
 */
function leerLineaBase(): Conteo {
  if (!fs.existsSync(RUTA_LINEA_BASE)) return {};
  return JSON.parse(fs.readFileSync(RUTA_LINEA_BASE, 'utf8')) as Conteo;
}

if (require.main === module) {
  const modo = process.argv[2];
  const corrida = correrTsc();
  const problema = problemaDeLaCorrida(corrida);
  if (problema) {
    // Sin una corrida completa no hay conteo: ni revisar ni actualizar.
    process.stderr.write(
      `::error::${problema}. Últimas líneas:\n${corrida.salida.slice(-2000)}\n`,
    );
    process.exit(1);
  }
  const actual = contarErrores(corrida.salida);
  const total = Object.values(actual).reduce((a, b) => a + b, 0);

  if (modo === 'actualizar') {
    // Un error de configuración (sin archivo: falta el tsconfig, una opción
    // inválida) no es deuda de un test: con él no hay conteo en que confiar,
    // y borrar la clave dejaba la línea base en `{}` con salida 0.
    if (actual['']) {
      process.stderr.write(
        `::error::tsc informó ${actual['']} errores de configuración: no se actualiza la línea base.\n${corrida.salida.slice(-2000)}\n`,
      );
      process.exit(1);
    }
    const { empeoraron } = comparar(leerLineaBase(), actual);
    if (empeoraron.length > 0 && !process.argv.includes('--permitir-subir')) {
      for (const e of empeoraron) {
        process.stderr.write(
          `::error::Subiría la línea base en ${e.archivo}: ${e.antes} → ${e.ahora}\n`,
        );
      }
      process.stderr.write(
        '«actualizar» solo baja la línea base. Arregle esos errores, o pase --permitir-subir a propósito.\n',
      );
      process.exit(1);
    }
    fs.writeFileSync(RUTA_LINEA_BASE, `${JSON.stringify(actual, null, 2)}\n`);
    process.stdout.write(`Línea base: ${total} errores.\n`);
  } else if (modo === 'revisar') {
    const { empeoraron, mejoraron } = comparar(leerLineaBase(), actual);
    for (const m of mejoraron) {
      process.stdout.write(
        `Bajó: ${m.archivo} (${m.antes} → ${m.ahora}). Corra «actualizar» y versione linea-base.json.\n`,
      );
    }
    if (empeoraron.length > 0) {
      for (const e of empeoraron) {
        process.stderr.write(
          `::error::Errores de tipos en ${e.archivo}: ${e.antes} → ${e.ahora}\n`,
        );
      }
      process.stderr.write(
        'Los tests no pueden sumar errores de tipos. Ver con: npx tsc --noEmit -p tsconfig.tests.json\n',
      );
      process.exit(1);
    }
    process.stdout.write(`Tipos de tests: ${total} errores, ninguno nuevo.\n`);
  } else {
    process.stderr.write('Uso: trinquete.ts revisar | actualizar\n');
    process.exit(2);
  }
}
