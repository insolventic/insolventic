/**
 * Todo botón que solo muestra un ícono tiene nombre accesible (`aria-label`).
 *
 * Un lector de pantalla anuncia un botón así como «botón», sin más: no dice
 * si borra, edita o muestra la contraseña. `title` no alcanza: no todos los
 * lectores lo leen y en pantallas táctiles no aparece. Al revisarlo, el
 * 2026-12-09, había 47 sin `aria-label` (diagnóstico, accesibilidad).
 *
 * El rastreo es por texto, como los demás guardianes de tests/unit/config:
 * un `<Button>` o `<button>` cuyo único contenido es un ícono
 * (`<Algo ... />`) o un ternario entre dos íconos.
 */

import fs from 'fs';
import path from 'path';

const RAIZ = path.join(process.cwd(), 'src');

function archivosTsx(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const ruta = path.join(dir, e.name);
    if (e.isDirectory()) return archivosTsx(ruta);
    return e.name.endsWith('.tsx') ? [ruta] : [];
  });
}

/** Índice del `>` que cierra la etiqueta, sin contar los de `{...}`. */
function finDeApertura(texto: string, desde: number): number {
  let profundidad = 0;
  for (let i = desde; i < texto.length; i++) {
    const c = texto[i];
    if (c === '{') profundidad++;
    else if (c === '}') profundidad--;
    else if (c === '>' && profundidad === 0) return i;
  }
  return -1;
}

const UN_ICONO = /^<[A-Z][A-Za-z0-9.]*(\s[^<>]*)?\/>$/;
const TERNARIO_DE_ICONOS =
  /^\{[^{}]*\?\s*\(?\s*<[A-Z][^<>]*\/>\s*\)?\s*:\s*\(?\s*<[A-Z][^<>]*\/>\s*\)?\s*\}$/;

function botonesDeIconoSinNombre(texto: string): number[] {
  const lineas: number[] = [];
  for (const m of texto.matchAll(/<(Button|button)\b/g)) {
    const etiqueta = m[1];
    const inicio = m.index! + m[0].length;
    const fin = finDeApertura(texto, inicio);
    if (fin < 0 || texto[fin - 1] === '/') continue;
    const atributos = texto.slice(inicio, fin);
    const cierre = texto.indexOf(`</${etiqueta}>`, fin);
    if (cierre < 0) continue;
    const contenido = texto.slice(fin + 1, cierre).trim();
    const soloIcono =
      UN_ICONO.test(contenido) || TERNARIO_DE_ICONOS.test(contenido);
    const tieneNombre =
      /aria-label(ledby)?=/.test(atributos) || contenido.includes('sr-only');
    if (soloIcono && !tieneNombre) {
      lineas.push(texto.slice(0, m.index).split('\n').length);
    }
  }
  return lineas;
}

describe('botonesDeIconoSinNombre (el rastreo)', () => {
  it('encuentra un ícono solo, también con un onClick que tiene «=>»', () => {
    const texto = [
      '<Button onClick={() => quitar(i)} size="icon">',
      '  <Trash2 className="h-4 w-4" />',
      '</Button>',
    ].join('\n');
    expect(botonesDeIconoSinNombre(texto)).toEqual([1]);
  });

  it('encuentra un ternario entre dos íconos', () => {
    const texto = '<button type="button">{ver ? <EyeOff /> : <Eye />}</button>';
    expect(botonesDeIconoSinNombre(texto)).toEqual([1]);
  });

  it('deja pasar los que tienen aria-label o texto', () => {
    expect(
      botonesDeIconoSinNombre('<Button aria-label="Quitar"><X /></Button>'),
    ).toEqual([]);
    expect(
      botonesDeIconoSinNombre('<Button><X className="mr-2" />Quitar</Button>'),
    ).toEqual([]);
  });
});

it('ningún botón de solo ícono de src/ queda sin aria-label', () => {
  const faltan = archivosTsx(RAIZ).flatMap((archivo) =>
    botonesDeIconoSinNombre(fs.readFileSync(archivo, 'utf8')).map(
      (linea) => `${path.relative(process.cwd(), archivo)}:${linea}`,
    ),
  );
  expect(faltan).toEqual([]);
});
