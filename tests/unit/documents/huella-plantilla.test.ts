/**
 * Huellas de plantilla y de salida (procedencia de la emisión).
 *
 * Lo que tiene que valer: la huella de contenido cambia con un solo byte del
 * HTML; la de presentación sigue los mismos `<link>` y `@import` que
 * `inlineAssets`, en el orden de la cascada, y no lee nada fuera de
 * `templates/`.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

import {
  commitDelDeploy,
  conFinalesLF,
  hojasDeEstilo,
  huellaDeContenido,
  huellaDePresentacion,
  sha256,
} from '@/features/document/huella-plantilla';
import { huellasDePlantilla } from '@/features/document/prepare-template';
import { getTemplateById } from '@/features/document/templates-config';

function plantillasDePrueba() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'huella-'));
  const templates = path.join(raiz, 'templates');
  const tipo = path.join(templates, 'insolvency');
  fs.mkdirSync(path.join(tipo, 'CSS'), { recursive: true });
  fs.writeFileSync(path.join(tipo, 'CSS', 'base.css'), 'body{margin:0}');
  fs.writeFileSync(
    path.join(tipo, 'CSS', 'doc.css'),
    "@import url('base.css');\np{color:#000}",
  );
  fs.writeFileSync(path.join(tipo, 'CSS', 'otra.css'), 'h1{font-size:2em}');
  fs.writeFileSync(path.join(raiz, 'secreto.css'), 'nada');
  return { raiz, templates, tipo };
}

describe('huellaDeContenido', () => {
  it('es el sha256 del HTML y cambia con un solo byte', () => {
    const html = '<p>{{NOMBRE_DEUDOR}}</p>';
    expect(huellaDeContenido(html)).toBe(sha256(html));
    expect(huellaDeContenido(html)).toHaveLength(64);
    expect(huellaDeContenido(html)).not.toBe(
      huellaDeContenido('<p>{{NOMBRE_DEUDOR}} </p>'),
    );
  });
});

describe('finales de línea', () => {
  it('la misma plantilla con CRLF (checkout de Windows) o LF (git, Vercel) tiene la misma huella', () => {
    expect(huellaDeContenido('<p>\r\n  x\r\n</p>\r\n')).toBe(
      huellaDeContenido('<p>\n  x\n</p>\n'),
    );
  });

  it('una hoja de estilo con CRLF tiene la huella de su versión LF', () => {
    const { templates, tipo } = plantillasDePrueba();
    fs.writeFileSync(path.join(tipo, 'CSS', 'crlf.css'), 'a{}\r\nb{}\r\n');
    expect(
      hojasDeEstilo(
        '<link rel="stylesheet" href="/CSS/crlf.css">',
        tipo,
        tipo,
        templates,
      ),
    ).toEqual([
      { ruta: 'insolvency/CSS/crlf.css', huella: sha256('a{}\nb{}\n') },
    ]);
  });
});

describe('huellaDePresentacion', () => {
  const link = (href: string) => `<link rel="stylesheet" href="${href}">`;

  it('sigue el <link> y su @import, en orden de cascada', () => {
    const { templates, tipo } = plantillasDePrueba();
    const hojas = hojasDeEstilo(link('/CSS/doc.css'), tipo, tipo, templates);
    expect(hojas.map((h) => h.ruta)).toEqual([
      'insolvency/CSS/doc.css',
      'insolvency/CSS/base.css',
    ]);
  });

  it('acepta href antes de rel, y refs relativas al directorio del documento', () => {
    const { templates, tipo } = plantillasDePrueba();
    const html = '<link href="./CSS/otra.css" rel="stylesheet" />';
    expect(hojasDeEstilo(html, tipo, tipo, templates)).toEqual([
      { ruta: 'insolvency/CSS/otra.css', huella: sha256('h1{font-size:2em}') },
    ]);
  });

  it('cambia si cambia una hoja importada', () => {
    const { templates, tipo } = plantillasDePrueba();
    const html = link('/CSS/doc.css');
    const antes = huellaDePresentacion(html, tipo, tipo, templates);
    fs.writeFileSync(path.join(tipo, 'CSS', 'base.css'), 'body{margin:1px}');
    expect(huellaDePresentacion(html, tipo, tipo, templates)).not.toBe(antes);
  });

  it('cambia si cambia el orden de las hojas', () => {
    const { templates, tipo } = plantillasDePrueba();
    const a = link('/CSS/otra.css') + link('/CSS/base.css');
    const b = link('/CSS/base.css') + link('/CSS/otra.css');
    expect(huellaDePresentacion(a, tipo, tipo, templates)).not.toBe(
      huellaDePresentacion(b, tipo, tipo, templates),
    );
  });

  it('no lee nada fuera de templates/ ni sigue URLs', () => {
    const { templates, tipo } = plantillasDePrueba();
    const html =
      link('../../secreto.css') +
      link('https://example.com/x.css') +
      link('//example.com/x.css');
    expect(hojasDeEstilo(html, tipo, tipo, templates)).toEqual([]);
  });

  it('registra como ausente una hoja que no existe', () => {
    const { templates, tipo } = plantillasDePrueba();
    expect(
      hojasDeEstilo(link('/CSS/no-existe.css'), tipo, tipo, templates),
    ).toEqual([{ ruta: 'insolvency/CSS/no-existe.css', huella: 'ausente' }]);
  });
});

describe('huellasDePlantilla con una plantilla real', () => {
  it('la Solicitud de Insolvencia enlaza al menos una hoja y las dos huellas son estables', () => {
    const template = getTemplateById('solicitud-insolvencia')!;
    const html = fs.readFileSync(
      path.join(
        process.cwd(),
        'templates/insolvency/Solicitud de Insolvencia.html',
      ),
      'utf-8',
    );
    const una = huellasDePlantilla(template, html);
    const otra = huellasDePlantilla(template, html);
    expect(una).toEqual(otra);
    expect(una.contenido).toBe(sha256(conFinalesLF(html)));
    expect(una.presentacion).toHaveLength(64);
    expect(una.presentacion).not.toBe(sha256(''));
  });
});

describe('commitDelDeploy', () => {
  const original = process.env.VERCEL_GIT_COMMIT_SHA;
  afterEach(() => {
    if (original === undefined) delete process.env.VERCEL_GIT_COMMIT_SHA;
    else process.env.VERCEL_GIT_COMMIT_SHA = original;
  });

  it('devuelve el commit de Vercel', () => {
    process.env.VERCEL_GIT_COMMIT_SHA =
      'a598fc41bf8ca6a74cb12777bb31c53184af270f';
    expect(commitDelDeploy()).toBe('a598fc41bf8ca6a74cb12777bb31c53184af270f');
  });

  it('fuera de Vercel es null, no un valor inventado', () => {
    delete process.env.VERCEL_GIT_COMMIT_SHA;
    expect(commitDelDeploy()).toBeNull();
    process.env.VERCEL_GIT_COMMIT_SHA = '   ';
    expect(commitDelDeploy()).toBeNull();
  });
});
