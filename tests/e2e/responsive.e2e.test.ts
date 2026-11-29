/**
 * E2E: las pantallas de listado no se desbordan en teléfono ni en tablet.
 *
 * El bug (2026-11-28): en /cases la barra de filtros tenía anchos fijos
 * (buscador w-80 + dos selects) en la misma fila que el título, y a ~950 px
 * se salía de la tarjeta y de la página. Deudores, acreedores, usuarios,
 * documentos y notificaciones tenían el mismo patrón en teléfono.
 *
 * jsdom no calcula layout, por eso va como E2E: mide en un navegador real
 * que (1) la página no tenga scroll horizontal y (2) ningún elemento se salga
 * de su tarjeta. Lo que vive dentro de un contenedor con overflow (las tablas
 * con scroll propio) no cuenta: ese desplazamiento es intencional.
 */

import { test, expect, type Page } from '@playwright/test';

import { loginAs } from './helpers';

const RUTAS = [
  '/cases',
  '/debtors',
  '/creditors',
  '/documents',
  '/users',
  '/notifications',
];

const ANCHOS = [
  { nombre: 'teléfono', width: 375, height: 812 },
  { nombre: 'tablet', width: 768, height: 1024 },
  { nombre: 'pantalla mediana', width: 950, height: 900 },
];

async function medirDesbordes(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const desbordes: string[] = [];
    for (const e of document.querySelectorAll('main *')) {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      let p = e.parentElement;
      let recortado = false;
      while (p && p !== document.body) {
        if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) {
          recortado = true;
          break;
        }
        p = p.parentElement;
      }
      if (recortado) continue;
      const tarjeta = e.parentElement?.closest('[data-slot="card"]');
      const limite = tarjeta ? tarjeta.getBoundingClientRect().right : vw;
      if (r.right > limite + 2) {
        const texto = ((e as HTMLElement).innerText || e.tagName)
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 40);
        desbordes.push(
          `${e.tagName} «${texto}» +${Math.round(r.right - limite)}px`,
        );
      }
    }
    return {
      scrollHorizontal: document.documentElement.scrollWidth - vw,
      desbordes: [...new Set(desbordes)].slice(0, 5),
    };
  });
}

test.describe('Responsive de los listados', () => {
  test.beforeEach(async ({ page }) => {
    await page.context().clearCookies();
    await loginAs(page);
  });

  for (const ancho of ANCHOS) {
    test(`sin desbordes en ${ancho.nombre} (${ancho.width}px)`, async ({
      page,
    }) => {
      // Seis páginas por test; en `npm run dev` la primera visita compila.
      test.setTimeout(120_000);
      await page.setViewportSize({ width: ancho.width, height: ancho.height });
      for (const ruta of RUTAS) {
        await page.goto(ruta);
        // `networkidle` no llega nunca con el HMR de `next dev`: se espera
        // a la primera tarjeta y a las fuentes, que cambian los anchos.
        await expect(
          page.locator('main [data-slot="card"]').first(),
        ).toBeVisible({ timeout: 30_000 });
        await page.evaluate(() => document.fonts.ready);
        const medida = await medirDesbordes(page);
        expect(medida, `${ruta} a ${ancho.width}px`).toEqual({
          scrollHorizontal: 0,
          desbordes: [],
        });
      }
    });
  }
});
