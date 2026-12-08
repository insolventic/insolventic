/**
 * Agrupado de revisiones para la lista del caso (`revisiones.ts`).
 */
import { agruparRevisiones } from '@/features/document/revisiones';

const fila = (id: string, supersededById: string | null = null) => ({
  id,
  supersededById,
});

describe('agruparRevisiones', () => {
  it('sin regeneraciones, cada fila es un documento sin anteriores', () => {
    expect(agruparRevisiones([fila('a'), fila('b')])).toEqual([
      { vigente: fila('a'), anteriores: [] },
      { vigente: fila('b'), anteriores: [] },
    ]);
  });

  it('una cadena v1 → v2 → v3 se muestra como v3 con v2 y v1 debajo, en ese orden', () => {
    const v1 = fila('v1', 'v2');
    const v2 = fila('v2', 'v3');
    const v3 = fila('v3');
    const otro = fila('otro');
    expect(agruparRevisiones([v1, otro, v3, v2])).toEqual([
      { vigente: otro, anteriores: [] },
      { vigente: v3, anteriores: [v2, v1] },
    ]);
  });

  it('una fila cuya sucesora no está en la lista se muestra, no se esconde', () => {
    expect(agruparRevisiones([fila('huerfana', 'no-esta')])).toEqual([
      { vigente: fila('huerfana', 'no-esta'), anteriores: [] },
    ]);
  });

  it('las filas legacy (sin enlace) siguen apareciendo', () => {
    const legacy = { id: 'legacy' };
    expect(agruparRevisiones([legacy])).toEqual([
      { vigente: legacy, anteriores: [] },
    ]);
  });

  it('un ciclo en los datos no cuelga la lista', () => {
    // No lo puede producir el registro, pero la UI no debe depender de eso.
    expect(agruparRevisiones([fila('a', 'b'), fila('b', 'a')])).toEqual([]);
  });
});
