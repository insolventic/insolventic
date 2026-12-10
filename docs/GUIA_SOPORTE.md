# Guía de soporte y preguntas frecuentes

Para quien atiende las consultas de los usuarios de INSOLVENTIC: qué
preguntar, qué responder y cuándo pasarle el problema al administrador
técnico.

- Las respuestas a dudas de uso están en el [manual de usuario](./MANUAL_USUARIO.md).
- Las tareas del administrador del centro están en el [manual de administrador](./MANUAL_ADMINISTRADOR.md).
- El diagnóstico técnico está en el [RUNBOOK](./RUNBOOK.md) §1. Esta guía
  termina donde empieza el RUNBOOK.

---

## 1. Antes de responder

**Qué pedir siempre:**

- el centro (Armonía o Constructores de Paz) y el correo con que entra la
  persona;
- el número del caso, si el problema es con un caso o un documento;
- el texto exacto del mensaje, o una captura de pantalla;
- cuándo pasó, con la hora aproximada: la necesita el administrador técnico
  para buscar el error.

**Qué no pedir nunca:** la contraseña. Nadie del soporte la necesita, y el
administrador tampoco la puede ver.

**Quién resuelve:**

| Nivel                           | Quién                                     | Resuelve                                                                 |
| ------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------ |
| **1. Soporte**                  | ⟨COMPLETAR: quién atiende en cada centro⟩ | Lo que está en esta guía como «se resuelve acá»                          |
| **2. Administrador del centro** | La persona con rol Administrador          | Usuarios, roles, permisos, papelera                                      |
| **3. Administrador técnico**    | ⟨COMPLETAR⟩                               | Lo que esta guía marca «escalar»: firmas, Drive, correo, errores, caídas |

Plazo de respuesta acordado: ⟨COMPLETAR⟩. Los teléfonos no van en este
documento, que es público: van en `docs/CONTACTOS.local.md` (RUNBOOK §0.1).

---

## 2. Ingreso y sesión

**S-1. «No puedo entrar.»**

- Confirmar que eligió **su** centro en la pantalla de inicio. Las cuentas
  son por centro: un correo dado de alta en Armonía no entra por
  Constructores de Paz.
- Si no recuerda la contraseña: **¿Olvidó su contraseña?** El enlace
  llega por correo y vale 30 minutos.
- **Si es una cuenta nueva,** puede que todavía no la haya activado. Hasta
  entonces la cuenta tiene una contraseña al azar que nadie conoce, y el
  sistema responde «Credenciales inválidas» a cualquier contraseña: no dice
  que falte activarla. La contraseña se fija con el enlace del correo de
  activación (48 horas) o con **¿Olvidó su contraseña?** (30 minutos); si
  no le llegó el correo, ver S-3.
- Cada intento con «Credenciales inválidas» cuenta para el bloqueo: si ya
  ve «Demasiados intentos», ver S-2. Puede fijar la contraseña mientras
  espera, pero no entrar hasta que pasen los minutos.

**S-2. «Demasiados intentos de inicio de sesión. Intente nuevamente en N minutos.»**

- Aparece tras **5 contraseñas equivocadas en 15 minutos** con un mismo
  correo desde una misma conexión a internet. Los ingresos correctos no
  cuentan, y uno correcto borra los fallos anteriores de esa cuenta.
- El bloqueo es de ese correo en esa conexión: las demás personas de la
  oficina siguen entrando con normalidad.
- También aparece, para todos los de una conexión, tras **30 fallos en 15
  minutos** desde esa conexión, sumando todos los correos.
- **Se resuelve acá:** esperar los minutos que indica el mensaje. No hay
  forma de desbloquearlo antes. Si la persona no recuerda la contraseña,
  mientras espera puede pedir una nueva con **¿Olvidó su contraseña?**.
- **Escalar** si le pasa a varias personas de un mismo centro a la vez, o a
  alguien que asegura no haberse equivocado: puede ser alguien probando
  contraseñas ajenas (RUNBOOK §3.7).

**S-3. «No me llegó el correo de activación.»**

- Mirar la carpeta de spam.
- Si no está, o el enlace (48 horas) venció: quien administra el centro usa
  **Reenviar enlace de activación** en la fila de la cuenta, en **Usuarios**
  (MANUAL_ADMINISTRADOR §1.1). Genera un enlace nuevo, lo envía y lo muestra
  para copiarlo y hacerlo llegar por otro medio. El anterior deja de servir.
- Si al crear la cuenta el administrador vio el aviso amarillo «sin correo de
  activación», el correo nunca salió: es el mismo camino, copiando el enlace.
- **Escalar** si tampoco llega el correo de recuperación (RUNBOOK §3.5).

**S-4. «Me sacó del sistema.»**

- Sin actividad, la sesión se cierra a los **15 minutos**, con un aviso 2
  minutos antes. Es a propósito.
- «Sesión inválida. Inicie sesión nuevamente.»: la contraseña se cambió
  desde otro equipo. Basta con volver a entrar.

**S-5. «Me pide aceptar los términos otra vez.»**
Cambió la versión de los términos de uso o de la política de privacidad, y
cada versión se acepta una vez (manual de usuario §1.1). Es normal.

---

## 3. Casos

**S-6. «No veo un caso.»** En orden:

