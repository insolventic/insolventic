#!/usr/bin/env node
/**
 * Agrega al lock de versiones de plantilla (templates/versiones.lock.json) la
 * huella de las versiones nuevas registradas en
 * src/features/document/template-versions.ts. Multiplataforma.
 *
 *   npm run templates:versiones
 *
 * Solo agrega: si la huella de una versión que ya está en el lock no
 * coincide con su archivo, falla sin escribir nada. Después revisá
 * `git diff templates/versiones.lock.json`: una línea por versión nueva.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const jest = path.join(here, '..', 'node_modules', 'jest', 'bin', 'jest.js');

const result = spawnSync(
  process.execPath,
  [jest, 'tests/unit/documents/versiones-lock.test.ts'],
  {
    stdio: 'inherit',
    env: { ...process.env, UPDATE_VERSIONES: '1' },
  },
);
process.exit(result.status ?? 1);
