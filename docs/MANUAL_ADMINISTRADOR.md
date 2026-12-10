# Manual de administrador

Para quien administra INSOLVENTIC en un centro de conciliación. Complementa
dos documentos:

- el [manual de usuario](./MANUAL_USUARIO.md), que cubre el uso diario y al
  que este manual remite en vez de repetirlo;
- el [RUNBOOK](./RUNBOOK.md), que cubre la operación técnica: cuentas,
  despliegue, base de datos, incidentes.

Hay dos papeles distintos, y cada sección dice cuál le toca:

| Papel                        | Quién                                                  | Qué hace                                                                                     |
| ---------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| **Administrador del centro** | Una persona del centro con el rol **Administrador**    | Usuarios, roles, papelera, auditoría. Todo desde la aplicación.                              |
| **Administrador técnico**    | ⟨COMPLETAR: quién queda a cargo después de la entrega⟩ | Firmas, membrete, variables de entorno, base de datos, Drive. Necesita acceso a las cuentas. |

Cada centro es independiente: un administrador ve y administra solo los
usuarios, roles y casos de su centro.

---

## 1. Usuarios _(administrador del centro)_

La pantalla es **Usuarios** (manual de usuario §10). Pide los permisos
`Ver usuarios`, `Crear usuarios`, `Editar usuarios` y `Eliminar usuarios`,
según la acción.

### 1.1 Dar de alta a una persona

1. **Usuarios → Nuevo Usuario.** Hay que llenar todos los campos, marcados
   con `*`: nombre, correo, teléfono, tarjeta profesional, dirección y rol.
2. El sistema crea la cuenta con una contraseña al azar que nadie conoce, y
   le envía a esa persona un correo con un enlace de activación. El enlace
   vale **48 horas**, y con él la persona fija su contraseña.
3. **Hasta que la fije, no puede entrar con ninguna contraseña:** el inicio
   de sesión le responde «Credenciales inválidas», igual que ante una
   contraseña equivocada, y cada intento cuenta para el bloqueo de §1.4 (5
   en 15 minutos). Conviene decírselo al darla de alta: que no pruebe
   contraseñas, que abra el correo.
4. **Si quedó bloqueada** por probar, que espere los minutos que indica el
   mensaje. Mientras tanto puede fijar su contraseña con el enlace de
   activación o con **¿Olvidó su contraseña?**, que no dependen de ese
   bloqueo; el del inicio de sesión sigue hasta que pasen esos minutos.

El correo sale de la cuenta de Google del sistema (RUNBOOK §0). Si no llega:

- **Pedirle a la persona que mire la carpeta de spam.**
- **Si no está ahí:** que entre a la aplicación, elija su centro y use
  **¿Olvidó su contraseña?** con el correo con que se la dio de alta. Ese
  enlace vale **30 minutos**.
- **Si tampoco llega ese correo,** es un problema del envío: avisar al
  administrador técnico (RUNBOOK §3.5).

**Si el correo de alta no salió,** la aplicación lo avisa al crear la cuenta,
con un aviso amarillo en lugar del de éxito. La cuenta queda creada igual: hay
que decirle a la persona que use **¿Olvidó su contraseña?** como arriba. No
hace falta borrar la cuenta y crearla otra vez. Si el aviso aparece en todas
las altas, el envío de correo está caído: avisar al administrador técnico
(RUNBOOK §3.5).

Que el correo haya salido no asegura que llegue: si alguien dice que no
recibió nada, el camino es el de arriba.

### 1.2 Editar una cuenta

- Se pueden cambiar los datos, el correo y el rol.
- **Cambio de correo:** la dirección anterior recibe un aviso, y la
  auditoría guarda las dos direcciones.
- Los cambios de rol y de permisos tienen límites, que están en §2.3.

### 1.3 Eliminar una cuenta

La eliminación es **definitiva**: no hay papelera de usuarios. La auditoría
conserva el nombre de quien hizo cada acción, así que el historial no se
pierde.

No se puede eliminar:

