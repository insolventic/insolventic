/**
 * Huellas (sha256) de lo que produce un documento: el texto de la plantilla,
 * su presentación y la salida.
 *
 * Es la parte "qué se usó" de la procedencia de una emisión
 * (docs/DIAGNOSTICO_PLANTILLAS_EDITABLES.md §3.4, brecha P0): con estas
 * huellas y el commit del deploy se puede probar qué texto llevaba un
 * documento emitido sin reconstruirlo a mano desde git y Drive.
 *
 * DOS HUELLAS DE PLANTILLA, NO UNA
 * ================================
 *  - **Contenido:** el HTML de la versión, tal como se lee del disco. Es la
 *    redacción y la estructura: lo que la versión de plantilla congela
 *    (`template-versions.ts`).
 *  - **Presentación:** las hojas de estilo que el HTML enlaza (`<link>`) y las
 *    que esas importan (`@import`). Se registra en cada emisión pero NO forma
 *    parte de la versión: congelarla obligaría a publicar versión nueva de
 *    ~50 plantillas por cada arreglo de estilo de `styles-base.css`.
 *
 * FINALES DE LÍNEA
 * ================
 * Las dos huellas de plantilla se calculan con los finales de línea en LF.
 * Git guarda `templates/` en LF y el build de Vercel lo lee así, pero un
 * checkout de Windows (core.autocrlf) lo tiene en CRLF: sin normalizar, la
 * misma versión tendría una huella en producción y otra en desarrollo, y el
 * lock de versiones (`templates/versiones.lock.json`) no se podría verificar
 * en las dos.
 *
 * Las imágenes no entran: los logos son archivos del repo (los fija el commit
 * del deploy) y las firmas quedan con su sha256 en los datos de la emisión
 * (`datos-de-emision.ts`).
 *
 * Archivo sin `'use server'`: lo importan módulos normales y server actions.
 * Lee los mismos archivos que `inlineAssets` (src/lib/html-to-pdf.ts) con las
 * mismas reglas de resolución, pero no lo toca ni lo reemplaza: el render no
 * cambia.
 */

import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';

/** sha256 en hexadecimal. Un string se hashea como UTF-8. */
export function sha256(dato: string | Buffer | Uint8Array): string {
  return createHash('sha256').update(dato).digest('hex');
}

/** El texto con los finales de línea en LF, como lo guarda git. */
export function conFinalesLF(texto: string): string {
  return texto.replace(/\r\n/g, '\n');
}

/**
 * Huella del contenido: el HTML de la plantilla tal como se leyó, con los
 * finales de línea en LF. Es la que guarda `templates/versiones.lock.json`.
 */
export function huellaDeContenido(html: string): string {
  return sha256(conFinalesLF(html));
}

/**
 * Los mismos dos patrones que `inlineAssets`: `rel` antes o después de `href`.
 * Se buscan juntos para conservar el orden de aparición, que es el orden de la
 * cascada CSS.
 */
const LINK_RE =
  /<link\s+[^>]*(?:rel=["']stylesheet["'][^>]*href=["']([^"']+)["']|href=["']([^"']+)["'][^>]*rel=["']stylesheet["'])[^>]*\/?>/gi;

/** El mismo patrón de `@import` que `inlineAssets` (un solo nivel). */
const IMPORT_RE = /@import\s+url\(["']?([^"')]+)["']?\)\s*;/gi;

function estaDentro(raiz: string, destino: string): boolean {
  const rel = path.relative(raiz, destino);
  return rel !== '' && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== '..';
}

/** Una hoja de estilo tal como entra en la huella. */
interface HojaLeida {
  /** Ruta relativa a `templates/`, con `/`. */
  ruta: string;
  /** sha256 del contenido, o `ausente` si el archivo no existe. */
  huella: string;
}

function leerHoja(ruta: string, raiz: string): HojaLeida | null {
  // Lo que `inlineAssets` rechaza tampoco entra acá: fuera de `templates/` no
  // se lee nada.
  if (!estaDentro(raiz, ruta)) return null;
  const relativa = path.relative(raiz, ruta).split(path.sep).join('/');
  try {
    return {
      ruta: relativa,
      huella: sha256(conFinalesLF(fs.readFileSync(ruta, 'utf-8'))),
    };
  } catch {
    return { ruta: relativa, huella: 'ausente' };
  }
}

/**
 * Las hojas de estilo que el render incrusta para `html`, en orden: cada
 * `<link>` seguido de sus `@import`.
 *
 * `assetsBaseDir` y `docDir` son los mismos que recibe `inlineAssets`: los
 * refs que empiezan con `/` resuelven contra el directorio del tipo de caso y
 * los relativos contra el directorio de la plantilla.
 */
export function hojasDeEstilo(
  html: string,
  assetsBaseDir: string,
  docDir: string,
  raizPlantillas: string = path.resolve(process.cwd(), 'templates'),
): HojaLeida[] {
  const hojas: HojaLeida[] = [];
  const vistas = new Set<string>();
  const agregar = (hoja: HojaLeida | null) => {
    if (!hoja || vistas.has(hoja.ruta)) return;
    vistas.add(hoja.ruta);
    hojas.push(hoja);
  };

  for (const match of html.matchAll(LINK_RE)) {
    const href = match[1] ?? match[2];
    if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) {
      continue;
    }
    const ruta = href.startsWith('/')
      ? path.join(assetsBaseDir, href)
      : path.resolve(docDir, href);
    const hoja = leerHoja(path.resolve(ruta), raizPlantillas);
    agregar(hoja);
    if (!hoja || hoja.huella === 'ausente') continue;

    const css = fs.readFileSync(path.resolve(ruta), 'utf-8');
    for (const importacion of css.matchAll(IMPORT_RE)) {
      const destino = path.resolve(
        path.dirname(path.resolve(ruta)),
        importacion[1],
      );
      agregar(leerHoja(destino, raizPlantillas));
    }
  }
  return hojas;
}

/**
 * Huella de la presentación: una línea `ruta<TAB>sha256` por hoja, en el orden
 * de la cascada. Cambia si cambia el contenido de una hoja, si se agrega o
 * quita una, o si cambia su orden.
 */
export function huellaDePresentacion(
  html: string,
  assetsBaseDir: string,
  docDir: string,
  raizPlantillas?: string,
): string {
  const lineas = hojasDeEstilo(html, assetsBaseDir, docDir, raizPlantillas).map(
    (h) => `${h.ruta}\t${h.huella}`,
  );
  return sha256(lineas.join('\n'));
}

/**
 * Commit del deploy que está corriendo. En Vercel es `VERCEL_GIT_COMMIT_SHA`;
 * fuera de Vercel (local, tests) no hay commit confiable y se registra `null`
 * en vez de un valor inventado.
 */
export function commitDelDeploy(): string | null {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA?.trim();
  return sha ? sha : null;
}
