'use client';

import type { FieldError, UseFormReturn } from 'react-hook-form';

/**
 * Error de un campo registrado con `register` (sin `FormField`), para los
 * repetidores y las fechas de conciliación y apoyo.
 *
 * Antes esos campos no mostraban su error: una cláusula agregada sin número
 * bloqueaba "Crear Caso" con un aviso genérico y nada en pantalla decía cuál
 * era el campo (revisión general 2026-12-05, 🟡-13). Con `aria-invalid` el
 * campo se pinta en rojo (estilos de `Input`/`Textarea`) y el wizard lo
 * enfoca al fallar el envío (`enfocarPrimerError` busca `aria-invalid`).
 *
 * Se llama desde el `map` de cada repetidor, por eso es una función sobre el
 * contexto del formulario y no un hook.
 */
export function errorDeCampo(
  form: Pick<UseFormReturn, 'getFieldState' | 'formState'>,
  nombre: string,
): {
  error: FieldError | undefined;
  idMensaje: string;
  aria: { 'aria-invalid'?: true; 'aria-describedby'?: string };
} {
  const { error } = form.getFieldState(nombre, form.formState);
  const idMensaje = `${nombre}-error`;
  return {
    error,
    idMensaje,
    aria: error ? { 'aria-invalid': true, 'aria-describedby': idMensaje } : {},
  };
}

export function MensajeDeCampo({
  error,
  id,
}: Readonly<{ error: FieldError | undefined; id: string }>) {
  if (!error?.message) return null;
  return (
    <p id={id} className="text-destructive mt-1 text-xs">
      {error.message}
    </p>
  );
}
