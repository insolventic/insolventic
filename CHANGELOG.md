# Changelog

All notable changes to INSOLVENTIC will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- **Salario mínimo de 2027** ($1.927.746, Decreto 1985 de 2026). Los expedientes radicados en 2027 se juzgaban con el valor de 2026, que exigía apoderado desde $70.036.200 en vez de $77.109.840.

## [1.0.0] - 2026-12-09

Este release trae siete migraciones, todas aditivas. Antes de desplegarlo hay que cargar las firmas de cada centro (`docs/RUNBOOK.md` §7.3), siguiendo el procedimiento de release del §8.

### Added

- **Aceptación de los términos de uso y lectura de la política de privacidad.** Cada usuario acepta la versión vigente de los términos y declara que leyó la política la primera vez que entra, y otra vez cada vez que cambia la versión de alguno de los dos. Queda registrada la versión, el hash del texto y la fecha.
  - El registro propio se ve en `/profile`, y el de cada usuario en la columna "Términos" de `/users`.
  - El diálogo no se puede saltar, salvo que falle la consulta de lo pendiente: en ese caso no aparece y el error queda registrado.
  - El hash cubre todo lo que se lee como documento, incluido el aviso de borrador.
  - Migración aditiva: `aceptaciones_documentos_legales`.

  (#204, #212)

- **Programar, reprogramar y cancelar audiencias**: botón de calendario en cada fila de `/cases` y "Reprogramar" en las tarjetas de `/calendar`, con el permiso `Editar casos` y el alcance del caso. Desde el 29 de marzo de 2026 ningún formulario escribía esa fecha. Migración aditiva: `Case.hearingTime`. (#171)
- **Gastos mensuales por concepto** en la Sección III del formulario de insolvencia: 20 conceptos agrupados y "Otros gastos" con filas libres. Las cifras anuales y semestrales se prorratean (impuestos, uniformes, matrícula) y el total se ve mientras se escribe.
  - El servidor recalcula el total; el que manda el navegador no se usa.
  - La Solicitud muestra la tabla por concepto, y el Excel usa el mismo total que los documentos.
  - Los casos anteriores se siguen leyendo de sus montos de siempre.
  - Migración aditiva: `Case.gastos_mensuales_detalle`.

  (#207)

- **Borradores en los formularios largos**: el alta y la edición de casos, deudores y acreedores, y el alta de roles, guardan un borrador en el navegador, y piden confirmación antes de cerrarse con cambios sin guardar. Cerrar sesión borra los borradores de esa persona. (#208)
- **Juzgado de origen** de cada proceso judicial, además del juzgado actual, en el formulario, el detalle del caso y la Solicitud. Migración aditiva: `LegalProcess.originCourt`. (#208)
- **Poder en dos piezas**: el correo con el que se otorgó y el poder firmado, con un indicador de Completo/Incompleto. El contenido real de cada anexo se comprueba en el navegador y en el servidor, no solo su extensión. (#208)
- **Papelera de casos.** Eliminar un caso ya no lo borra: lo manda a una papelera, desde donde se puede restaurar tal como estaba. Mientras está en la papelera no aparece en listados, búsquedas, reportes, alertas, pagos ni documentos, y no se puede modificar. La papelera la ve quien puede eliminar casos. (#185)
- **Eliminación definitiva** desde la papelera, con un permiso nuevo ("Eliminar casos definitivamente") que se asigna solo al rol Administrador. Pide escribir el número del caso y queda en la auditoría. Existe para poder cumplir una solicitud de supresión de datos. (#185)
- **Cambio de correo de un usuario**: la auditoría registra qué campos cambiaron, y el correo anterior recibe un aviso. (#174)
- **Aviso de choque de horario entre audiencias.** Al programar o reprogramar una audiencia, el diálogo avisa si el operador del caso ya tiene otra a menos de una hora, o una del mismo día sin hora registrada. Es solo un aviso: se puede guardar igual. Si quien programa no puede ver el otro caso, el aviso muestra solo la hora. (#232)

### Changed

- **Eliminar un deudor ya no borra sus casos.** Antes se llevaba todos sus expedientes sin la confirmación ni la auditoría de eliminar un caso; ahora se niega si el deudor tiene casos, incluidos los de la papelera. (#185)
- La auditoría distingue "Restauración" y "Eliminación definitiva". (#185)
- **La Designación del Conciliador y los demás datos del centro salen del membrete de cada centro**: el director y su cargo, la operadora y el teléfono. Antes estaban escritos en la plantilla con los de Constructores de Paz. Si falta un dato del centro, el documento dice cuál y de qué centro. (#200)
- **La cesación de pagos** muestra sus tres valores calculados como información, no como campos. (#208)
- **La generación manual solo ofrece y usa plantillas del tipo del caso.** `/documents` ofrecía paquetes de insolvencia a casos de conciliación o de acuerdo de apoyo, y al revés, porque los números de paquete se repiten entre tipos. (#206)

### Seguridad

- **Las firmas y el sello de los documentos se guardan en la base**, una fila por centro y tipo, y se cargan con `scripts/imagenes-privadas/cargar.ts`.
  - Un centro nunca usa la firma de otro.
  - Si a un centro le falta una firma, sus documentos no se generan y el usuario ve cuál falta; en un lote, falla todo antes de empezar.
  - La Designación del Conciliador usa la firma del director de cada centro.
  - La CI rechaza que se vuelva a versionar una firma o un sello: por el nombre del archivo y por la huella de las imágenes ya conocidas.
  - Requiere la migración `20261120000000_imagenes_privadas`.

  (#193, #195)

- **Editar usuarios o roles ya no sirve para subirse de rol.** Nadie puede cambiar su propio rol ni dar permisos que no tiene, ni por usuarios ni por roles. Al último Administrador de un centro no se le puede quitar el rol. (#202)
- **Se elimina el alta de usuarios por registro** (`registerUser`). Tomaba el centro de la petición y permitía crear cuentas en otro centro. La auditoría de deudores registra qué campos cambiaron, y el correo anterior y el nuevo. (#190)
- **La generación de PDF y DOCX queda aislada.** El navegador que arma los PDF no ejecuta JavaScript ni sale a la red. Los DOCX solo llevan imágenes incrustadas, y las plantillas solo leen recursos dentro de `templates/`. Se escapan los datos del oficio de suspensión a juzgados. (#188)
- **Pagos por expediente**: las acciones de pagos aplican el mismo alcance por caso que el resto de la app. Antes, un usuario cliente veía los pagos de todo el centro. (#189)
- **El seed ya no crea usuarios con una contraseña conocida**, y solo corre contra una base de prueba local. (#184)
- Dependencias al día dentro de sus versiones: `next` 15.5.29 y `@sentry/nextjs` 10.78, que cierran las dos vulnerabilidades críticas de `npm audit`. Las que quedan piden un cambio de versión mayor (`prisma` 7, `puppeteer-core` 25, `next` 16, `nodemailer` 10) y van aparte. (#186)
- **La escritura de la auditoría deja de ser una acción que el navegador pueda invocar.** Pasa a un módulo interno del servidor, y un test impide que vuelva a quedar expuesta. (#226)
- **Los comprobantes de pago se validan por su contenido**, no solo por la extensión: un archivo cualquiera renombrado a `.pdf` se rechaza. (#226)
- **El límite de inicio de sesión cuenta solo los intentos fallidos.** Eran 5 intentos cada 15 minutos por IP, contando también los correctos: con Upstash activo, una oficina que sale por una sola conexión se habría bloqueado al sexto ingreso. Ahora son 5 fallos por correo y conexión, y 30 por conexión sumando todos los correos, cada 15 minutos. Un ingreso correcto reinicia el contador de esa cuenta, y nadie puede bloquear la cuenta de otro desde otra conexión. (#238)
- **El límite de inicio de sesión ya no se salta con peticiones en paralelo.** La versión de #238 consultaba el contador sin consumirlo y registraba el fallo después de comparar la contraseña: N peticiones simultáneas probaban N contraseñas. Ahora cada intento se consume antes de comparar y se devuelve si no fue un fallo (ingreso correcto, intento bloqueado o error interno), así que los ingresos correctos siguen sin gastar cupo. Igual con Upstash que con el contador en memoria. (#241)
- `zod` queda fijado en 4.1.12 exacto: 4.6 cambia cómo se validan los campos opcionales con preprocess y `updateCase` empieza a rechazar ediciones válidas (58 tests en rojo). Subirlo es un cambio propio, no una actualización de rutina.
- **El límite de inicio de sesión cuenta una IPv6 por su /64**, no por dirección. Quien tiene IPv6 tiene un /64 entero, y podía estrenar una dirección por intento. (#245)
- **Cada usuario lee solo sus propias notificaciones.** La bandeja y sus estadísticas aceptaban el usuario a consultar desde la petición. Ninguna pantalla lo enviaba, pero llamando a la acción a mano se leían las notificaciones de otro usuario del mismo centro, con el número de caso y el nombre del deudor. Ahora el usuario sale siempre de la sesión. No cruzaba centros. (#249)

### Fixed

- **El enlace de activación de las cuentas nuevas funciona.** Identificaba al centro por su identificador interno y la pantalla de contraseña solo reconoce el nombre corto del centro, así que no servía en un navegador sin el centro guardado. Quien no pudo activar su cuenta antes de esta versión fija su contraseña con «¿Olvidó su contraseña?» desde la pantalla de inicio. (#237)
- **Alta y baja de usuarios** (#239):
  - Si el correo de activación no sale, la cuenta se crea igual y quien la creó ve un aviso con qué hacer. Antes la pantalla decía que el correo se había enviado, y si el envío fallaba con una excepción, el alta ya hecha se informaba como error.
  - Los seis campos obligatorios del alta están marcados con `*` y muestran su error. Antes se marcaban tres, y guardar con el teléfono, la tarjeta profesional o la dirección vacíos no mostraba nada.
  - Eliminar a quien opera casos, incluidos los de la papelera, se niega con un mensaje que dice cuántos son y qué hacer, en lugar del error de clave foránea de la base.
- **La edición de un caso guarda y quita procesos judiciales.** Antes los mostraba, pero los descartaba al guardar. Si al quitar uno ya hay documentos generados que lo citan, se pide confirmación. (#209)
- **Las reglas de 40 y 150 SMMLV leen bien los montos con separador** en el servidor: `"80.000.000"` se leía como 80. Los montos de los pagos también aceptan separador. (#189)
- **La firma y el pie del centro ya no se separan entre páginas** en 9 plantillas, entre ellas la Designación del Conciliador. (#201)
- **Los logos del DOCX se limitan como en el PDF.** El de Armonía ocupaba 18,6 × 18,6 cm. (#197)
- **Los errores al crear o editar un deudor son legibles y aparecen bajo su campo**, nunca con el texto crudo del validador o de la base. (#198)
- **Un error de carga ya no se muestra como "0 casos"** en `/cases` ni en el dashboard: aparece un aviso con "Reintentar". (#203)
- **Los listados ya no se desbordan en teléfono ni en tablet.** (#205)
- **Un caso con una fase antigua ya no queda sin salida.** Se mostraba como «Inicial» y a la vez decía «No hay transiciones disponibles»; ahora ofrece las mismas transiciones que «Inicial», que son las que el servidor ya aceptaba. (#186)
- El detalle del caso se titula con el número del expediente y no con su identificador interno. (#186)
- **Una sola fecha de audiencia en todas las pantallas** (`src/features/calendar/audiencia.ts`). Manda `hearingDate`, y `firstHearingDate` queda como la primera que se fijó. Antes, calendario, alertas, listado, reporte y documentos elegían cada uno la suya. El Auto de Admisión cita la primera (`FECHA_PRIMERA_AUDIENCIA`). (#171)
- **Los casos cerrados con audiencia futura salen del calendario, de las alertas y del dashboard.** Las audiencias que ya pasaron siguen en el calendario como registro. (#171)
- **La fase "Audiencia programada" exige, al entrar en ella, una audiencia de hoy en adelante.** Lo controla el servidor. Cancelar la audiencia devuelve el caso a "En negociación", un comportamiento que todavía falta confirmar con la abogada para los casos de conciliación. Los casos que ya estaban en esa fase sin fecha no se tocan. (#171)
- **Quien puede editar casos puede abrir el calendario**, limitado a su centro y a los casos que ya ve. (#171)
- **El calendario ya no muestra una audiencia en el mes equivocado**, ni las fechas viejas un día antes. (#171)
- **La alerta de audiencia imprime la hora guardada**: antes imprimía la hora del instante interno (12:00 o 00:00). (#171)
- **Un expediente ya no queda con documentos repartidos en dos carpetas de Google Drive.**
  - Antes, `/documents` subía siempre a la carpeta antigua (`documentos-generados/{centro}/{N°}`), aunque el caso tuviera otra guardada. En el alta, los adjuntos creaban esa carpeta antigua antes de que la generación guardara la nueva.
  - Ahora todo lo que se genera o se adjunta a un caso, desde cualquier módulo, va a la carpeta guardada del caso. Si no tiene, se crea una sola vez.
  - Los casos antiguos conservan su carpeta: no se mueve ni se borra nada en Drive.
  - Los comprobantes de pago también. Antes, en un caso sin carpeta, creaban una en la raíz de Drive con el número del caso; como los números se repiten entre centros, dos casos de centros distintos podían terminar compartiéndola.

  (#196)

- **La pestaña Drive de `/documents` muestra los archivos de los casos actuales.**
  - Antes, la sincronización solo recorría la carpeta antigua de cada centro, así que lo de los casos nuevos nunca entraba. Además, asociaba cada archivo a su caso con un formato de número (`INS-2026-001`) que los números actuales (`INSOL-000007`) no tienen.
  - Ahora recorre la carpeta guardada de cada caso, y la pestaña muestra solo lo de los casos que el usuario puede ver, con el mismo alcance que el resto de la app.
  - Lo de los casos en la papelera ya no aparece.

  (#196)

- **La sincronización con Drive no se queda a medias en silencio.**
  - Antes, los listados de Drive leían solo la primera página, y una carpeta con más de 100 elementos quedaba indexada a medias. Ahora recorren todas las páginas.
  - La sincronización de `/documents` lee las carpetas de muchos casos a la vez, por niveles, en lugar de hacer dos consultas por carpeta.
  - Si se acerca al tiempo máximo de la página, guarda lo que leyó completo y avisa cuántas carpetas faltan. La próxima empieza por los casos que todavía no están en el índice y, entre los demás, por los que hace más tiempo que no se leen; así ninguno queda sin leerse.

  (#199)

- Regenerar un documento y generar los de admisión, acuerdo o fracaso ya no fallan con «El caso no tiene una carpeta de Google Drive asociada»: la carpeta se crea. El cambio de fase tampoco se salta la generación por esa causa. (#196)
- **La generación de documentos fallaba en producción con "No se pudo leer la plantilla".** Las plantillas, sus estilos, imágenes y membretes no viajaban al servidor de Vercel; ahora se incluyen en el despliegue. En local funcionaba porque el repositorio está en disco. (#191, en producción desde el 2026-11-13)
- Un fallo al leer una plantilla registra el código del error, la ruta, la plantilla y el expediente, y la pantalla dice qué plantilla falló y por qué. (#191, en producción desde el 2026-11-13)
- **Un documento que no llega a Google Drive ya no aparece como generado.** Si falla la carpeta del caso o la subida, el documento queda como error con su motivo. Gestión de Casos y Gestión de Documentos cuentan generados y fallidos por separado y nombran los que no se generaron. "Generación Completada" solo aparece si se generó todo. (#191, en producción desde el 2026-11-13)
- **El logo del membrete se limita por alto.**
  - El logo cuadrado de Armonía ocupaba más de media primera hoja y agregaba una página en varias plantillas. Ahora queda en 100 px de alto, respetando la proporción, en las 63 plantillas y para los dos centros. El de Constructores de Paz no cambia.
  - Restablecimiento de Servicios imprimía el logo a tamaño natural y achicaba la página entera; también queda corregido.

  (#191, en producción desde el 2026-11-13)

- **La Hoja Guía ya no imprime el texto de ayuda en la caja de observaciones**, que el centro llena a mano: el PDF salía con «Escriba aquí las observaciones finales...» dentro. (#216)
- **Las alertas de audiencia próxima y de pago vencido vuelven a generarse.** El proceso diario buscaba los casos con un identificador de centro que no es el que guardan los casos, así que respondía bien sin revisar ninguno. Ahora recorre los centros de la base. La primera corrida genera de una vez los avisos acumulados. El envío por correo depende de que esté activado (`ALERTS_EMAIL_ENABLED`); sin eso, los avisos quedan en la campana. (#225)
- **Crear un caso ya no deja en 0 los ingresos y gastos de la ficha del deudor.** El asistente mandaba ceros en los campos que no muestra. Ahora, sin dato, la ficha no se toca. (#223)
- **El detalle del caso muestra los ingresos y gastos del deudor**, como la Solicitud, y no $0. (#228)
- **La Solicitud de Insolvencia ya no imprime «Invalid Date»** en el mes del pago extraordinario cuando la fecha es un texto, como «Diciembre de cada año». El texto queda en la fecha y el mes muestra «—». (#221, #227)
- **Los ocho datos que se dictan en la audiencia salen como un blanco para llenar a mano**, y no como un hueco: el día, mes y hora de la próxima audiencia, la persona a la que se cede la palabra, las pruebas y los tres hechos del Fracaso por Impugnación, cuya sección HECHOS salía vacía. (#222)
- **La cobertura de placeholders cuenta como vacío cualquier blanco**, `''` y `N/A`. Antes, los blancos de 20 guiones bajos contaban como llenos y la cobertura salía más alta de lo real. (#227)
- **Reporte Estado de Casos** (#240):
  - El rango de fechas corta en los días de Colombia. Cortaba en los de la zona del servidor, UTC en Vercel: un caso creado después de las 19:00 del último día quedaba fuera, y uno de después de las 19:00 del día anterior al primero quedaba dentro. Lo mismo en el Excel, cuya columna «Fecha Creación» también sale ahora en hora de Colombia.
  - Los casos sin fase se suman a la fila «Inicial». Aparecían como una segunda fila «Inicial».
  - Una fecha mal formada en el filtro devuelve un error, en vez de consultar con una fecha inválida.
- **La exportación de la auditoría a Excel funciona.** Nunca había generado el archivo: validaba con el tope de 100 registros de la pantalla y pedía 10.000, así que fallaba siempre con un error técnico. El Excel, además, trae la hora de Colombia, no la del servidor. (#243)
- **La auditoría filtra por días de Colombia**, como el reporte de Estado de Casos desde #240: lo hecho después de las 19:00 del último día ya entra, y lo de la noche anterior al primero ya no. (#243)
- **La fecha de un pago registrado a mano se ve en el día que se escribió.** Se guardaba a la medianoche UTC, y en Colombia la pantalla lo mostraba un día antes. Las pantallas de pagos y su Excel leen ahora las fechas en hora de Colombia, también las de los pagos ya guardados. (#243)
- **Un día que no existe, como el 30 de febrero, se rechaza** en los filtros de fechas de los reportes y la auditoría, en vez de correrse al mes siguiente. (#243)
- **Los textos que mandan a recuperar la contraseña nombran el enlace como se ve en la pantalla de inicio**, «¿Olvidó su contraseña?», y no «¿Olvidaste tu contraseña?». Vale para los mensajes del sistema, el manual de usuario, el de administrador, la guía de soporte y el RUNBOOK. El aviso de correo de activación no enviado agrega qué hacer si tampoco llega el de recuperación. (#244)
- **Las pantallas de usuarios cuentan solo los casos activos** de cada persona. Antes sumaban los de la papelera. La baja sigue teniéndolos en cuenta, y el diálogo dice cuántos están en la papelera. (#244)
- **Eliminar una cuenta con más permisos que los propios se niega antes de contar sus casos**, sin decir cuántos opera. (#244)
- **Los correos de las alertas del cron se esperan antes de terminar**, de a 3 a la vez. Salían sin esperar, y en serverless se podían perder en silencio. Hace falta antes de activar `ALERTS_EMAIL_ENABLED`; hoy está apagado. (#245)
- **La «Vista previa» de `/documents` muestra el archivo.** La política de seguridad del sitio no dejaba incrustar el visor de Google Drive y el recuadro salía vacío. Se permite solo `drive.google.com`. (#247)
- **La tabla de casos separa bien las cédulas de más de nueve dígitos**: «10.000.836.001» y no «10000.836.001». (#247)
- **Después de crear un deudor con el «+» del asistente, el selector lo muestra elegido**, en vez de «Seleccione un deudor existente» con la ficha del deudor ya a la vista. El selector se vaciaba solo: dentro del formulario, al llegar juntos el deudor nuevo y su elección, el componente de la lista emitía un valor vacío que borraba la elección. Ahora ese valor se ignora. Pasaba en el alta y en la edición del caso. (#247, #248)
- **En Conciliación y Acuerdo de apoyo, una cláusula agregada a medias ya no bloquea el alta en silencio.** Una cláusula sin número (o sin texto), un menor sin nombre o una fecha futura impedían crear el caso con el aviso genérico «complete todos los campos requeridos» y nada marcado en pantalla. Ahora el campo se marca en rojo con su mensaje, recibe el foco, la pestaña muestra el ícono de error y el aviso dice qué falta. (#250)
- **Los casos de Conciliación y de Acuerdo de apoyo se pueden editar.** «Guardar Cambios» no hacía nada: la edición exigía al menos un acreedor, una regla de insolvencia, y esos casos no tienen. Ahora acepta 0, como el alta. Además, si falta algo, la edición lo dice con el mismo aviso que el alta («Campos incompletos»), en vez de quedarse sin responder. (#251)
- La pantalla de selección de centro ya no habla de «ambas bases de datos» (hay una sola, y cada centro ve solo lo suyo) y dice «© 2025–2026». (#247)

### Observabilidad

- Cada archivo rechazado por tamaño queda registrado, sin datos del expediente, para decidir con cifras si el límite de 4 MB alcanza. (#181)

### Interno

- Organización del repositorio para la entrega: índice de `docs/`, scripts SQL de diagnóstico de solo lectura en `scripts/diagnostico/` y variables de seed, E2E y CI documentadas en `.env.example`. (#192)
- El runner de Playwright queda fijado en `ubuntu-24.04`. (#210)
- Las migraciones de Prisma se escriben en disco siempre en LF, para que su checksum sea el mismo en Windows que en el build de producción. (#211)
- **Script de release con guardas** (`scripts/release/release.sh`) y su procedimiento en `docs/RUNBOOK.md` §8: ensayo sobre una rama de Neon creada desde producción, respaldo validado, migración con confirmación explícita y comprobación de que el commit se puede publicar antes de tocar producción. (#214, #219)
- **El test que protege el acceso a las firmas** es una frontera de módulo: solo un archivo consulta la tabla y ninguna página ni ruta de API importa el resolver, y detecta las formas conocidas de esquivarlo. (#218, #220)
- **Procedimiento de release:**
  - el ensayo usa una carpeta de Drive descartable y nunca genera documentos sobre casos copiados de producción;
  - el runbook cubre qué hacer si algo falla después de migrar, e incluye una plantilla del registro del release;
  - hay un modo de solo lectura, `fichas-en-cero`, que lista por centro los expedientes afectados por el bug de #223, sin nombres ni cédulas.

  (#224)

- **Las notas del GitHub Release salen solo de esta sección del CHANGELOG.** El workflow falla si no existe. El caso de prueba de la verificación se purga, y su carpeta de Drive se borra, al terminar. (#229)
- Los errores de las acciones de usuarios van por `logger` (y a Sentry), no por `console.error`. (#244)
- **El E2E y los tests contra Postgres corren en cada push a `dev`**, sobre el commit que deja el merge, no solo sobre la rama del PR. En un PR, un push nuevo cancela la corrida anterior; en `dev`, no. (#246)
- Los errores de validación del alta de caso van por `logger.debug`, con solo los nombres de los campos, y no por `console.error`. (#247)

## [1.0.0-rc.2] - 2026-11-08

### Seguridad

- **La pantalla de Usuarios enviaba al navegador el hash de la contraseña de todos los usuarios del centro.** Ya no sale del servidor. (#172)
- **Los avisos de expediente de la campana llegaban a todo el centro.** Ahora llegan solo a quien puede ver ese expediente: un abogado ya no recibe avisos de casos que no tiene asignados. (#169)
- Se elimina el cambio de centro sin contraseña: con permiso para editar usuarios, alguien podía ponerse el correo de un usuario de otro centro y entrar a ese centro. "Cambiar Organización" sigue funcionando igual, pidiendo la clave de la cuenta destino. (#176)
- Editar un usuario ya no cambia su contraseña por esa vía; para eso están "Cambiar contraseña" y el restablecimiento por correo. (#175)
- Controles de centro que faltaban: no se puede asignar a un caso un deudor de otro centro (#168), crear un usuario con un rol de otro centro (#170), ni dar a un rol permisos de otro centro (#179).
- Lo que le pasa a una cuenta (alta, baja, cierre de sesiones, cambio y restablecimiento de contraseña) queda en el registro de auditoría antes de responder; antes algunas de esas entradas se podían perder. (#173)
- Lo mismo para contactos, acreedores, deudores, documentos, pagos y roles: sus cambios quedan en el registro de auditoría antes de responder, y no se pierden si la función termina antes de escribirlo. (#177)

### Fixed

- **Documentos del caso y comprobantes de pago: límite real de 4 MB por archivo.** La pantalla prometía 10 MB, pero un archivo de más de unos 3 MB hacía fallar el alta o la edición entera con un error de la plataforma, sin decir qué archivo era. Ahora el límite se avisa al elegir el archivo, los documentos se suben de a uno y, si alguno falla, el caso queda guardado y el aviso dice cuál no se subió y por qué. Vale para el alta y la edición de casos, el seguimiento de pagos del caso y "Registrar pago" en Reportes. (#182)
- Los comprobantes de pago quedaban en Drive en una carpeta con el primer carácter del nombre esperado; ahora quedan en `{número del caso}/Comprobantes/`. (#178)
- **Editar un caso de insolvencia fallaba con un error de base de datos** por las fechas de cesación de pagos, de inicio de pago propuesto y de radicación. (#183)
- **Una sola fuente para el salario mínimo (SMMLV) y los umbrales de cuantía.** El formulario de alta, el servidor y los documentos usaban tres valores distintos y podían contradecirse sobre el mismo expediente (por ejemplo, exigir apoderado en pantalla y no en el servidor, o imprimir $1.300.000 como salario mínimo). Ahora el año del SMMLV sale de la fecha de radicación del expediente. (#154)
- **Los formularios ya no muestran errores antes de que el usuario haga algo.** Al trabajar en "Crear nuevo caso" podían aparecer avisos en rojo —"La deuda total es requerida", el ícono de error en "1. Solicitante" y el mensaje "Campos incompletos"— sin que nadie hubiera intentado guardar. Ahora un error aparece solo cuando el usuario sale de un campo, pulsa "Siguiente" o pulsa "Crear" / "Guardar". Se corrigen en concreto (#151):
  - El botón para crear un deudor nuevo desde el formulario del caso, además de abrir su ventana, intentaba guardar el caso a la vez. En la edición de un caso podía llegar a guardarlo.
  - "Siguiente" en la penúltima pestaña intentaba crear el caso y devolvía al usuario a la primera pestaña con errores. En Conciliación y Acuerdo de apoyo eso impedía llegar a la última pestaña con "Siguiente".
  - El formulario de Acuerdo de apoyo exigía una "deuda total" que no tenía dónde escribirse, y por eso no dejaba crear el caso.
  - Las ventanas de nuevo deudor, nuevo acreedor, nuevo usuario, nuevo rol y edición de deudor o de rol volvían a abrirse con los errores —y los cambios descartados— de la vez anterior.
  - La ventana de registrar un pago podía abrirse con un mensaje de error que no le correspondía.
- Cuando la generación de documentos falla en parte, el sistema dice cuáles documentos no pudo generar (#163), y los errores de Google Drive conservan su causa para que el reintento decida bien (#162).
- La tarea diaria de alertas tiene un tiempo máximo declarado (#155), acota sus búsquedas y libera las generaciones de documentos que quedaron colgadas (#161).

### Changed

- El listado de casos se pagina en el servidor: ya no se cargan todos los casos para mostrar una página. (#159)
- La sincronización de documentos con Drive se hace por lotes y no fila por fila. (#160)

### Observabilidad

- Aviso cuando la aplicación deja de responder o la tarea diaria no corre (monitor de `/api/health` cada 30 minutos y monitor de cron en Sentry). (#165)
- Los errores de correo y de generación de PDF, y las trazas del cierre de sesión por inactividad, pasan por el logger con redacción de datos personales. (#164, #156)

### Interno

- Documentación y handover al día: README, runbook y CLAUDE.md. (#152, #153, #157, #158)
- Hook `commit-msg` que rechaza trailers de atribución de herramientas, y lint en 0 warnings tras borrar dos scripts huérfanos. (#150, #166)

## [1.0.0-rc.1] - 2026-10-18

### Changed

- **Un solo wrapper de Sentry**: `src/lib/observability.ts` (`reportError` / `reportMessage`) se elimina y sus llamadores (cron de alertas y scanners de `notification/alerts.ts`) pasan a `logger.error`, que ya tenía entrega garantizada en serverless (`waitUntil` + `flush`). `logger.error` ahora envía `action` como tag de Sentry (lo que `reportError` aportaba) y el contexto pasa por la redacción de PII. `generation-job.ts` deja de capturar además de forma directa: cada fallo de generación producía **dos** eventos en Sentry.

### Removed

- **Campos `rejection` y `withdrawal` de `Case`** (Paso 5 de `docs/DISENO_FASES_NUEVAS_2026-09-11.md`): la fase (`Rechazo` / `Retiro`) es la única fuente de verdad. Ninguna lógica los leía y estaban siempre en `false`. Se retiran del código y del schema, y una migración escrita a mano borra las columnas (con guarda: aborta si algún caso las tuviera en `true`). **Promover en dos tiempos**: primero el commit que retira el código, después el de la migración (ver el encabezado de la migración `20260930000000_drop_rejection_withdrawal_from_case`).

### Added

- **Logger estructurado (Fase 2.1)**: `src/lib/logger.ts` — niveles ERROR/WARN (→ Sentry) e INFO/DEBUG (consola JSON, gated por `LOG_LEVEL`), con redacción automática de PII/secrets en el contexto; `beforeSend` compartido de Sentry (`sentry-scrub.ts`) redacta cookies/headers/query params; boundary global de errores (`app/global-error.tsx`). Rutas críticas migradas (~50 refs): auth (actions, lib, hook `use-auth` — fuera los logs con emojis del build), generación de documentos (job, service, retry) y error boundaries.

- **Lock anti-duplicados de generación (P3)**: tabla `DocumentGenerationRequest` con unicidad parcial sobre `activeKey` — dos generaciones simultáneas del mismo tipo sobre un caso son imposibles a nivel de BD; la llamada perdedora recibe el `requestId` de la activa.
- **Generación inicial en background (P4)**: `createCase` responde de inmediato y el job corre post-response (`after()` de Next), con estado consultable (`getGenerationRequestStatus`), recuperación de locks huérfanos (timeout 10 min), retry con backoff en llamadas a Drive y notificación in-app al terminar o fallar.

### Fixed

- **Totales de bienes de la "Solicitud de Insolvencia" (`TOTAL_INMUEBLES`, `TOTAL_MUEBLES`, `TOTAL_BIENES` y los `MUEBLE_*_VALOR`)**: `mapAssets` sumaba los `Prisma.Decimal` de los activos con `+`, y `Decimal.valueOf()` devuelve un string, así que concatenaba en vez de sumar (un inmueble de $100M sin muebles salía como $1.000M; con más activos, cifras de 15 dígitos). Afectaba a todo documento generado por la ruta automática (creación de caso, generación inicial), que pasa la fila de Prisma sin convertir. Ahora cada sumando pasa por `Number()`. Test de regresión con `Prisma.Decimal` real y comparación de la salida completa del mapper entre `Decimal` y `number`.
- Los totales de ingresos y deudas del formulario de creación de casos podían mostrar "NaN" (un error en pantalla, no un número) cuando el monto se escribía con coma decimal en vez de punto. (#144)
- Se corrige un error que impedía generar los documentos de un caso, en los dos centros. (#146)

### Changed

- **`generateFromTemplates` (generación automática de documentos) corre en 3 fases** — preparar (validar + rellenar HTML), renderizar en lote (`batchHtmlToPdf`, un solo Chromium), subir a Drive — en vez de lanzar y cerrar un navegador por documento (P1 de `docs/AUDITORIA_MODULO_GENERACION_2026-07.md`). Medido con Chromium real (sin Drive): creación de caso (3 documentos) 1455ms → 945ms; admisión (6 documentos) 3426ms → 2133ms (~35-38% más rápido). Los dos lotes grandes que hoy exceden `maxDuration=60s` (Fracaso sin filtrar, paquete completo) siguen rotos en esta entrada — resuelto después, ver Issue #3 y los PR posteriores.

### Seguridad

- **Búsqueda global**: era la única función del sistema sin control de permisos — cualquier usuario con sesión podía escribir dos letras y ver nombre, cédula y correo de todos los deudores del centro. Ahora exige el mismo permiso que cada listado (casos, deudores, acreedores) y, para el rol de cliente, limita el resultado a sus propios expedientes. (#137)
- **Verificación de acceso por expediente** añadida en las operaciones que cambian datos, generan documentos o producen reportes — antes esa verificación existía en unos lugares y en otros no. (#137)
- **Eliminar un expediente** ahora exige escribir su número para confirmar, y la acción queda en el registro de auditoría antes de ejecutarse, no después. (#137)
- **El registro de auditoría de una edición de caso** ahora detalla qué campos cambiaron, no solo que "se editó el caso". (#137)
- Se valida que el operador que se asigna a un caso pertenezca al mismo centro de conciliación. (#137)
- Límite de intentos al crear casos, para frenar un uso abusivo de la función. (#137)
- **Revocación de sesiones**: cambiar la contraseña, o que un administrador fuerce el cierre de sesión de un usuario, ahora invalida de verdad las sesiones abiertas en otros dispositivos — antes seguían activas hasta por 24 horas más, sin importar el cambio de contraseña. (#140)

### Documentos y conciliación

- **Membrete y firma propios por centro de conciliación**: cada centro genera sus documentos con su propio logo, nombre y firma de la conciliadora — antes todos los documentos salían con el membrete de un solo centro, incluso los del otro. (#126, #132, #133, #134, #135)
- Se corrige un error de fondo que hacía que ese membrete por centro **nunca** funcionara en la práctica: el sistema comparaba un identificador interno que no era el que correspondía, así que siempre caía al membrete por defecto. (#128)
- **Registro de apoderados de un acreedor**: se puede capturar quién representa a cada acreedor al crear el caso. (#130, #131)
- Se agrega una referencia legal genérica (Ley 2220 de 2022) en 3 plantillas de conciliación que no citaban ninguna norma: Aclaración de Acta, Auto de Desistimiento e Informe Conciliador. (#129)
- **Separador de miles en los 27 campos de dinero del formulario** (se escribe "1.500.000" en vez de "1500000"), y se corrige un error de cálculo relacionado que ese mismo cambio habría hecho más visible. (#136)
- **Formulario de conciliación ampliado**: datos de la audiencia virtual por Zoom, las fechas reales de solicitud, citación y desistimiento (antes el sistema asumía, por error, que esos hechos habían ocurrido "hoy" si no se informaban), y los datos de la Aclaración de Acta (qué se corrige y los valores correcto/incorrecto). (#138, #139)
- El campo de cuantía de la audiencia de conciliación y el monto mensual del acuerdo de apoyo ahora aceptan el formato colombiano de dinero (1.234,56) como el resto de los campos del sistema; antes un monto no numérico se guardaba en el documento como "$0" sin ningún aviso. (#145)
- El apoderado (representante legal) del deudor ahora se registra en un solo lugar del formulario; se quita un campo duplicado que ya no hacía falta. (#147)
- El selector para registrar un bien del deudor ahora se elige en dos pasos (primero la categoría, después el tipo exacto), para evitar confusiones. De paso se corrige que un bien de tipo "Equipo" guardado con la versión anterior del formulario podía desaparecer de la tabla de bienes de la Solicitud de Insolvencia, aunque sí se sumaba al total. (#148)
- Se corrige que la bandeja de notificaciones podía quedar vacía, con un error, cuando llegaba el aviso de que los documentos de un caso terminaron de generarse (o fallaron). (#149)

### Operación

- **Generación de documentos por lotes grandes troceada en tandas**, con progreso visible y la opción de reintentar solo la tanda que falló — antes un lote grande (por ejemplo, generar todos los documentos de un caso de una vez) podía no completarse sin ninguna forma de reintentar solo la parte que faltaba. (#140)
- Las pruebas automáticas de extremo a extremo dejan de depender de un servicio externo (Docker Hub) que fallaba por un límite ajeno al proyecto y dejaba pruebas importantes sin correr sin que se notara con claridad. (#127)
- Ajuste en la integración continua para que un cambio que depende de otro cambio todavía no incorporado también dispare las pruebas automáticas correspondientes — antes se quedaba sin verificar en silencio. (#142)

### Documentación

- **Páginas públicas de política de privacidad y términos de uso** (borrador, pendiente de revisión legal), accesibles sin necesidad de iniciar sesión. (#141)
- **Procedimiento interno** para atender una solicitud de una persona sobre sus propios datos (conocerlos, corregirlos o pedir que se eliminen). (#141)
- Manual de usuario actualizado a lo que el sistema hace hoy. (#141)

## [0.3.0] - 2026-04-15

### Added

- **Proactive alerts (in-app + email)**:
  - `hearing_upcoming` — notifica al operador asignado 48h antes de una audiencia.
  - `payment_overdue` — notifica al operador cuando un pago vence sin registrarse y marca el pago como `vencido`.
  - Scanners puros en `src/features/notification/alerts.ts`, deduplicados por `(type, relatedId, userId)` dentro de una ventana de 20h.
  - Cron endpoint `/api/cron/alerts` protegido con `CRON_SECRET` (Bearer). Schedule por defecto 08:00 UTC diario (`vercel.json`).
  - Email opcional (`ALERTS_EMAIL_ENABLED=true`) con plantilla genérica `emailService.sendAlertEmail(...)`.
- **Observabilidad — Sentry**: configs `sentry.{client,server,edge}.config.ts` + wrapper `src/lib/observability.ts` (`reportError` / `reportMessage`). Sin DSN → degrada a `console` (no-op).
- **Vercel Analytics + Speed Insights** inyectados en `app/layout.tsx`.
- **Exportación a Excel del reporte de Trazabilidad de Pagos** (`exportPaymentTrackingToExcel`, rate-limited, 2 hojas: Resumen + Pagos).
- **Workflow `e2e.yml`**: Playwright (chromium) con Postgres service + seed determinístico, PRs + manual dispatch, artefactos (HTML report + traces) en fallo.
- **Icons + colores** para notificaciones de alertas (Calendar ámbar / AlertTriangle rojo).

### Changed

- **Notificaciones — schema**: `notificationTypeSchema` ahora se genera desde una tupla única (`NOTIFICATION_TYPES`). `getNotificationStats.byType` pasó de 15 counts paralelos a un solo `groupBy` — escala automáticamente al agregar tipos.
- **Notificaciones — API tipada**: `createNotificationForAction` acepta únicamente `CrudNotificationType`; las alertas proactivas fluyen por `alerts.ts` (fuera del action-map).
- **`vercel.json`**: añade sección `crons` con el endpoint de alertas.
- **`.env.example`**: nueva sección "Alertas Proactivas (Cron)" con `CRON_SECRET`, `ALERTS_HEARING_LOOKAHEAD_HOURS`, `ALERTS_DEDUPE_WINDOW_HOURS`, `ALERTS_EMAIL_ENABLED`.
- **Cron endpoint**: comparación de `CRON_SECRET` ahora usa `crypto.timingSafeEqual` (constant-time) en lugar de `!==`.
- **Tenant config consolidada**: 4 formularios de auth (`login`, `register`, `forgot-password`, `reset-password`) ahora importan de `@/lib/tenant-theme` — eliminado `databaseInfo` local duplicado.
- **Estrategia de ramas simplificada**: solo `main` + `dev`. Eliminada rama `stg` de todos los workflows (`pr.yml`, `deploy.yml`, `e2e.yml`) y docs.
- **`deploy.yml`**: `dev` → preview, `main` → producción. Renombrado de "Deploy to Staging & Production" → "Deploy".

### Removed

- Dependencias no utilizadas: `cookies`, `libreoffice-convert`, `pizzip`, `jsdom`.
- Referencias a rama `stg` en workflows, README, y documentación de arquitectura.

### Fixed

- `.gitignore`: excluye artefactos de tesis (`*.docx`, `*.pptx`, diagramas PNG) de la raíz del repo.
- `.vercelignore`: excluye `tests/`, `docs/`, `.github/`, configs de test y artefactos académicos del bundle de producción.

### Tests

- **+17 tests** (unit/alerts.test.ts × 7, unit/observability.test.ts × 3, unit/cron/alerts-route.test.ts × 7) — **23 suites / 422 tests verdes**.
- E2E Playwright realineado con los usuarios del seed (`beatriz.malavera@insolventic.com` / `123456`, tenant `armonia`) y navegación vía `?db=<tenant>` URL param.

### Security

- `CRON_SECRET` se compara con `crypto.timingSafeEqual` (constant-time).
- Cron endpoint emite `requestId` en toda respuesta (éxito o fallo) para trazabilidad en logs.
- Cron endpoint aplica timeout duro de 60s por ejecución; si se excede devuelve `ok: false, timedOut: true` sin reventar el deployment.

## [0.2.0] - 2026-04-14

### Added

- **Case edit with optimistic locking**: `version` field propagado al Zod schema + `edit-case-dialog`. Conflictos muestran toast y cierran el diálogo.
- **Case type filter** en el listado de casos (Insolvencia / Conciliación / Acuerdo de Apoyo).
- **Inline document preview** para PDFs e imágenes usando Google Drive embedded viewer.
- **Empty states** en tablas de casos, deudores y acreedores.
- **Payment receipt upload** con soporte PDF/JPG/PNG hacia Google Drive (`/Comprobantes/`).
- **Documentación completa**: README, ARQUITECTURA (con diagramas Mermaid), MANUAL_USUARIO, TESTS.
- **Tests en CI**: `jest --ci` ejecutado en cada pull request contra `dev`/`stg`/`main`.

### Changed

- **Refresh token security hardening**: expiración reducida de 30 días → 7 días.
- **`mustChangePassword` enforcement**: ahora se valida también en `refresh` y `switchTenant`, no solo en login.
- **Documentos requeridos**: Tradición y libertad + Poder pasan a ser condicionales (no siempre requeridos).
- **Reporte Estado de Casos**: Conciliación y Acuerdo de Apoyo ya no muestran montos engañosos (campo `showMonetary`).
- **.env.example**: documentado exhaustivamente con comentarios por sección.

### Fixed

- Prisma mock en tests: agregados modelos faltantes (auditLog, payment, paymentReceipt, etc.) para evitar `Cannot read properties of undefined`.
- Drive centro tests: alineados a nombres canónicos "Armonía" y "Constructores de Paz".
- Document generation tests: 36 tests verdes (antes: 31/36) tras alinear mock de Select con nueva UI de paquete + formato.

### Tests

- **20 suites / 405 tests verdes** (antes: 7 suites fallando).

## [0.1.0] - 2026-03-08

### Added

- **Authentication module**: Login, register, forgot/reset password with JWT sessions, RBAC (6 roles, 30+ permissions), session timeout with auto-logout.
- **Case management**: Full CRUD for insolvency, conciliation, and support agreement cases. Multi-tenant with `tenantId` isolation. Case creation form with validation rules and document requirements.
- **Debtor management**: Debtor profiles with personal/financial data, linked to cases.
- **Creditor management**: Creditor registry with debt tracking per case.
- **Document generation**: 49 HTML templates organized in 5 packages (Solicitud, Admision, Negociacion, Terminacion, Fracaso). Placeholder mapper with 300+ variables. Batch PDF generation via Puppeteer. Google Drive storage with automatic folder hierarchy.
- **Document upload**: Secure file upload with MIME type validation, filename sanitization, and size limits (10MB).
- **Google Drive integration**: OAuth2 authentication, folder hierarchy management, template sync, document sync.
- **Dashboard**: 6 task modules (Cases, Creditors, Debtors, Documents, Notifications, Users) with help tooltips for onboarding.
- **Drive folder separation**: Separate Google Drive folders per conciliation center (Armonia/Construpaz) with cross-center security validation.
- **Security hardening**: Rate limiting, input sanitization, XSS prevention, CSRF protection, secure headers (CSP, HSTS, X-Frame-Options). 90 security tests.
- **Form validation**: Complete insolvency form validation with document requirements. 75 validation tests.
- **Versioning system**: Semantic versioning with centralized config, UI version badge, environment labeling, CHANGELOG, GitHub release workflow.
- **Test suite**: 384+ automated tests across unit, integration, and component testing.
- **Deployment**: Vercel deployment pipeline with CI/CD.
