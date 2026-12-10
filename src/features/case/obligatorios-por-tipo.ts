/**
 * Campos obligatorios que dependen del tipo de caso.
 *
 * Los formularios de conciliación y de acuerdo de apoyo marcaban con «*» las
 * partes del trámite, pero ninguna capa lo exigía: todos los `conc*`/`apoyo*`
 * son opcionales en el esquema porque los comparten los tres tipos. La
 * Solicitud se genera al crear el caso, y salía con el convocado o el
 * prestador en blanco (revisión general 2026-12-05, 🟡-3).
 *
 * Las reglas viven aquí y se aplican igual en el cliente (resolver del alta y
 * de la edición) y en el servidor (`createCase` y `updateCase`): un POST
 * directo a la action no las salta. El esquema decide por el `type` que llega
 * en el payload; en la edición ese dato lo manda el cliente, así que
 * `updateCase` vuelve a comprobar con el tipo guardado del caso
 * (`primerObligatorioIncumplido`).
 *
 * Alta: el campo tiene que venir con texto.
 * Edición: solo se rechaza el campo que llega vacío. Uno que no llega no se
 * toca (el formulario de pre-generación manda solo lo suyo).
 *
 * Archivo sin `'use server'`: lo importan esquemas, componentes y actions.
 */

import type { z } from 'zod';

export interface CampoObligatorio {
  campo: string;
  mensaje: string;
}

export const OBLIGATORIOS_POR_TIPO: Readonly<
  Record<'CONCILIATION' | 'SUPPORT_AGREEMENT', readonly CampoObligatorio[]>
> = {
  CONCILIATION: [
    {
      campo: 'concConvocadoName',
      mensaje: 'Ingrese el nombre o la razón social del convocado',
    },
    {
      campo: 'concConvocadoId',
      mensaje: 'Ingrese el número de identificación del convocado',
    },
  ],
  SUPPORT_AGREEMENT: [
    {
      campo: 'apoyoBeneficiarioName',
      mensaje: 'Ingrese el nombre del beneficiario',
    },
    {
      campo: 'apoyoBeneficiarioId',
      mensaje: 'Ingrese el número de identificación del beneficiario',
    },
    {
      campo: 'apoyoPrestadorName',
      mensaje: 'Ingrese el nombre del prestador de apoyo',
    },
    {
      campo: 'apoyoPrestadorId',
      mensaje: 'Ingrese el número de identificación del prestador de apoyo',
    },
  ],
};

export type ModoDeValidacion = 'alta' | 'edicion';

function leer(datos: unknown, clave: string): unknown {
  return datos && typeof datos === 'object'
    ? (datos as Record<string, unknown>)[clave]
    : undefined;
}

/** true si el campo, en este modo, cumple la regla. */
export function cumpleObligatorio(
  datos: unknown,
  campo: string,
  modo: ModoDeValidacion,
): boolean {
  const valor = leer(datos, campo);
  if (modo === 'edicion' && valor === undefined) return true;
  return typeof valor === 'string' && valor.trim().length > 0;
}

/**
 * El primer obligatorio del tipo que los datos no cumplen, o `null`. Un tipo
 * sin obligatorios (insolvencia, o uno desconocido) siempre cumple.
 */
export function primerObligatorioIncumplido(
  datos: unknown,
  tipo: string,
  modo: ModoDeValidacion,
): CampoObligatorio | null {
  const campos =
    OBLIGATORIOS_POR_TIPO[tipo as keyof typeof OBLIGATORIOS_POR_TIPO];
  return (
    campos?.find(({ campo }) => !cumpleObligatorio(datos, campo, modo)) ?? null
  );
}

/**
 * El esquema con una regla por campo obligatorio de cada tipo. `when` hace
 * que la regla corra aunque otro campo del formulario tenga errores: sin él,
 * Zod 4 se la salta y el «*» no se marcaría hasta corregir todo lo demás.
 */
export function conObligatoriosPorTipo<T extends z.ZodObject>(
  esquema: T,
  modo: ModoDeValidacion,
): T {
  let resultado = esquema;
  for (const [tipo, campos] of Object.entries(OBLIGATORIOS_POR_TIPO)) {
    for (const { campo, mensaje } of campos) {
      resultado = resultado.refine(
        (datos) =>
          leer(datos, 'type') !== tipo || cumpleObligatorio(datos, campo, modo),
        { message: mensaje, path: [campo], when: () => true },
      ) as T;
    }
  }
  return resultado;
}
