/**
 * Premisas de las que depende que dos vulnerabilidades conocidas NO se
 * alcancen en este proyecto.
 *
 * POR QUÉ EXISTE ESTE TEST. `npm audit` marca como altas dos dependencias que
 * no tienen arreglo dentro de su versión mayor:
 *
 *  - `exceljs` → `unzipper` (GHSA-2756-j7rr-9464, Zip Slip): al LEER un zip
 *    (un .xlsx lo es), una entrada con `../` puede escribir fuera de la carpeta
 *    destino. Solo se alcanza leyendo un libro; el proyecto solo los escribe.
 *  - `html-to-docx` → `image-size` (GHSA-5p2g-fcmc-qvqq, GHSA-w3rx-r6r6-pgpr):
 *    bucle infinito en los parsers de JXL, HEIF (y AVIF, que usa el mismo) e
 *    ICNS. Solo se alcanza si una imagen de esos formatos llega a un DOCX; hoy
 *    solo llegan PNG y JPEG. image-size elige el parser por los BYTES, no por
 *    el MIME ni la extensión: lo que importa es el contenido.
 *
 * Lo que este test fija es la **premisa**, no la conclusión, igual que el de
 * nodemailer (`email-nodemailer-surface.test.ts`). Si falla, no se arregla
 * aflojándolo: hay que actualizar la dependencia antes de leer Excel o de
 * aceptar otro formato de imagen.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

import {
  detectarMimeImagen,
  motivoImagenInvalida,
} from '@/lib/imagenes-privadas';

const RAIZ = process.cwd();

function archivos(dir: string, filtro: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const ruta = join(dir, e.name);
    if (e.isDirectory()) return archivos(ruta, filtro);
    return filtro.test(e.name) ? [ruta] : [];
  });
}

const sinComentarios = (codigo: string) =>
  codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('exceljs solo escribe libros (unzipper, GHSA-2756-j7rr-9464)', () => {
  const fuentes = archivos(join(RAIZ, 'src'), /\.(ts|tsx)$/).map((ruta) => ({
    ruta: relative(RAIZ, ruta).replace(/\\/g, '/'),
    codigo: sinComentarios(readFileSync(ruta, 'utf8')),
  }));

  it('hay archivos que usan exceljs (si no, este test no mira nada)', () => {
    expect(fuentes.some((f) => /['"]exceljs['"]/.test(f.codigo))).toBe(true);
  });

  it('nada en src/ lee un libro: ni xlsx/csv.read/load/readFile ni WorkbookReader', () => {
    // En todo src/, no solo en los archivos que importan exceljs: una función
    // puede recibir el libro por parámetro sin importar la librería.
    const lectores = fuentes
      .filter(
        (f) =>
          /\.\s*(?:xlsx|csv)\s*\.\s*(?:read|load|readFile)\s*\(/.test(
            f.codigo,
          ) || /\bWorkbookReader\b/.test(f.codigo),
      )
      .map((f) => f.ruta);
    expect(lectores).toEqual([]);
  });
});

describe('a los DOCX solo llegan imágenes PNG o JPEG (image-size)', () => {
  it('todo archivo de templates/ que no es texto es PNG o JPEG por su contenido', () => {
    // Por contenido y no por extensión: `getMimeType` (html-to-pdf.ts) marca
    // como image/png cualquier extensión desconocida, y un archivo sin
    // extensión con bytes ICNS llegaría igual como `data:image/png`.
    const binarios = archivos(join(RAIZ, 'templates'), /.*/).filter(
      (ruta) => !/(\.(html|css|md|json)|^\.gitkeep)$/i.test(basename(ruta)),
    );
    expect(binarios.length).toBeGreaterThan(0);
    const otros = binarios
      .filter((ruta) => detectarMimeImagen(readFileSync(ruta)) === null)
      .map((ruta) => relative(RAIZ, ruta).replace(/\\/g, '/'));
    expect(otros).toEqual([]);
  });

  const ascii = (texto: string) => [...texto].map((c) => c.charCodeAt(0));
  const ftyp = (marca: string, compatibles: string) => [
    0x00,
    0x00,
    0x00,
    0x18,
    ...ascii('ftyp'),
    ...ascii(marca),
    0x00,
    0x00,
    0x00,
    0x00,
    ...ascii(compatibles),
    ...ascii(marca),
  ];
  // Cabeceras completas de los formatos cuyos parsers tienen el bucle, con el
  // tipo que les asigna el detector de image-size.
  const formatosVulnerables: [string, string, Uint8Array][] = [
    ['HEIF', 'heif', new Uint8Array(ftyp('heic', 'mif1'))],
    [
      'AVIF (mismo parser que HEIF)',
      'heif',
      new Uint8Array(ftyp('avif', 'mif1')),
    ],
    [
      'ICNS',
      'icns',
      new Uint8Array([...ascii('icns'), 0x00, 0x00, 0x00, 0x08]),
    ],
    [
      'JXL (codestream)',
      'jxl-stream',
      new Uint8Array([0xff, 0x0a, 0x00, 0x00]),
    ],
    [
      'JXL (contenedor)',
      'jxl',
      new Uint8Array([
        0x00,
        0x00,
        0x00,
        0x0c,
        ...ascii('JXL '),
        0x0d,
        0x0a,
        0x87,
        0x0a,
        0x00,
        0x00,
        0x00,
        0x14,
        ...ascii('ftyp'),
        ...ascii('jxl '),
        0x00,
        0x00,
        0x00,
        0x00,
        ...ascii('jxl '),
      ]),
    ],
  ];

  it.each(formatosVulnerables)(
    'control: image-size reconoce la cabecera %s como %s',
    (_, tipo, cabecera) => {
      // Solo el detector, que elige el parser; los parsers son los que se
      // cuelgan. Si html-to-docx cambia de versión de image-size y esta ruta
      // desaparece, revisá el advisory contra la versión nueva.

      const { detector } = require('image-size/dist/detector') as {
        detector: (datos: Uint8Array) => string | undefined;
      };
      expect(detector(cabecera)).toBe(tipo);
    },
  );

  it.each(formatosVulnerables)(
    'las firmas y sellos rechazan %s, aunque se registre como image/png',
    (_, __, cabecera) => {
      expect(detectarMimeImagen(cabecera)).toBeNull();
      expect(motivoImagenInvalida(cabecera, 'image/png')).toBe(
        'no es PNG ni JPEG',
      );
    },
  );
});
