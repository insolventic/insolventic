/**
 * El piso de cobertura (jest.config.ts) existe y el CI lo aplica: sin
 * `--coverage` en pr.yml, `coverageThreshold` no se mide nunca.
 */
import fs from 'fs';
import path from 'path';

import config from '../../../jest.config';

describe('piso de cobertura', () => {
  it('jest.config.ts define un piso para las cuatro métricas', () => {
    const global = (
      config.coverageThreshold as Record<string, Record<string, number>>
    ).global;
    for (const metrica of ['statements', 'branches', 'functions', 'lines']) {
      expect(global[metrica]).toBeGreaterThan(0);
    }
  });

  it('pr.yml corre la suite con --coverage', () => {
    const pr = fs.readFileSync(
      path.join(process.cwd(), '.github/workflows/pr.yml'),
      'utf8',
    );
    expect(pr).toMatch(/npx jest --ci --coverage\b/);
  });
});