- la propia cuenta;
- una cuenta con permisos que quien elimina no tiene;
- al último Administrador del centro;
- **una cuenta que es operadora de algún caso**, incluidos los que están en
  la papelera. El diálogo de eliminar muestra cuántos casos son y no deja
  continuar, y si la lista estaba desactualizada el mensaje dice cuántos
  casos son y cuántos están en la papelera. Hay que reasignar antes el
  operador de esos casos, desde la edición del caso. Los de la papelera se
  restauran para reasignarlos, o se eliminan definitivamente (§3).

### 1.4 Contraseñas y sesiones

- **La contraseña la fija cada persona.** El administrador no la ve ni la
  puede escribir. Para recuperarla, la persona usa **¿Olvidó su
  contraseña?**.
- **La sesión se cierra a los 15 minutos sin actividad,** con un aviso 2
  minutos antes que permite extenderla. Con uso continuo dura como máximo 7
  días. Cambiar o recuperar la contraseña cierra las sesiones abiertas en
  otros equipos.
- **Si se pierde un equipo con una sesión abierta,** la persona cambia su
  contraseña. Si no puede, se le pide al administrador técnico que cierre
  sus sesiones: existe la función en el servidor, pero no tiene botón en la
  aplicación.
- **Bloqueo por intentos fallidos:** con **5 contraseñas equivocadas en 15
  minutos**, un correo queda bloqueado desde esa conexión a internet hasta
  que pasan los 15 minutos; los demás usuarios de la oficina siguen
  entrando. Con **30 fallos en 15 minutos** desde una misma conexión,
  sumando todos los correos, se bloquea la conexión entera. Los ingresos
  correctos no cuentan. Ver la guía de soporte, pregunta S-2.

### 1.5 Términos de uso y política de privacidad

La columna **Términos** de **Usuarios** muestra si cada persona aceptó la
versión vigente (manual de usuario §1.1 y §10).

Cuando cambia la versión de alguno de los dos textos, todos los usuarios
vuelven a aceptarlo la próxima vez que entran. Publicar una versión nueva es
un cambio de código, que hace el administrador técnico. Cambian la versión y
el hash del texto, y queda registro de quién aceptó cada versión.

---

## 2. Roles y permisos _(administrador del centro)_

La pantalla es **Usuarios → Roles y Permisos** (manual de usuario §10).

### 2.1 Los roles

Cada centro arrancó con 6 roles: Administrador, Operadora de Insolvencia,
Abogado, Asistente Legal, Secretaria y Usuario. Qué hace cada uno está en el
manual de usuario §2.

Los roles son **del centro**: crear, editar o borrar un rol en un centro no
afecta al otro. Los cambios que se hacen desde la aplicación son los que
valen. Los roles iniciales del código (`src/prisma/seed.ts`) no se vuelven a
aplicar sobre un centro que ya existe.

### 2.2 Los permisos

Son 34, agrupados por módulo (`src/lib/permissions.ts`):

| Módulo           | Permisos                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Usuarios y roles | Ver, Crear, Editar y Eliminar usuarios; Ver, Crear, Editar y Eliminar roles                                                                                        |
| Casos            | Ver, Crear, Editar y Eliminar casos; **Cambiar fase de casos**; **Eliminar casos definitivamente**; Ver todos los casos; Ver casos propios; Ver casos como cliente |
| Acreedores       | Ver, Crear, Editar y Eliminar acreedores                                                                                                                           |
| Deudores         | Ver, Crear, Editar y Eliminar deudores                                                                                                                             |
| Documentos       | Ver documentos; Generar documentos                                                                                                                                 |
| Notificaciones   | Ver, Editar y Gestionar notificaciones                                                                                                                             |
| Otros            | Ver auditoría; Ver calendario; Ver reportes; Registrar pagos                                                                                                       |

Lo que no se deduce del nombre:

- **Qué casos ve cada quien lo deciden tres permisos de alcance:**
  - **Ver todos los casos:** los del centro entero.
  - **Ver casos propios:** los casos en los que la persona es la operadora.
  - **Ver casos como cliente:** los casos del deudor registrado con el
    mismo correo que la cuenta. Si no hay un deudor con ese correo, la
    persona no ve ningún caso.

  Si un rol tiene más de uno, manda el más amplio. `Ver casos` sin ninguno
  de los tres no alcanza para ver expedientes.

