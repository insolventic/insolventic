import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { FlatCompat } from '@eslint/eslintrc';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    ignores: [
      'node_modules/**',
      '.next/**',
      'out/**',
      'build/**',
      'next-env.d.ts',
      // docs/ tiene generadores sueltos (docs/gantt/, docs/jira/) que son
      // utilidades de una sola corrida, no codigo del producto. Medido: los 5
      // warnings que da `npx eslint` sobre el arbol de trabajo salen de ahi.
      // En un checkout limpio son 0 porque todavia no estan commiteados, asi
      // que el dia que se commiteen rompen el invariante de CLAUDE.md
      // ("npm run lint debe quedar en 0 warnings") sin que nadie lo haya
      // tocado. Esto lo evita de antemano (H-8).
      'docs/**',
      // .claude/ (ignorado en git) guarda los worktrees locales del agente,
      // cada uno con su propio checkout y su .next/. Sin esto `npm run lint`
      // los recorre todos: con 20 worktrees se quedo sin memoria (exit 134)
      // y, con mas heap, reporto 86.985 problemas que no son de este arbol.
      '.claude/**',
      // .release/ (ignorado en git) guarda los worktrees por SHA de
      // scripts/release/release.sh, cada uno con su node_modules: mismo
      // problema que .claude/.
      '.release/**',
    ],
  },
  {
    // `no-console` en todo src/: los registros van por `logger`
    // (src/lib/logger.ts, CLAUDE.md «Logger Pattern»). Antes era una lista
    // de archivos ya migrados; desde el 2026-12-09 es global y lo que queda
    // fuera tiene su porqué abajo.
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-console': 'error',
    },
  },
  {
    // Excepciones a `no-console`:
    //  - logger.ts: es el que escribe en la consola.
    //  - src/scripts/** y src/prisma/seed.ts, reset.ts: programas de línea
    //    de comandos, donde la consola ES la salida.
    //  - Los cinco de documentos y casos: los toca el PR #252 (trazabilidad
    //    de plantillas), que estaba abierto al migrar el resto. Se migran
    //    después de mergearlo, y se sacan de esta lista en el mismo cambio.
    files: [
      'src/lib/logger.ts',
      'src/scripts/**',
      'src/prisma/seed.ts',
      'src/prisma/reset.ts',
      'src/features/document/actions.ts',
      'src/features/document/actions-generation.ts',
      'src/features/document/storage-helpers.ts',
      'src/features/case/actions.ts',
      'src/app/cases/components/case-details-dialog/documents-section.tsx',
    ],
    rules: {
      'no-console': 'off',
    },
  },
  {
    // Test files legitimately need dynamic require() for conditional
    // mocking and Function-typed helpers. Relax these rules for the
    // test tree only — production code still enforces them.
    files: ['tests/**/*.{ts,tsx}', '**/*.test.{ts,tsx}', '**/*.spec.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-unsafe-function-type': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
];

export default eslintConfig;
