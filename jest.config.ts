import type { Config } from 'jest';

const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  transform: {
    '^.+\\.[tj]sx?$': [
      'ts-jest',
      {
        tsconfig: {
          jsx: 'react-jsx',
          esModuleInterop: true,
          allowJs: true,
          module: 'commonjs',
          moduleResolution: 'node',
          resolveJsonModule: true,
          isolatedModules: true,
        },
        diagnostics: false,
      },
    ],
  },
  transformIgnorePatterns: ['/node_modules/(?!jose)'],
  globalSetup: '<rootDir>/tests/global-setup.js',
  setupFiles: ['<rootDir>/tests/setup.ts'],
  testMatch: ['**/*.test.ts', '**/*.test.tsx'],
  // tests/db necesita una base Postgres viva: se corre aparte (`npm run test:db`).
  testPathIgnorePatterns: ['tests/e2e/', 'tests/db/'],
  collectCoverageFrom: [
    'src/features/**/actions.ts',
    'src/features/**/schemas.ts',
    'src/lib/auth.ts',
    'src/features/document/placeholder-mapper.ts',
    '!src/**/*.d.ts',
  ],
  // Piso de cobertura de los archivos de arriba: falla si baja, no lo sube
  // solo. Medido el 2026-12-10 (73 / 66,1 / 67,7 / 73,5): el piso queda un
  // punto abajo para que un refactor que mueve líneas no lo rompa por ruido.
  // Si la cobertura sube, subí el piso en el mismo cambio. Lo aplica pr.yml
  // (`jest --ci --coverage`); sin `--coverage` no se mide.
  coverageThreshold: {
    global: { statements: 72, branches: 65, functions: 66, lines: 72 },
  },
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'text-summary', 'lcov'],
  verbose: true,
};

export default config;