1. **¿Es de su centro?** Cada centro ve solo sus casos.
2. **¿Su rol lo deja verlo?** Según el rol, se ven todos los casos del
   centro, solo los propios o solo los de su deudor (manual de
   administrador §2.2). Lo ajusta el administrador del centro.
3. **¿Está en la papelera?** Un caso eliminado no aparece en listados,
   búsquedas, reportes ni alertas. Quien puede eliminar casos lo ve en
   **Gestión de Casos → Papelera**.

**S-7. «No puedo editar un caso.»**

- Un caso cerrado no se edita.
- O el rol no tiene `Editar casos`.

**S-8. «Borré un caso sin querer.»**

- Está en la papelera: **Gestión de Casos → Papelera → Restaurar**, y vuelve
  tal como estaba (manual de usuario §4.3.1).
- Si se eliminó **definitivamente**, no se recupera desde la aplicación.
  **Escalar**: solo un respaldo de la base podría tenerlo, y restaurar uno
  afecta a todo el centro.

**S-9. «No me deja eliminar un deudor.»**
«Este deudor tiene N expedientes (incluidos los de la papelera). Elimine
primero sus casos.» Es a propósito: eliminar un deudor ya no se lleva sus
expedientes.

**S-10. «Al programar la audiencia sale un recuadro amarillo.»**

- Es el aviso de choque de horario: la persona operadora del caso ya tiene
  otra audiencia a menos de una hora, o una ese día sin hora registrada.
- Se puede guardar igual. Si el choque es real, se reprograma una de las dos
  audiencias (manual de usuario §4.5).

**S-11. «Un monto quedó mal.»**

- Los montos se escriben con puntos de miles: `1.500.000`.
- **Escalar** si un monto guardado no coincide con el escrito: hubo un error
  de este tipo, ya corregido, y no debe volver.

**S-12. «Cerré el formulario sin querer.»**

- Al abrirlo de nuevo, elegir **Restaurar** en el aviso del borrador.
- El borrador dura 48 horas, en el mismo navegador.
- Los archivos adjuntos hay que volver a cargarlos.

---

## 4. Documentos

**S-13. «El documento no se generó.»** Depende del mensaje:

| Mensaje                                                     | Qué es                                                | Qué hacer                                                                                     |
| ----------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| «Faltan datos del expediente», con una lista de campos      | El caso no tiene datos que la plantilla necesita      | **Se resuelve acá:** completar esos campos en el caso y volver a generar                      |
| «Falta la firma … Contacta al administrador.»               | Al centro le falta cargar una firma o el sello        | **Escalar** (manual de administrador §5). No se resuelve desde el caso                        |
| Falta un dato del centro (dirección, resolución, director…) | El membrete del centro está incompleto                | **Escalar** (manual de administrador §5)                                                      |
| «Ya hay otra generación en curso para este caso»            | Otra persona, u otra pestaña, está generando lo mismo | **Se resuelve acá:** esperar a que termine. Si quedó colgada, se libera sola a los 10 minutos |
| Un error que nombra una plantilla o Google Drive            | Falló la lectura de la plantilla o la subida          | **Escalar** (RUNBOOK §3.3 y §3.4), con el número del caso y la hora                           |

**S-14. «Lleva mucho tiempo generando.»**

- Una generación normal tarda segundos; un lote grande, algunos minutos.
- Pasados **10 minutos** quedó colgada: se libera sola, y se puede volver a
  intentar.
- **Escalar** si vuelve a colgarse con el mismo caso.

**S-15. «El documento salió con rayas \_\_\_\_.»**

- Es a propósito en los datos que se completan a mano en la audiencia: el
  día, mes y hora de la próxima audiencia, a quién se cede la palabra, las
  pruebas y los hechos del Fracaso por Impugnación.
- Si salen rayas en un dato que el caso sí tiene cargado, **escalar**.

**S-16. «No me deja subir un archivo.»**

- «El archivo pesa X MB y el máximo es 4 MB…»: comprimir el PDF o reducir
  la foto. El límite es de la plataforma, no se puede subir.
- Se sube **un archivo por vez**.
- Un archivo cuyo contenido no corresponde a su extensión se rechaza, por
  ejemplo una imagen renombrada a `.pdf`. Hay que subir el archivo
  original.

**S-17. «Subí el comprobante pero no aparece el enlace.»**
Google Drive puede tardar unos segundos. Recargar la pestaña.

---

## 5. Alertas

**S-18. «No me llegan las alertas por correo.»**
Es lo esperado: hoy las alertas llegan solo a la campana. El envío por
correo no está activado.

**S-19. «No me apareció la alerta de una audiencia.»**

- Las alertas se generan una vez al día, a las 3:00 a. m. hora de Colombia,
  para las audiencias de las 48 horas siguientes.
- Le llegan a la persona **operadora del caso**, no a todo el centro.
- No hay alertas de casos cerrados, en la papelera ni de audiencias
  canceladas.
- **Escalar** si nadie del centro recibió ninguna alerta en varios días: el
  proceso diario puede no estar corriendo (RUNBOOK §3.6).

---

## 6. La aplicación no responde

**S-20. «No carga», «da error en todo», «está caída».**

- Preguntar si les pasa a otras personas, y si les pasa en los dos centros.
- **Escalar de inmediato** (RUNBOOK §1). No pedir que vuelvan a intentar en
  bucle: no ayuda.
