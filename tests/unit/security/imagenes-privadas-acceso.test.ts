/**
 * Las firmas solo se leen en el servidor y solo dentro de la generación de
 * documentos. Ninguna página, ruta de API ni server action las expone.
 *
 * Es un guardián estático: recorre `src/` y falla si aparece un camino nuevo
 * hacia la tabla o hacia el resolver. Si un cambio legítimo lo rompe, la
 * revisión tiene que pasar por acá y por esta lista.
 *
 * Es una frontera de módulo, no una lista que se va ampliando:
 * - Un arreglo de CI, también automático, no edita esta lista ni este
 *   archivo. Un rojo acá se escala al dueño.
 * - Agregar un importador o una consulta exige una entrada en
 *   `docs/DECISIONES.md` §2026-11-20.
 * - Ninguna ruta de `src/app/` consulta la tabla, tampoco solo para saber si
 *   hay filas (#217, descartado).
 *
 * Las reglas buscan sobre el código sin comentarios. La consulta cubre el
 * acceso por punto, por corchetes o por destructuring (`\bimagenPrivada\b`) y
 * el SQL crudo con el nombre de la tabla. Los imports cubren `from '…'`,
 * `import('…')` y `require('…')`.
 */

import fs from 'fs';
import path from 'path';

const SRC = path.join(process.cwd(), 'src');

function archivosFuente(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return archivosFuente(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

const relativo = (p: string) =>
  path.relative(process.cwd(), p).split(path.sep).join('/');

/**
 * El código sin comentarios. Un comentario que nombra la tabla no es un
 * acceso. Las cadenas se conservan: el SQL crudo vive en ellas. Aproximado,
 * pero alcanza: nadie escribe `//` ni `/*` dentro de un import.
 */
function sinComentarios(codigo: string): string {
  return codigo
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

const ARCHIVOS = archivosFuente(SRC).map((p) => {
  const codigo = fs.readFileSync(p, 'utf8');
  return { ruta: relativo(p), codigo, sinComentarios: sinComentarios(codigo) };
});

const ESPECIFICADOR = String.raw`['"](?:@\/lib|\.{1,2}(?:\/[\w.-]+)*)\/imagenes-privadas['"]`;
const IMPORTA_MODULO = new RegExp(
  String.raw`(?:from\s+|import\s*\(\s*|require\s*\(\s*)` + ESPECIFICADOR,
);

/** Cualquier forma de llegar a la tabla: modelo de Prisma o SQL crudo. */
const CONSULTA_TABLA = /\bimagenPrivada\b|\bimagenes_privadas\b/;

/** Quiénes pueden importar el módulo, y para qué. */
const IMPORTADORES_PERMITIDOS = new Set([
  // Resolución antes de generar (automática, etapas, regenerar, vista previa).
  'src/features/document/generate-documents.ts',
  // Generación manual por lotes desde /documents.
  'src/features/document/actions.ts',
  // Reconoce el error para notificar al usuario sin duplicar el evento.
  'src/features/document/generation-job.ts',
  // El mapper pone el ref simbólico; no lee la base.
  'src/features/document/placeholders/branding.ts',
  // Corta si un ref llega sin resolver; no lee la base.
  'src/lib/html-to-pdf.ts',
]);

describe('acceso a las firmas', () => {
  it('solo src/lib/imagenes-privadas.ts consulta la tabla', () => {
    const consultan = ARCHIVOS.filter((a) =>
      CONSULTA_TABLA.test(a.sinComentarios),
    ).map((a) => a.ruta);
    expect(consultan).toEqual(['src/lib/imagenes-privadas.ts']);
  });

  it('solo los módulos de la generación importan el resolver', () => {
    const importan = ARCHIVOS.filter((a) =>
      IMPORTA_MODULO.test(a.sinComentarios),
    ).map((a) => a.ruta);
    expect(importan.filter((r) => !IMPORTADORES_PERMITIDOS.has(r))).toEqual([]);
  });

  it('ninguna página, layout ni ruta de API lo importa', () => {
    const enApp = ARCHIVOS.filter(
      (a) =>
        a.ruta.startsWith('src/app/') && IMPORTA_MODULO.test(a.sinComentarios),
    );
    expect(enApp).toEqual([]);
  });

  describe('las reglas detectan las formas de esquivarlas', () => {
    it.each([
      ['acceso por punto', 'await prisma.imagenPrivada.findMany()'],
      ['acceso por corchetes', "await prisma['imagenPrivada'].findMany()"],
      ['destructuring', 'const { imagenPrivada } = prisma;'],
      [
        'SQL crudo',
        'await prisma.$queryRaw`SELECT tipo FROM imagenes_privadas`',
      ],
      ['SQL crudo con comillas', `SELECT 1 FROM "imagenes_privadas"`],
    ])('consulta: %s', (_forma, codigo) => {
      expect(CONSULTA_TABLA.test(sinComentarios(codigo))).toBe(true);
    });

    it.each([
      ['import estático', "import { x } from '@/lib/imagenes-privadas';"],
      ['import relativo', "import { x } from '../../lib/imagenes-privadas';"],
      ['import dinámico', "const m = await import('@/lib/imagenes-privadas');"],
      ['require', "const m = require('@/lib/imagenes-privadas');"],
    ])('import: %s', (_forma, codigo) => {
      expect(IMPORTA_MODULO.test(sinComentarios(codigo))).toBe(true);
    });

    it('un comentario que nombra la tabla no cuenta como acceso', () => {
      const codigo = [
        '// viven en la tabla imagenes_privadas',
        '/* prisma.imagenPrivada la lee otro módulo */',
        "const url = 'https://ejemplo.test/a'; // no es comentario lo de antes",
      ].join('\n');
      expect(CONSULTA_TABLA.test(sinComentarios(codigo))).toBe(false);
    });
  });

  it('ninguna server action lo reexporta ni devuelve sus funciones', () => {
    const reexportan = ARCHIVOS.filter(
      (a) =>
        /^['"]use server['"]/m.test(a.codigo) &&
        /export\s*(?:\*|\{[^}]*\})\s*from\s*['"][^'"]*imagenes-privadas['"]/.test(
          a.codigo,
        ),
    );
    expect(reexportan).toEqual([]);

    const actions = ARCHIVOS.find(
      (a) => a.ruta === 'src/features/document/actions.ts',
    )!;
    expect(actions.codigo).not.toMatch(
      /export\s+(?:async\s+)?function\s+\w*[Ii]magen/,
    );
  });

  it('el módulo no es una server action', () => {
    const modulo = ARCHIVOS.find(
      (a) => a.ruta === 'src/lib/imagenes-privadas.ts',
    )!;
    expect(modulo.codigo).not.toMatch(/^['"]use server['"]/m);
  });
});
