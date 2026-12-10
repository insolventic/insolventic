/**
 * Textos que las actions de usuarios devuelven a la pantalla. Van aparte de
 * `actions.ts` porque un archivo `'use server'` solo puede exportar funciones
 * async, y estos se prueban directo.
 */

/**
 * Lo que ve quien crea la cuenta cuando el correo de activación no salió. La
 * cuenta ya existe y el enlace ya se guardó: no es un error del alta, pero sin
 * el correo la persona no tiene cómo entrar si nadie le avisa.
 */
export function avisoCorreoDeActivacionNoEnviado(email: string): string {
  return `No se pudo enviar el correo de activación a ${email}. En la lista de usuarios, use «Reenviar enlace de activación» en esa cuenta: lo puede copiar y hacérselo llegar por otro medio. Si el correo sigue sin salir, avise al soporte técnico.`;
}

export const SIN_PERMISO_PARA_ACTIVAR =
  'No tiene permiso para reenviar enlaces de activación (Editar usuarios).';

export const CUENTA_YA_ACTIVADA =
  'Esta cuenta ya está activada. Si la persona no recuerda su contraseña, puede usar «¿Olvidó su contraseña?» al iniciar sesión.';

/**
 * Por qué no se puede eliminar a quien opera casos, y qué hacer. Los de la
 * papelera no se reasignan desde ahí: hay que restaurarlos o eliminarlos
 * definitivamente.
 */
export function mensajeOperadorConCasos(
  nombre: string,
  casos: number,
  enPapelera: number,
): string {
  const uno = casos === 1;
  const detalle =
    enPapelera === 0
      ? ''
      : enPapelera === casos
        ? uno
          ? ', que está en la papelera'
          : ', todos en la papelera'
        : ` (${enPapelera} en la papelera)`;
  const papelera =
    enPapelera === 0
      ? ''
      : enPapelera === 1
        ? ' El de la papelera hay que restaurarlo para reasignarlo, o eliminarlo definitivamente.'
        : ' Los de la papelera hay que restaurarlos para reasignarlos, o eliminarlos definitivamente.';
  return `${nombre} es operador de ${casos} ${uno ? 'caso' : 'casos'}${detalle}. ${uno ? 'Reasígnelo' : 'Reasígnelos'} a otra persona antes de eliminar la cuenta.${papelera}`;
}
