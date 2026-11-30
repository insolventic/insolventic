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
 * - Los importadores permitidos no pueden exportar el resolver ni las imágenes
 *   que resuelve. El test no sigue los reexports desde ellos, y no tiene por
 *   qué: es la frontera la que lo prohíbe.
 *
 * Las reglas buscan sobre el código sin comentarios, quitados con el printer
 * de TypeScript: una expresión regular se confunde con un `/*` o un `//`
 * dentro de una cadena. Se recorren .ts, .tsx, .js, .jsx, .mjs y .cjs, porque
 * Next también acepta `route.js`.
 * - La consulta cubre el acceso por punto, por corchetes o por destructuring
 *   (`\bimagenPrivada\b`), y el SQL crudo con el nombre de la tabla en
 *   cualquier capitalización: Postgres pliega a minúsculas los identificadores
 *   sin comillas.
 * - Los imports cubren `from '…'`, `import('…')` y `require('…')`, con
 *   cualquier comilla y con o sin extensión.
 */

import fs from 'fs';
import path from 'path';

import ts from 'typescript';

const SRC = path.join(process.cwd(), 'src');
const EXTENSIONES = /\.(?:[cm]?js|jsx|tsx?)$/;

function archivosFuente(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return archivosFuente(p);
    return EXTENSIONES.test(e.name) ? [p] : [];
  });
}

const relativo = (p: string) =>
  path.relative(process.cwd(), p).split(path.sep).join('/');

/**
 * El código sin comentarios. Un comentario que nombra la tabla no es un
 * acceso. Las cadenas se conservan: el SQL crudo vive en ellas.
 */
const PRINTER = ts.createPrinter({ removeComments: true });
function sinComentarios(codigo: string, nombre = 'x.ts'): string {
  const fuente = ts.createSourceFile(
    nombre,
    codigo,
    ts.ScriptTarget.Latest,
    true,
    /x$/.test(nombre) ? ts.ScriptKind.TSX : undefined,
  );
  return PRINTER.printFile(fuente);
}

const ARCHIVOS = archivosFuente(SRC).map((p) => {
  const codigo = fs.readFileSync(p, 'utf8');
  return {
    ruta: relativo(p),
    codigo,
    sinComentarios: sinComentarios(codigo, path.basename(p)),
  };
});

const ESPECIFICADOR = String.raw`[\x60'"](?:@\/lib|\.{1,2}(?:\/[\w.-]+)*)\/imagenes-privadas(?:\.[cm]?[jt]sx?)?[\x60'"]`;
const IMPORTA_MODULO = new RegExp(
  String.raw`(?:from\s+|import\s*\(\s*|require\s*\(\s*)` + ESPECIFICADOR,
);

/** Cualquier forma de llegar a la tabla: modelo de Prisma o SQL crudo. */
const consultaTabla = (codigo: string) =>
  /\bimagenPrivada\b/.test(codigo) || /\bimagenes_privadas\b/i.test(codigo);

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
      consultaTabla(a.sinComentarios),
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
      [
        'SQL crudo con comillas',
        'const s = `SELECT 1 FROM "imagenes_privadas"`;',
      ],
      [
        'SQL crudo en mayúsculas',
        "const s = 'SELECT 1 FROM IMAGENES_PRIVADAS';",
      ],
      [
        'después de una cadena con /*',
        "const a = '/*'; prisma.imagenPrivada.count(); const b = '*/';",
      ],
      [
        'después de una cadena con //',
        "const u = 'a//b'; prisma.imagenPrivada.count();",
      ],
    ])('consulta: %s', (_forma, codigo) => {
      expect(consultaTabla(sinComentarios(codigo))).toBe(true);
    });

    it.each([
      ['import estático', "import { x } from '@/lib/imagenes-privadas';"],
      ['import relativo', "import { x } from '../../lib/imagenes-privadas';"],
      ['import desde lib', "import { x } from './imagenes-privadas';"],
      ['import dinámico', "const m = await import('@/lib/imagenes-privadas');"],
      ['require', "const m = require('@/lib/imagenes-privadas');"],
      ['con backticks', 'const m = await import(`@/lib/imagenes-privadas`);'],
      ['con extensión', "import { x } from '@/lib/imagenes-privadas.ts';"],
    ])('import: %s', (_forma, codigo) => {
      expect(IMPORTA_MODULO.test(sinComentarios(codigo))).toBe(true);
    });

    it('un comentario que nombra la tabla no cuenta como acceso', () => {
      const codigo = [
        '// viven en la tabla imagenes_privadas',
        '/* prisma.imagenPrivada la lee otro módulo */',
        "const url = 'https://ejemplo.test/a'; // no es comentario lo de antes",
      ].join('\n');
      expect(consultaTabla(sinComentarios(codigo))).toBe(false);
    });

    it.each(['route.js', 'page.jsx', 'x.mjs', 'x.cjs', 'x.ts', 'x.tsx'])(
      'recorre los archivos %s',
      (nombre) => {
        expect(EXTENSIONES.test(nombre)).toBe(true);
      },
    );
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