- **Editar casos** incluye programar, reprogramar y cancelar audiencias, y
  da acceso al calendario aunque el rol no tenga `Ver calendario`. Lo que ve
  ahí queda limitado a los casos que ya puede ver.
- **Cambiar fase de casos** mueve un caso de una fase a otra (Admisión,
  Acuerdo, Fracaso…). Cada cambio puede generar documentos y queda en la
  auditoría del caso. Hasta la versión 1.0.0 lo daba **Editar casos**; al
  actualizar, todo rol que tenía **Editar casos** recibió también este
  permiso, así que nadie lo perdió. Quítelo de los roles que deban corregir
  datos sin mover el trámite.
- **Eliminar casos** manda a la papelera y restaura. **Eliminar casos
  definitivamente** borra desde la papelera y no tiene vuelta atrás: déjelo
  solo en el rol Administrador (§3).

### 2.3 Límites

Nadie puede usar la gestión de usuarios o de roles para darse más acceso:

- nadie cambia su propio rol;
- solo se asignan roles, o se agregan a un rol permisos, que quien lo hace
  ya tiene;
- al último Administrador del centro no se le puede quitar el rol.

Los intentos rechazados quedan en los registros técnicos (Sentry), no en la
auditoría de la aplicación.

---

## 3. Papelera y supresión de datos _(administrador del centro)_

El uso de la papelera está en el manual de usuario §4.3.1. Lo que le toca al
administrador:

- **Restaurar** devuelve el caso tal como estaba.
- **Eliminar definitivamente** borra el caso y todo lo que cuelga de él en
  la base: deudas, bienes, procesos judiciales, libranzas, servicios
  suspendidos, personas a cargo, apoderados, pagos, documentos registrados y
  notificaciones. Pide escribir el
  número del caso y queda en la auditoría como «Eliminación definitiva».
- **La carpeta de Google Drive del caso no se borra.** Los documentos ya
  subidos siguen en Drive, y hay que borrarlos a mano: los borra el
  administrador técnico o quien tenga acceso a la cuenta de Drive.
- **Un deudor con casos no se puede eliminar**, aunque los casos estén en la
  papelera.

Las solicitudes de supresión de datos personales (derechos ARCO) siguen
`docs/PROCEDIMIENTO_ARCO.md`. La eliminación definitiva existe para poder
cumplirlas. Ese procedimiento tiene `⟨COMPLETAR⟩` que define el centro: quién
recibe la solicitud, cómo se verifica la identidad, el plazo de respuesta y
dónde se registra.

---

## 4. Auditoría _(administrador del centro)_

Qué registra y cómo se filtra: manual de usuario §11. Para el administrador
importan dos cosas:

- **No registra el inicio ni el cierre de sesión.**
- **Es la evidencia de las supresiones**: una eliminación definitiva queda
  con fecha, número de caso y quién la hizo.

---

## 5. Firmas, sello y membrete de cada centro _(administrador técnico)_

Los documentos llevan dos cosas de cada centro, que se guardan en lugares
distintos.

**El membrete:** nombre, dirección, teléfono, resoluciones de habilitación,
director y operadora.

- Está escrito en el código, en `src/lib/membrete-centro.ts`.
- Cambiar un dato, por ejemplo un director nuevo, es un cambio de código con
  su despliegue.
- Si falta un dato, el documento no se genera y el usuario ve cuál falta. Es
  a propósito: un documento con la habilitación de otro centro sería falso.

**Las firmas y el sello:**

- Viven en la base, en la tabla `imagenes_privadas`: firma de la operadora y
  del director de cada centro, y el sello de Constructores de Paz.
- Se cargan con un script, como indica el RUNBOOK §7.3. El repositorio es
  público, así que nunca van en el código.
- Si a un centro le falta una, ese centro no genera documentos, y el usuario
  ve «Falta la firma … Contacta al administrador.».

**Cuándo hay que tocarlos:**

- cambia el director o la operadora: el membrete y su firma;
- cambia la dirección o el teléfono del centro;
- una resolución de habilitación nueva.

---

## 6. Documentos y Google Drive _(los dos)_

