/**
 * Numeración automática de casos: `INSOL-000001`, `CONC-000001`,
 * `APOYO-000001`, una secuencia por servicio y por centro.
 *
 * El número se calcula leyendo el último y sumando uno, y lo protege el índice
 * único `[caseNumber, tenantId]`. Dos altas simultáneas del mismo tipo leen el
 * mismo último número: la segunda choca con el índice (P2002). Antes ese
 * choque llegaba al usuario como un error y tenía que volver a enviar el
 * formulario; ahora se recalcula el número y se reintenta la transacción
 * entera, que no dejó nada escrito (C7 de la auditoría previa).
 *
 * Un número escrito a mano no se reintenta: si choca, el usuario tiene que
 * saber que ese número ya existe.
 *
 * Archivo sin `'use server'`: lo importa `createCase`.
 */

import { Prisma } from '@prisma/client';

import prisma from '@/lib/prisma';
import { incluyendoPapelera } from '@/lib/papelera';

/** Intentos ante choques del número. Cubre ráfagas de altas con margen. */
export const MAX_INTENTOS_NUMERACION = 5;

export type PrefijoDeCaso = 'INSOL' | 'CONC' | 'APOYO';

export function prefijoDeCaso(tipo: string | undefined): PrefijoDeCaso {
  if (tipo === 'CONCILIATION') return 'CONC';
  if (tipo === 'SUPPORT_AGREEMENT') return 'APOYO';
  return 'INSOL';
}

/**
 * El número siguiente al último caso del mismo prefijo en el centro.
 * `incluyendoPapelera`: el número de un caso en la papelera sigue ocupado
 * (índice único). Sin esto la extensión lo ocultaría y se repetiría.
 */
export async function siguienteNumeroDeCaso(
  tenantId: string,
  prefijo: PrefijoDeCaso,
): Promise<string> {
  const ultimo = await prisma.case.findFirst({
    where: {
      tenantId,
      caseNumber: { startsWith: `${prefijo}-` },
      ...incluyendoPapelera,
    },
    orderBy: { createdDate: 'desc' },
    select: { caseNumber: true },
  });
  const ultimoNumero = ultimo?.caseNumber
    ? parseInt(ultimo.caseNumber.split('-')[1]) || 0
    : 0;
  return `${prefijo}-${(ultimoNumero + 1).toString().padStart(6, '0')}`;
}

/** El error es el choque con el índice único del número de caso. */
export function esChoqueDeNumeroDeCaso(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  ) {
    return false;
  }
  const target = error.meta?.target;
  const campos = Array.isArray(target) ? target.map(String) : [String(target)];
  return campos.some((campo) => campo.includes('caseNumber'));
}

/**
 * Ejecuta `crear` con un número de caso libre. Con número manual lo usa tal
 * cual, una vez. Con número automático, ante un choque recalcula y reintenta
 * hasta `MAX_INTENTOS_NUMERACION` veces; cualquier otro error sube igual.
 *
 * `crear` tiene que ser una transacción completa: si falla, no deja nada.
 */
export async function conNumeroDeCasoLibre<T>(opciones: {
  tenantId: string;
  tipo: string | undefined;
  numeroManual?: string | null;
  crear: (numero: string) => Promise<T>;
}): Promise<{ resultado: T; numero: string }> {
  const { tenantId, tipo, numeroManual, crear } = opciones;
  if (numeroManual) {
    return { resultado: await crear(numeroManual), numero: numeroManual };
  }

  const prefijo = prefijoDeCaso(tipo);
  for (let intento = 1; ; intento++) {
    const numero = await siguienteNumeroDeCaso(tenantId, prefijo);
    try {
      return { resultado: await crear(numero), numero };
    } catch (error) {
      if (esChoqueDeNumeroDeCaso(error) && intento < MAX_INTENTOS_NUMERACION) {
        continue;
      }
      throw error;
    }
  }
}
