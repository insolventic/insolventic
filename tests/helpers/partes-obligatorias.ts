import { act, fireEvent } from '@testing-library/react';

import { OBLIGATORIOS_POR_TIPO } from '@/features/case/obligatorios-por-tipo';

/**
 * Llena los obligatorios de conciliación y de apoyo que estén en pantalla
 * (obligatorios-por-tipo.ts). Los wizards solo montan la pestaña activa, así
 * que se llama en cada vuelta del recorrido, antes de «Siguiente».
 */
export async function llenarPartesObligatoriasVisibles() {
  for (const { campo } of Object.values(OBLIGATORIOS_POR_TIPO).flat()) {
    const input = document.getElementById(campo) as HTMLInputElement | null;
    if (input && !input.value) {
      await act(async () => {
        fireEvent.change(input, { target: { value: 'Dato de prueba' } });
      });
    }
  }
}
