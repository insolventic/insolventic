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
 *    bucle infinito en los parsers de JXL, HEIF e ICNS. Solo se alcanza si una
 *    imagen de esos formatos llega a un DOCX; hoy solo llegan PNG y JPEG.
 *
 * Lo que este test fija es la **premisa**, no la conclusión, igual que el de
 * nodemailer (`email-nodemailer-surface.test.ts`). Si falla, no se arregla
 * aflojándolo: hay que actualizar la dependencia antes de leer Excel o de
 * aceptar otro formato de imagen.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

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
  const conExceljs = fuentes.filter((f) => /['"]exceljs['"]/.test(f.codigo));

  it('hay archivos que usan exceljs (si no, este test no mira nada)', () => {
    expect(conExceljs.length).toBeGreaterThan(0);
  });

  it('ninguno lee un libro: ni xlsx/csv.read/load/readFile ni WorkbookReader', () => {
    const lectores = conExceljs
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
  it('toda imagen de templates/ es PNG o JPEG por su contenido', () => {
    const imagenes = archivos(
      join(RAIZ, 'templates'),
      /\.(png|jpe?g|gif|webp|svg|bmp|tiff?|ico|icns|heic|heif|avif|jxl)$/i,
    );
    expect(imagenes.length).toBeGreaterThan(0);
    const otras = imagenes
      .filter((ruta) => detectarMimeImagen(readFileSync(ruta)) === null)
      .map((ruta) => relative(RAIZ, ruta).replace(/\\/g, '/'));
    expect(otras).toEqual([]);
  });

  // Las cabeceras de los tres formatos cuyos parsers tienen el bucle.
  const formatosVulnerables: [string, Uint8Array][] = [
    [
      'HEIF/HEIC (ftyp heic)',
      new Uint8Array([
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
      ]),
    ],
    ['ICNS', new Uint8Array([0x69, 0x63, 0x6e, 0x73, 0x00, 0x00, 0x00, 0x08])],
    ['JXL (codestream)', new Uint8Array([0xff, 0x0a, 0x00, 0x00])],
    [
      'JXL (contenedor)',
      new Uint8Array([
        0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a,
      ]),
    ],
  ];

  it.each(formatosVulnerables)(
    'las firmas y sellos rechazan %s',
    (_, cabecera) => {
      expect(detectarMimeImagen(cabecera)).toBeNull();
      expect(motivoImagenInvalida(cabecera, 'image/png')).toBe(
        'no es PNG ni JPEG',
      );
    },
  );
});