- **Dónde quedan los documentos:** en la cuenta de Google del sistema, una
  carpeta por caso. Lo que se genera o se adjunta va siempre a la carpeta
  del caso.
- **Tamaño de los archivos:** cada archivo que se sube, sea comprobante o
  documento, tiene un tope de **4 MB**, y se sube uno por vez. El tope lo
  impone la plataforma; no es una configuración.
- **Generación que queda en curso:** una generación en curso bloquea una
  segunda del mismo tipo sobre el mismo caso. Si quedó colgada, se libera
  sola a los **10 minutos**.
- **Lotes grandes:** la generación desde **Documentos** se parte en tandas
  de 10 plantillas para no pasar el límite de 60 segundos del plan actual de
  Vercel. Lo que queda abierto está en el issue #3.
- **Credenciales de Drive:** si Drive deja de aceptar subidas, la causa más
  común es que venció el acceso. Rotarlo: `docs/RUNBOOK_ROTACION_DRIVE.md`.

---

## 7. Alertas _(administrador técnico)_

- **Cuándo corren:** un proceso diario, a las 3:00 a. m. hora de Colombia,
  genera dos tipos de alerta:
  - las audiencias de las próximas 48 horas;
  - los pagos vencidos.

  Llegan a la campana de la persona operadora del caso (manual de usuario
  §12).

- **Correo:** hoy el envío por correo **está apagado**
  (`ALERTS_EMAIL_ENABLED`). Encenderlo es una decisión, no un arreglo:
  - la cuenta de Gmail tiene un tope de unos 500 correos por día;
  - la primera corrida con correo manda de golpe los avisos acumulados.

  Ver RUNBOOK §3.6.

- **Si el proceso no corre:** nadie lo nota, salvo por la falta de alertas.
  Cómo comprobarlo: RUNBOOK §3.6.

---

## 8. Tareas periódicas _(administrador técnico)_

| Cuándo                                | Qué                                                                    | Dónde                                    |
| ------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------- |
| Cada diciembre, cuando se decreta     | Cargar el SMMLV del año siguiente: de él salen los umbrales de cuantía | RUNBOOK §7.1                             |
| Cuando cambia el personal o el centro | Membrete y firmas                                                      | §5 y RUNBOOK §7.3                        |
| Según la política de cada servicio    | Rotar secretos: base, Drive, correo, firma de sesiones                 | RUNBOOK §5 y `RUNBOOK_ROTACION_DRIVE.md` |
| Cuando cambia un texto legal          | Publicar la versión nueva de términos o política                       | §1.5                                     |
| ⟨COMPLETAR: frecuencia⟩               | Probar la restauración de un respaldo                                  | RUNBOOK §3.1                             |
| ⟨COMPLETAR: frecuencia⟩               | Revisar los errores de producción en Sentry                            | RUNBOOK §1                               |

---

## 9. Agregar un centro nuevo _(desarrollo)_

**No hay pantalla ni procedimiento para agregar un centro.** Los dos centros
actuales están en varios lugares a la vez, y un tercero exige un cambio de
código en todos ellos:

- la fila del centro en la base, con sus roles y permisos;
- las listas de centros del código:
  - el selector de centro del inicio de sesión;
  - los temas de color;
  - los nombres que muestran los correos;
- su membrete y sus imágenes de marca;
- sus firmas;
- su carpeta de Drive.

Hay una trampa ya documentada: en la base, el centro de cada caso se guarda
con un identificador interno, no con el nombre corto del centro. Ver
`docs/CHECKPOINT_2026-10-09.md`. Esa diferencia ya causó dos errores: las
alertas que no salían (#225) y el enlace de activación de usuarios nuevos que
no abría (#237).

---

## 10. A quién acudir

| Problema                                                                            | Quién                                                           |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Usuarios, roles, papelera, dudas de uso                                             | Administrador del centro                                        |
| Todo lo demás: errores, documentos que no salen, Drive, correo, la aplicación caída | Administrador técnico, siguiendo el RUNBOOK                     |
| Contactos con nombre y teléfono                                                     | `docs/CONTACTOS.local.md`, fuera del repositorio (RUNBOOK §0.1) |
