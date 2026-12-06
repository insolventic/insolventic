/**
 * Mensajes del aviso «Campos incompletos», compartidos por el alta y la
 * edición de casos.
 *
 * El aviso lista lo que falta. Un campo con error de primer nivel trae su
 * propio mensaje del esquema; los arreglos (acreedores, bienes, cláusulas,
 * menores) traen el error por fila y sin mensaje de primer nivel, así que sin
 * una entrada acá el aviso no decía nada útil.
 *
 * Vivía dentro de `create-case-dialog.tsx`. Se movió aquí cuando la edición
 * empezó a avisar sus errores: antes fallaba en silencio (revisión general
 * 2026-12-05, 🟠-15).
 */
export const FRIENDLY_ERROR_MESSAGES: Record<string, string> = {
  debtorId: 'Debe seleccionar un deudor',
  type: 'Debe seleccionar el tipo de caso',
  operatorId: 'Debe asignar un operador',
  applicantScope: 'Debe seleccionar el ámbito de aplicación',
  debts: 'Revise la información de acreedores',
  assets: 'Revise la información de bienes',
  totalDebt: 'La deuda total es requerida',
  notificationAddress: 'Dirección de notificación requerida',
  notificationCity: 'Ciudad de notificación requerida',
  notificationEmail: 'Correo de notificación requerido',
  applicantSignatureName: 'Nombre del firmante requerido',
  applicantSignatureId: 'Identificación del firmante requerida',
  // Repetidores de conciliación y apoyo: el error llega por fila, sin mensaje
  // de primer nivel, así que sin estas entradas el aviso salía genérico.
  concMenoresAlimentos:
    'Menores (alimentos): cada registro agregado necesita el nombre',
  concMenoresUnion:
    'Menores (unión marital): cada registro agregado necesita el nombre',
  concClausulasAcuerdo:
    'Cláusulas del acuerdo: cada cláusula agregada necesita número y texto',
  concClausulasAdicionalesAlimentos:
    'Cláusulas adicionales de alimentos: cada una necesita número y texto',
  concClausulasAdicionalesUnion:
    'Cláusulas adicionales de unión marital: cada una necesita número y texto',
  concClausulasAdicionalesDisolucion:
    'Cláusulas adicionales de disolución: cada una necesita número y texto',
  apoyoClausulas:
    'Cláusulas del acuerdo: cada cláusula agregada necesita número y texto',
};

/** Un mensaje por campo con error, en el orden en que llegan. */
export function mensajesDeError(errors: Record<string, unknown>): string[] {
  const mensajes: string[] = [];
  for (const [campo, valor] of Object.entries(errors)) {
    const amigable = FRIENDLY_ERROR_MESSAGES[campo];
    if (amigable) {
      mensajes.push(amigable);
    } else {
      const err = valor as { message?: unknown } | undefined;
      if (typeof err?.message === 'string' && err.message) {
        mensajes.push(err.message);
      }
    }
  }
  return mensajes;
}
