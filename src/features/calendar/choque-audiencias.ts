/**
 * Choques de horario entre audiencias: la regla, sin base ni sesión.
 *
 * Regla acordada con el dueño el 2026-11-03:
 * - **Quién choca:** dos audiencias del mismo operador (`Case.operatorId`),
 *   dentro del mismo centro. `designatedOperator` es texto libre y no sirve
 *   para comparar.
 * - **Duración:** se guarda solo la hora de inicio, así que cada audiencia
 *   ocupa `DURACION_AUDIENCIA_MINUTOS` desde que empieza. Dos audiencias chocan
 *   si sus inicios están a menos de esa distancia.
 * - **Efecto:** es un aviso que deja guardar igual, porque la duración es una
 *   suposición y no debe impedir programar una audiencia legítima.
 * - **Privacidad:** si quien programa no alcanza a ver el otro caso, el aviso
 *   dice la hora y nada más: ni radicado ni deudor.
 *
 * Una audiencia del mismo día **sin hora registrada** (filas anteriores a
 * `hearingTime`) se informa como posible choque: no se puede descartar.
 *
 * Archivo sin `'use server'`: lo usa la server action y lo prueban los tests.
 */

import { audienciaVigente, claveDia, type CamposAudiencia } from './audiencia';

/** Cuánto se supone que dura una audiencia. Cambiarla acá cambia la regla. */
export const DURACION_AUDIENCIA_MINUTOS = 60;

/** `"09:30"` → 570. `null` si no es una hora `HH:MM` válida. */
export function minutosDelDia(hora: string | null | undefined): number | null {
  const partes = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hora ?? '');
  return partes ? Number(partes[1]) * 60 + Number(partes[2]) : null;
}

export interface CandidatoChoque extends CamposAudiencia {
  id: string;
  caseNumber: string;
  debtorName: string;
}

export interface Choque {
  /** Hora de la otra audiencia; `null` si no tiene hora registrada. */
  hora: string | null;
  /** Datos del otro caso, solo si quien programa lo alcanza a ver. */
  caso: { caseNumber: string; debtorName: string } | null;
}

/**
 * Las audiencias de `candidatos` que chocan con la que se quiere programar en
 * `fecha` (`YYYY-MM-DD`, hora de Colombia) a `hora`. Los candidatos ya vienen
 * filtrados por centro y operador; acá se decide el día y la hora.
 */
export function detectarChoques<T extends CandidatoChoque>(params: {
  fecha: string;
  hora: string;
  candidatos: T[];
  esVisible: (candidato: T) => boolean;
  duracionMinutos?: number;
}): Choque[] {
  const {
    fecha,
    hora,
    candidatos,
    esVisible,
    duracionMinutos = DURACION_AUDIENCIA_MINUTOS,
  } = params;
  const inicio = minutosDelDia(hora);
  if (inicio === null) return [];

  const choques: Choque[] = [];
  for (const candidato of candidatos) {
    const audiencia = audienciaVigente(candidato);
    if (!audiencia || claveDia(audiencia.fecha) !== fecha) continue;

    const otra = minutosDelDia(audiencia.hora);
    if (otra !== null && Math.abs(otra - inicio) >= duracionMinutos) continue;

    choques.push({
      hora: otra === null ? null : audiencia.hora,
      caso: esVisible(candidato)
        ? {
            caseNumber: candidato.caseNumber,
            debtorName: candidato.debtorName,
          }
        : null,
    });
  }

  // Primero las que tienen hora, en orden; al final las del día sin hora.
  return choques.sort((a, b) =>
    (a.hora ?? '99:99').localeCompare(b.hora ?? '99:99'),
  );
}
