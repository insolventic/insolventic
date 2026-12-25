/**
 * Cabeceras de `next.config.ts` que no deben volver atrás.
 */
import nextConfig from '../../../next.config';

describe('next.config.ts', () => {
  it('no anuncia el framework (X-Powered-By)', () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
