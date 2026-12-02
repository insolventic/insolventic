/**
 * La escritura de la auditoría no es una server action.
 *
 * Todo lo que exporta un archivo `'use server'` lo puede invocar el navegador.
 * `createAuditLog` recibe `tenantId` y `actor` del llamador sin autenticar, así
 * que expuesta como acción permitiría escribir entradas falsas en la
 * auditoría de cualquier centro, que es la prueba de las supresiones ARCO
 * (auditoría independiente 2026-12-01, 🟢-1).
 */

import fs from 'fs';
import path from 'path';

const leer = (rel: string) =>
  fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

describe('createAuditLog fuera de las server actions', () => {
  it('registro.ts no es un archivo de server actions', () => {
    expect(leer('src/features/audit-log/registro.ts')).not.toMatch(
      /^['"]use server['"]/m,
    );
  });

  it('el archivo de acciones de auditoría no exporta ni reexporta createAuditLog', () => {
    const acciones = leer('src/features/audit-log/actions.ts');
    expect(acciones).toMatch(/^['"]use server['"]/m);
    expect(acciones).not.toMatch(/createAuditLog/);
  });

  it('ningún archivo de server actions reexporta createAuditLog', () => {
    const src = path.join(process.cwd(), 'src');
    const archivos: string[] = [];
    const recorrer = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) recorrer(p);
        else if (/\.(ts|tsx)$/.test(e.name)) archivos.push(p);
      }
    };
    recorrer(src);
    const reexportan = archivos.filter((p) => {
      const codigo = fs.readFileSync(p, 'utf8');
      return (
        /^['"]use server['"]/m.test(codigo) &&
        /export\s*(?:\*|\{[^}]*\bcreateAuditLog\b[^}]*\})\s*from/.test(codigo)
      );
    });
    expect(reexportan).toEqual([]);
  });
});
