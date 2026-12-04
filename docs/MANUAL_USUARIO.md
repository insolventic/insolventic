# Manual de Usuario — INSOLVENTIC

> Dirigido a operadores, administradores y personal de los centros de conciliación (Armonía, Constructores de Paz).

---

## 1. Ingreso al sistema

1. Ir a la URL del centro (ej. `https://insolventic.vercel.app`).
2. Seleccionar el **centro de conciliación** correspondiente (ver [Figura 1-1](#figura-1-1)).

   <a id="figura-1-1"></a>
   <img src="manual-usuario/img/01-ingreso/01-ingreso-01-selector-centro.png" alt="Pantalla de selección de centro de conciliación con las tarjetas Armonia y Constructores de Paz; la de Constructores de Paz está resaltada." width="1440">

   _Figura 1-1. Selección del centro de conciliación._
   - ① Tarjeta del centro de conciliación.

3. Ingresar email y contraseña (ver [Figura 1-2](#figura-1-2)).

   <a id="figura-1-2"></a>
   <img src="manual-usuario/img/01-ingreso/01-ingreso-02-formulario.png" alt="Formulario Iniciar Sesión del centro Constructores de Paz con el correo de la usuaria escrito y la contraseña oculta." width="488">

   _Figura 1-2. Formulario de inicio de sesión._
   - ① Centro elegido; con **Cambiar** se vuelve a la selección de centro.
   - ② Correo electrónico.
   - ③ Contraseña.
   - ④ Botón **Iniciar Sesión**.
   - ⑤ Enlace para recuperar la contraseña.

4. Si es tu primer ingreso, antes tienes que fijar tu contraseña: al crear tu usuario, el sistema te envía por correo un enlace de activación, válido por 48 horas, para que la establezcas. Si el enlace venció, pide uno nuevo con **¿Olvidó su contraseña?**. Hasta que fijes la contraseña, el sistema no te deja entrar.

Si el correo o la contraseña no coinciden, el formulario muestra un mensaje y no deja entrar (ver [Figura 1-3](#figura-1-3)).

<a id="figura-1-3"></a>
<img src="manual-usuario/img/01-ingreso/01-ingreso-03-credenciales-invalidas.png" alt="Formulario de inicio de sesión con el mensaje Credenciales inválidas. Verifique su correo y contraseña." width="488">

_Figura 1-3. Mensaje cuando el correo o la contraseña no coinciden._

- ① Mensaje de credenciales inválidas.

Mientras la cuenta tenga pendiente fijar su contraseña (ver el paso 4), el formulario responde «Credenciales inválidas» a cualquier contraseña, como en la [Figura 1-3](#figura-1-3): la cuenta nace con una contraseña al azar que nadie conoce. No pruebes contraseñas: cada intento cuenta para el bloqueo de 5 intentos en 15 minutos. Abre el correo de activación o usa **¿Olvidaste tu contraseña?**. El aviso de la [Figura 1-4](#figura-1-4) solo aparece si se escribe la contraseña provisional, algo que no pasa con las cuentas creadas desde **Usuarios**.

<a id="figura-1-4"></a>
<img src="manual-usuario/img/01-ingreso/01-ingreso-04-contrasena-pendiente.png" alt="Formulario de inicio de sesión con el aviso Debe establecer una nueva contraseña, que remite al enlace de activación enviado por correo o a la recuperación de contraseña." width="488">

_Figura 1-4. Aviso al ingresar con la contraseña pendiente de fijar._

- ① Aviso: la contraseña se fija desde el enlace del correo o con la recuperación de contraseña.

**Olvidaste tu contraseña:** link "¿Olvidó su contraseña?" envía un email con un enlace válido por 30 minutos (ver [Figura 1-5](#figura-1-5)).

<a id="figura-1-5"></a>
<img src="manual-usuario/img/01-ingreso/01-ingreso-05-recuperar-contrasena.png" alt="Formulario Recuperar Contraseña del centro Constructores de Paz con el correo de la usuaria escrito y el botón Enviar Instrucciones." width="488">

_Figura 1-5. Formulario de recuperación de contraseña._

- ① Correo electrónico de la cuenta.
- ② Botón **Enviar Instrucciones**.

### 1.1 Términos de uso y política de privacidad

La primera vez que entras, y cada vez que cambia la versión de alguno de los dos documentos, el sistema muestra el diálogo **Términos de uso y política de privacidad** antes de dejarte trabajar:

1. Cada documento aparece con su versión y un enlace que lo abre en otra pestaña: **Términos de uso para operadores** y **Política de tratamiento de datos personales**.
2. Marca las dos casillas: _«Leí y acepto los términos de uso.»_ y _«Declaro que leí la política de tratamiento de datos personales.»_ La política no se acepta, porque los datos que trata son de deudores y acreedores, no tuyos: lo que declaras es que la leíste.
3. Pulsa **Aceptar y continuar**. Si falta una casilla, el diálogo pide _«Marque las casillas para continuar.»_

El diálogo no se cierra con Esc ni con un clic afuera. La única forma de salir sin aceptar es **Cerrar sesión**. Queda registrado tu usuario, la versión de cada documento y la fecha. Ese registro no se puede modificar y lo ves en **Mi Perfil → Términos y privacidad**: cada versión aceptada, con la marca **Vigente** o **Versión anterior**.

---

## 2. Roles y permisos

Los 6 roles con los que arranca cada centro (`src/prisma/seed.ts`):

| Rol                          | Alcance                                                                                                        |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Administrador**            | Acceso total: casos, usuarios, roles, reportes, auditoría, eliminar casos/deudores/acreedores                  |
| **Operadora de Insolvencia** | Crear y editar casos, acreedores y deudores; generar documentos. No elimina casos ni administra usuarios/roles |
| **Abogado**                  | Crear y editar casos (ve también los casos propios); genera documentos. No elimina nada                        |
| **Asistente Legal**          | Solo consulta de casos (propios y en general) y de acreedores/deudores; genera documentos                      |
| **Secretaria**               | Solo consulta de casos y documentos — sin crear, editar ni generar                                             |
| **Usuario**                  | Consulta de los casos en los que figura como cliente, de deudores, acreedores y documentos; ve notificaciones  |

Los permisos son configurables por rol desde **Usuarios → Roles y Permisos** (ver 10).

---

## 3. Dashboard

Al ingresar verás:

- **Selector de tareas:** accesos a los módulos que tu rol puede usar (ver [Figura 3-1](#figura-3-1)).
- **Indicadores:** total de casos, casos de este mes, audiencias de los próximos 7 días, deuda total y acreedores registrados; cuando hay pagos vencidos, también su número (ver [Figura 3-2](#figura-3-2)).
- **Gráficos:** casos por tipo, casos por fase y casos nuevos de los últimos 6 meses (ver [Figura 3-2](#figura-3-2)).
- **Casos recientes:** los últimos 5 casos ingresados, con su fase (ver [Figura 3-3](#figura-3-3)).
- **Notificaciones:** las más recientes, en el panel de la derecha; la campana de la barra superior indica cuántas hay sin leer (ver [Figura 3-1](#figura-3-1)).

<a id="figura-3-1"></a>
<img src="manual-usuario/img/03-dashboard/03-dashboard-01-vista-general.png" alt="Dashboard de la administradora con la búsqueda y la campana en la barra superior, el selector de tareas con nueve módulos y el panel de notificaciones a la derecha." width="1440">

_Figura 3-1. Dashboard de la Administradora: barra superior, selector de tareas y notificaciones._

- ① Búsqueda global.
- ② Campana, con el número de notificaciones sin leer.
- ③ Selector de tareas: un acceso por cada módulo permitido al rol.
- ④ Panel de notificaciones recientes.

<a id="figura-3-2"></a>
<img src="manual-usuario/img/03-dashboard/03-dashboard-02-indicadores.png" alt="Indicadores del dashboard (Total Casos, Casos este Mes, Audiencias Próximas, Deuda Total, Acreedores Totales y Pagos Vencidos) y los gráficos Casos por Tipo y Casos por Fase." width="978">

_Figura 3-2. Indicadores y gráficos del dashboard._

- ① Indicadores.
- ② Gráfico de casos por tipo de servicio.
- ③ Gráfico de casos por fase.

<a id="figura-3-3"></a>
<img src="manual-usuario/img/03-dashboard/03-dashboard-03-casos-recientes.png" alt="Tabla Casos Recientes con los cinco últimos casos: número, deudor, tipo, fase, monto, acreedores y fecha." width="978">

_Figura 3-3. Casos recientes._

- ① Los cinco casos ingresados más recientemente.

El selector de tareas cambia con el rol. La Secretaria, por ejemplo, solo ve **Gestión de Casos** y **Documentos** (ver [Figura 3-4](#figura-3-4)).

<a id="figura-3-4"></a>
<img src="manual-usuario/img/03-dashboard/03-dashboard-04-secretaria.png" alt="Selector de tareas de la Secretaria con solo dos accesos: Gestión de Casos y Documentos." width="978">

_Figura 3-4. Selector de tareas de la Secretaria._

- ① Solo los módulos que permite su rol.

---

## 4. Gestión de casos

### 4.1 Crear un caso

`Casos → Crear nuevo caso`, y en el menú elegir el tipo de servicio (ver [Figura 4.1-1](#figura-4-1-1)).

<a id="figura-4-1-1"></a>
<img src="manual-usuario/img/04-casos/04-casos-crear-caso-01-menu.png" alt="Botón Crear nuevo caso con su menú desplegado y las opciones Insolvencia, Conciliación y Acuerdos de apoyo." width="312">

_Figura 4.1-1. Botón «Crear nuevo caso» y su menú de tipos de servicio._

- ① Botón **Crear nuevo caso**.
- ② Opción **Insolvencia**.
- ③ Opción **Conciliación**.

El formulario se abre en la pestaña 1; las pestañas se recorren con **Siguiente** o haciendo clic en ellas (ver [Figura 4.1-2](#figura-4-1-2)).

<a id="figura-4-1-2"></a>
<img src="manual-usuario/img/04-casos/04-casos-crear-caso-02-solicitante-vacio.png" alt="Formulario Crear Nuevo Caso abierto en la pestaña 1. Solicitante, con el selector de deudor vacío y la deuda total en cero." width="1152">

_Figura 4.1-2. Formulario de alta de insolvencia al abrirse, en la pestaña Solicitante._

- ① Las siete pestañas del formulario.
- ② Selector del deudor.
- ③ Botón para crear un deudor nuevo.
- ④ Deuda total, que se calcula a partir de los acreedores.

Si al pulsar **Crear Caso** falta un dato obligatorio, el formulario vuelve a la primera pestaña con errores, marca en rojo las pestañas y los campos que faltan, y un aviso «Campos incompletos» los enumera (ver [Figura 4.1-3](#figura-4-1-3)).

<a id="figura-4-1-3"></a>
<img src="manual-usuario/img/04-casos/04-casos-crear-caso-03-error-validacion.png" alt="Formulario Crear Nuevo Caso con las pestañas Solicitante y Acreedores marcadas en rojo, el selector de deudor con borde rojo, el mensaje La deuda total es requerida y un aviso Campos incompletos que enumera los datos faltantes." width="1440">

_Figura 4.1-3. Errores de validación al intentar crear el caso sin los datos obligatorios._

- ① Pestaña **Solicitante**, marcada con errores.
- ② Pestaña **Acreedores**, marcada con errores.
- ③ Selector del deudor sin diligenciar.
- ④ Mensaje del campo con error.
- ⑤ Aviso «Campos incompletos» con la lista de lo que falta.

**Pestañas del formulario (insolvencia):**

1. **Solicitante** — deudor (se elige uno existente o se crea con el botón de al lado), causas de la insolvencia, ámbito de aplicación (persona natural no comerciante o pequeño comerciante) y operador del caso. La deuda total se calcula sola a partir de los acreedores (ver [Figura 4.1-4](#figura-4-1-4) y [Figura 4.1-5](#figura-4-1-5)).

   <a id="figura-4-1-4"></a>
   <img src="manual-usuario/img/04-casos/04-casos-crear-caso-04-solicitante-deudor.png" alt="Pestaña Solicitante con el deudor Jorge Enrique Salazar Peña seleccionado, su ficha de datos, la deuda total de 45.440.000 pesos y dos causas de insolvencia marcadas." width="1152">

   _Figura 4.1-4. Pestaña Solicitante diligenciada: deudor, ficha, deuda total y causas._
   - ① Deudor seleccionado.
   - ② Ficha con los datos del deudor.
   - ③ Deuda total, calculada desde los acreedores.
   - ④ Causas de la insolvencia.

   <a id="figura-4-1-5"></a>
   <img src="manual-usuario/img/04-casos/04-casos-crear-caso-05-solicitante-datos-caso.png" alt="Parte inferior de la pestaña Solicitante con el ámbito Persona natural no comerciante elegido y el operador del caso asignado." width="1152">

   _Figura 4.1-5. Ámbito de aplicación y operador del caso._
   - ① Ámbito de aplicación.
   - ② Operador del caso; recibe las alertas de audiencia y de pago vencido del expediente.

2. **Situación** — cónyuge o compañero(a) permanente (sociedad conyugal vigente/disuelta), información laboral y económica (ingresos, gastos, recursos disponibles, obligaciones alimentarias), cesación de pagos y procesos judiciales en curso (ver [Figura 4.1-6](#figura-4-1-6)).
   - **Gastos mensuales**, por concepto y agrupados: Vivienda y servicios, Alimentación y hogar, Salud y seguros, Educación, Familia, Transporte e Impuestos. Cada concepto pide el valor en su periodicidad: los impuestos y los uniformes se escriben como **valor anual**, y la matrícula como valor anual (colegio) o semestral (universidad). El sistema los lleva a un valor mensual.
   - **Otros gastos**, con **Agregar otro gasto**: un concepto libre (por ejemplo, «Gas») y su valor. Cada fila se quita con su botón.
   - El **Total gastos mensuales** se calcula mientras escribes. Es el que usan los documentos y los reportes, y la Solicitud imprime la tabla por concepto.
   - **Cesación de pagos**: el pasivo en mora y los demás valores se calculan solos, a partir de los días de mora de cada acreedor. Se muestran como información, no como campos para escribir.
   - **Procesos judiciales**: de cada proceso se registra el **Juzgado actual** (obligatorio) y, si el proceso empezó en otro despacho, el **Juzgado de origen**. La Solicitud imprime los dos.

   <a id="figura-4-1-6"></a>
   <img src="manual-usuario/img/04-casos/04-casos-crear-caso-06-ingresos-gastos.png" alt="Pestaña Situación con el ingreso principal de 4.200.000 pesos, los gastos del mes que suman 3.100.000 y el recuadro Recursos disponibles con 1.100.000 pesos." width="1152">

   _Figura 4.1-6. Ingresos, gastos y recursos disponibles del deudor._
   - ① Ingreso principal mensual.
   - ② Total de gastos mensuales, calculado.
   - ③ Recursos disponibles (ingresos menos gastos), base de la cuota de la propuesta.

3. **Acreedores** — acreedores y deudas: capital, intereses, tasa y tipo de deuda; la clasificación del crédito, la clase y el % de acreencia se calculan solos. Incluye también libranzas y servicios públicos suspendidos (ver [Figura 4.1-7](#figura-4-1-7)).

   <a id="figura-4-1-7"></a>
   <img src="manual-usuario/img/04-casos/04-casos-crear-caso-07-acreedor.png" alt="Formulario del Acreedor número 1 con Banco Andino de Fomento S.A., capital de 32.500.000 pesos, tipo de deuda Personal y clase Quinta calculada." width="1152">

   _Figura 4.1-7. Datos de un acreedor y su deuda._
   - ① Nombre del acreedor.
   - ② Capital de la deuda, con separador de miles.
   - ③ Tipo de deuda.
   - ④ Clase, calculada según el tipo de deuda.

4. **Bienes** — muebles, inmuebles, vehículos, con avalúo.
5. **Propuesta** — resumen de obligaciones por clase y flujo de caja (cuota mensual y plazo), que se calculan con los datos de las pestañas 2 y 3; período de gracia, dación en pago, quitas, condonación de intereses y orden de prelación (ver [Figura 4.1-8](#figura-4-1-8)).

   <a id="figura-4-1-8"></a>
   <img src="manual-usuario/img/04-casos/04-casos-crear-caso-08-propuesta.png" alt="Pestaña Propuesta con el resumen financiero por clase, el total de obligaciones de 45.440.000 pesos, la cuota mensual propuesta de 1.100.000 y el plazo estimado de 42 meses." width="1152">

   _Figura 4.1-8. Resumen por clase y flujo de caja calculados._
   - ① Total de obligaciones.
   - ② Cuota mensual propuesta.
   - ③ Plazo estimado.

6. **Legal** — declaraciones (veracidad, buena fe, no ocultamiento, autorizaciones), tarifa y fundamentos de derecho, notificaciones, apoderado y firma del solicitante.
7. **Documentos** — carga de los documentos del caso (ver el párrafo siguiente).

**Documentos del caso:** PDF, JPG o PNG, máx. 4 MB por archivo, en la pestaña de documentos del formulario, al crear o al editar el caso. No hay límite para el total. Un archivo más pesado se rechaza al elegirlo; un PDF comprimido o una foto en menor resolución suelen caber. Si alguno no se puede subir al guardar, los demás quedan guardados y un aviso dice cuál falló y por qué; se vuelve a adjuntar desde **Editar caso → Documentos**.

El sistema comprueba el contenido real de cada archivo, no solo su extensión: un archivo renombrado a `.pdf` que no es un PDF se rechaza.

**El Poder se carga en dos piezas** cuando el deudor actúa por medio de apoderado:

- **Poder: captura del correo enviado al centro de conciliación.** Debe verse quién lo envió, a quién y en qué fecha.
- **Poder firmado con requisitos notariales.**

El Poder figura como **Completo** cuando están las dos piezas, y como **Incompleto** si falta alguna. Se ve así en el formulario y en el detalle del caso.

La [Figura 4.1-9](#figura-4-1-9) muestra la pestaña con un archivo rechazado por tamaño.

<a id="figura-4-1-9"></a>
<img src="manual-usuario/img/04-casos/04-casos-crear-caso-09-documentos.png" alt="Pestaña Documentos con la cédula y el certificado REDAM cargados en verde, el certificado de ingresos pendiente en rojo y un aviso que rechaza un archivo de 5,2 MB porque el máximo es 4 MB." width="1440">

_Figura 4.1-9. Carga de documentos, con un archivo rechazado por tamaño._

- ① Formatos admitidos y tamaño máximo por archivo.
- ② Documento obligatorio cargado.
- ③ Documento obligatorio pendiente.
- ④ Aviso de rechazo, con el peso del archivo.

Con todo completo, **Crear Caso** guarda el expediente y el caso aparece en el listado con su número (ver [Figura 4.1-10](#figura-4-1-10)).

<a id="figura-4-1-10"></a>
<img src="manual-usuario/img/04-casos/04-casos-crear-caso-10-caso-en-listado.png" alt="Listado de casos con la fila del caso nuevo INSOL-000005 de Jorge Enrique Salazar Peña resaltada, en fase Inicial y con monto total de 45.440.000 pesos." width="1230">

_Figura 4.1-10. El caso recién creado en el listado de casos._

- ① Caso nuevo, con el número que le asignó el sistema.

**Para un caso de Conciliación**, el formulario cambia a tres pestañas
(Solicitante, Partes y Solicitud): asunto y cuantía,
audiencia virtual (Zoom: ID, código de acceso, enlace), convocante/convocado
y sus apoderados, fechas reales del trámite (solicitud, citación,
desistimiento), menores de edad (alimentos/unión marital), cláusulas del
acuerdo, causa de terminación anormal, resultado del informe del
conciliador, y — si aplica el trámite — los datos de la Aclaración de Acta
(qué campo tenía el error, valor incorrecto/correcto) y de las referencias
del acta de unión marital que se disuelve o aclara (ver [Figura 4.1-11](#figura-4-1-11) y [Figura 4.1-12](#figura-4-1-12)).

<a id="figura-4-1-11"></a>
<img src="manual-usuario/img/04-casos/04-casos-crear-caso-11-conciliacion-partes.png" alt="Pestaña Partes de un caso de conciliación con los datos del convocado Gustavo Adolfo Ríos Mejía y las secciones opcionales de apoderado del convocante y del convocado." width="1152">

_Figura 4.1-11. Conciliación: pestaña Partes._

- ① Las tres pestañas de la conciliación.
- ② Datos del convocado (contraparte).
- ③ Apoderado del convocante.
- ④ Apoderado del convocado.

<a id="figura-4-1-12"></a>
<img src="manual-usuario/img/04-casos/04-casos-crear-caso-12-conciliacion-solicitud.png" alt="Pestaña Solicitud de un caso de conciliación con el asunto, la cuantía de 6.800.000 pesos, las fechas reales del trámite y los datos de la audiencia virtual por Zoom." width="1152">

_Figura 4.1-12. Conciliación: pestaña Solicitud._

- ① Asunto y cuantía.
- ② Fechas reales del trámite.
- ③ Audiencia virtual (Zoom).

**Borrador y cierre protegido.** Mientras llenas el formulario, el sistema guarda un borrador en este navegador. La tecla Esc y un clic fuera del diálogo no lo cierran. Si lo cierras con cambios sin guardar (con **Cancelar** o la X), pregunta _«¿Salir sin guardar?»_. Cerrar o recargar la pestaña del navegador también pide confirmación.

- **Seguir editando** vuelve al formulario.
- **Salir** lo cierra, y el borrador se conserva durante 48 horas.

Al volver a abrir el formulario aparece el aviso _«Tienes un borrador sin guardar de…»_, con dos opciones:

- **Restaurar** continúa donde lo dejaste. Los archivos adjuntos no se guardan en el borrador y hay que volver a cargarlos.
- **Empezar de cero** abre el formulario vacío.

El borrador funciona igual en la edición de casos, en el alta y la edición de deudores y acreedores, y en el alta de roles. Vive solo en ese navegador: no se comparte con otros equipos ni con otros usuarios, y **Cerrar sesión** lo borra.

**Montos en pesos:** todo campo de dinero (ingresos, gastos, deudas,
cuantía) muestra el separador de miles mientras se escribe —`1.500.000`, no
`1500000`— para que sea más fácil verificar que el monto es el correcto (ver
[Figura 4.1-6](#figura-4-1-6) y [Figura 4.1-7](#figura-4-1-7)).

### 4.2 Filtrar y buscar casos

En el listado (ver [Figura 4.2-1](#figura-4-2-1)) puedes filtrar por:

- Texto libre (número de caso, nombre del deudor, cédula)
- **Tipo de servicio** (Insolvencia / Conciliación / Acuerdo de Apoyo)
- Fase (cualquiera de las 13 fases del expediente; ver [Figura 4.2-2](#figura-4-2-2) y 4.4)

<a id="figura-4-2-1"></a>
<img src="manual-usuario/img/04-casos/04-casos-listado-01-vista-general.png" alt="Pantalla Gestión de Casos con los botones Papelera y Crear nuevo caso, los indicadores, la búsqueda con los filtros de tipo y fase, y la tabla de casos con las acciones de cada fila." width="1440">

_Figura 4.2-1. Listado de casos._

- ① Botón **Crear nuevo caso**.
- ② Botón **Papelera**.
- ③ Búsqueda y filtros por tipo de servicio y por fase.
- ④ Acciones del caso: ver, editar, cambiar fase y eliminar.

<a id="figura-4-2-2"></a>
<img src="manual-usuario/img/04-casos/04-casos-listado-02-filtro-fase.png" alt="Filtro de fase desplegado con la opción Todas las fases marcada y las 13 fases del expediente, de Inicial a Terminado." width="280">

_Figura 4.2-2. Filtro de fase desplegado._

- ① Filtro de fase.
- ② Las 13 fases del expediente.

### 4.3 Editar un caso

En el listado, acción **Editar caso** (ícono de lápiz) de la fila del caso (ver [Figura 4.2-1](#figura-4-2-1), ④). El sistema protege contra ediciones concurrentes:

> ⚠️ **Si dos usuarios editan el mismo caso al tiempo**, quien guarde último recibirá el mensaje _"Este caso fue modificado por otro usuario. Recargue y vuelva a intentarlo."_ — el diálogo se cerrará automáticamente.

El diálogo **Editar Caso** reparte los datos en pestañas numeradas (ver [Figura 4.3-1](#figura-4-3-1)); los cambios se guardan con **Guardar Cambios**, al pie del diálogo.

<a id="figura-4-3-1"></a>
<img src="manual-usuario/img/04-casos/04-casos-editar-01-dialogo.png" alt="Encabezado del diálogo Editar Caso INSOL-000005 con el nombre del deudor y las pestañas de 1. Solicitante a 8. Documentos." width="1152">

_Figura 4.3-1. Diálogo de edición de un caso de insolvencia._

- ① Pestañas con los datos del caso.

**Procesos judiciales en la edición.** Se pueden agregar, corregir y quitar, y se guardan con el resto del caso:

- Una fila nueva se quita sin más.
- Para quitar un proceso ya guardado, el sistema pide confirmación (_«¿Quitar este proceso judicial?»_). Si el caso ya tiene documentos generados que lo citan (la Solicitud o el oficio de Suspensión), esos documentos no cambian. Si ya se entregaron, hay que regenerarlos y reenviarlos.

La edición también guarda un borrador y pide confirmación antes de cerrar sin guardar (ver 4.1).

### 4.3.1 Eliminar y restaurar un caso (papelera)

**Eliminar** un caso lo manda a la **papelera**: deja de aparecer en listados, búsquedas, reportes, alertas, pagos y documentos, pero no se pierde nada. Hay que escribir el número del caso para confirmar (ver [Figura 4.3.1-1](#figura-4-3-1-1)).

<a id="figura-4-3-1-1"></a>
<img src="manual-usuario/img/04-casos/04-casos-papelera-01-eliminar.png" alt="Diálogo Eliminar Caso del caso INSOL-000004 con sus datos, la nota de que se puede restaurar y el número del caso escrito para confirmar." width="448">

_Figura 4.3.1-1. Confirmación para mandar un caso a la papelera._

- ① Datos del caso que se va a eliminar.
- ② Número del caso, escrito para confirmar.
- ③ Botón **Eliminar Caso**.

<!-- La leyenda de arriba y la lista de abajo son listas distintas. -->

- **Ver la papelera y restaurar:** botón **Papelera** en Gestión de Casos. Lo ve quien puede eliminar casos (Administrador y Operadora de Insolvencia). **Restaurar** devuelve el caso tal como estaba (ver [Figura 4.3.1-2](#figura-4-3-1-2)).

  <a id="figura-4-3-1-2"></a>
  <img src="manual-usuario/img/04-casos/04-casos-papelera-02-operadora.png" alt="Papelera vista por la operadora: el caso CONC-000002, eliminado el 14 de noviembre de 2026 por Diana Marcela Restrepo Gil, con el botón Restaurar." width="896">

  _Figura 4.3.1-2. Papelera vista por la Operadora: solo puede restaurar._
  - ① Fecha de eliminación y usuario que eliminó el caso.
  - ② Botón **Restaurar**.

- **Eliminar definitivamente:** solo el **Administrador**, desde la papelera, escribiendo de nuevo el número del caso. Borra el caso y todo lo asociado y **no se puede deshacer**. Úselo solo cuando corresponda una supresión de datos (ver «Derechos de los titulares» en la **Política de privacidad**, enlace **Privacidad** al pie de cada pantalla). Ver [Figura 4.3.1-3](#figura-4-3-1-3) y [Figura 4.3.1-4](#figura-4-3-1-4).

  <a id="figura-4-3-1-3"></a>
  <img src="manual-usuario/img/04-casos/04-casos-papelera-03-administrador.png" alt="Papelera vista por la administradora: junto a Restaurar aparece el botón rojo para eliminar definitivamente el caso CONC-000002." width="896">

  _Figura 4.3.1-3. Papelera vista por la Administradora._
  - ① Botón **Restaurar**.
  - ② Botón para eliminar el caso definitivamente.

  <a id="figura-4-3-1-4"></a>
  <img src="manual-usuario/img/04-casos/04-casos-papelera-04-confirmar-borrado.png" alt="Confirmación del borrado definitivo de CONC-000002: advertencia de que no se puede deshacer, campo para escribir el número del caso y botón Eliminar definitivamente todavía inactivo." width="896">

  _Figura 4.3.1-4. Confirmación del borrado definitivo._
  - ① Advertencia: el borrado no se puede deshacer.
  - ② Número del caso, escrito de nuevo para confirmar.
  - ③ Botón **Eliminar definitivamente**; se activa solo cuando el número coincide.

- Un **deudor** que tenga casos (incluidos los de la papelera) no se puede eliminar: primero hay que eliminar sus casos.

### 4.4 Transiciones de fase

El expediente tiene 13 fases (`Inicial` → `Terminado`). La fase se cambia
desde el listado, con la acción **Cambiar fase** de cada caso: el diálogo
muestra la fase actual y solo las transiciones **válidas desde ella** — el
sistema no deja saltar fases (ver [Figura 4.4-1](#figura-4-4-1)).

<a id="figura-4-4-1"></a>
<img src="manual-usuario/img/04-casos/04-casos-fases-01-transiciones.png" alt="Diálogo Cambiar Fase del Caso para INSOL-000005 en fase Inicial, con las transiciones disponibles a Admisión, Rechazo y Retiro." width="448">

_Figura 4.4-1. Transiciones válidas desde la fase Inicial._

- ① Fase actual del caso.
- ② Transiciones disponibles desde esa fase.

**Las 5 fases que distinguen el desenlace de la negociación**, en vez de
caer todas a `Fracaso` con el mismo paquete de documentos:

| Fase                  | Cuándo se usa                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Rechazo**           | La solicitud se rechaza de entrada, antes de admitir — no es un fracaso de negociación                          |
| **Retiro**            | El solicitante se retira **antes** de que el caso sea admitido                                                  |
| **Desistimiento**     | El deudor abandona el trámite **después** de admitido. Pide un subtipo: _No pago de tarifas_ o _Abandono total_ |
| **Acuerdo impugnado** | Hay una impugnación pendiente ante el juez sobre un acuerdo ya aprobado                                         |
| **Acuerdo reformado** | El juez ordena corregir el acuerdo y se corrige dentro del plazo                                                |

**Fracaso** (la fase que ya existía) pide un subtipo de entre 13 — por
ejemplo _Inasistencia del deudor_, _Incumplimiento_, _Impugnación del
acuerdo_, _Muerte del deudor_ — porque cada uno genera un paquete de
documentos distinto.

Al elegir **Fracaso** o **Desistimiento**, el diálogo pide el subtipo y la
fecha antes de confirmar el cambio (ver [Figura 4.4-2](#figura-4-4-2)). Las
demás transiciones se aplican al elegirlas.

<a id="figura-4-4-2"></a>
<img src="manual-usuario/img/04-casos/04-casos-fases-02-subtipo.png" alt="Diálogo Cambiar Fase del Caso para INSOL-000001, de En negociación a Fracaso, con el subtipo Inasistencia del Deudor y la fecha 16/11/2026." width="448">

_Figura 4.4-2. Paso a Fracaso: subtipo y fecha obligatorios._

- ① Subtipo de fracaso.
- ② Fecha del fracaso.
- ③ Botón **Confirmar cambio de fase**.

Cada transición queda registrada en la **Auditoría** (ver 11).

> `Rechazo`, `Retiro`, `Acuerdo impugnado` y `Acuerdo reformado` todavía no
> tienen su propio paquete de documentos — hoy, al generar documentos
> para un caso en una de esas 4 fases, el sistema usa el Paquete 1 por
> defecto.

Para pasar un caso a **Audiencia programada**, primero hay que programar la audiencia con una fecha de hoy en adelante (ver 4.5). Si no, el sistema responde: _«Para pasar a "Audiencia programada" primero programe la audiencia, con una fecha de hoy en adelante.»_

### 4.5 Programar, reprogramar o cancelar una audiencia

Requiere el permiso **Editar casos**, y solo se puede hacer en casos de tu centro que ya puedes ver.

- **Desde el listado de casos:** acción **Programar audiencia** (ícono de calendario con reloj) en la fila del caso.
- **Desde el Calendario:** botón **Reprogramar** en la tarjeta de la audiencia.

El diálogo muestra el número del caso y, si ya tiene una audiencia, la fecha y la hora actuales. Hay que escribir **Fecha** y **Hora**, y pulsar **Guardar**. Si la fecha ya pasó, el sistema avisa: _«Esta fecha ya pasó. Se guardará como registro, pero no generará alertas.»_

**Aviso de choque de horario.** Al escribir la fecha y la hora, el diálogo revisa si el operador del caso ya tiene otra audiencia ese día, en un caso abierto de tu centro. Si la hay, muestra un recuadro ámbar: _«El operador de este caso ya tiene otra audiencia cerca de esa hora:»_, seguido de la lista de esas audiencias.

- Se considera que cada audiencia dura 60 minutos. Por eso el aviso aparece si la otra audiencia empieza a menos de una hora de la que estás programando: una a las 10:00 choca con una a las 10:30, pero no con una a las 11:00.
- Si la otra audiencia de ese día no tiene hora registrada, aparece como _«Ese día, sin hora registrada»_, porque no se puede descartar el choque.
- Si puedes ver el otro caso, el aviso dice su número y el deudor. Si no, dice solo la hora y _«en un caso que no tienes asignado»_.

Es solo un aviso: puedes pulsar **Guardar** igual. Si el choque es real, conviene reprogramar una de las dos audiencias o cambiar el operador del caso.

La audiencia que se guarda es la vigente: la que muestran el calendario, las alertas, el listado, los reportes y los documentos. La primera audiencia que se fijó en el caso se conserva aparte, y es la que cita el Auto de Admisión.

**Cancelar una audiencia:** en el mismo diálogo, **Cancelar audiencia** y después **Sí, cancelar audiencia**. La audiencia deja de aparecer en el calendario y en las alertas. Si el caso estaba en **Audiencia programada**, vuelve a **En negociación**, y el aviso lo dice.

> Que cancelar la audiencia devuelva el caso a «En negociación» también en los casos de conciliación está pendiente de confirmación con la abogada. Mientras tanto, conviene no cancelar audiencias de conciliación en esa fase sin consultarlo.

Un caso cerrado no admite audiencias nuevas, y sus audiencias futuras salen del calendario y de las alertas.

---

## 5. Deudores, acreedores, apoderados

Módulos independientes: en cada uno se pueden crear, consultar y editar registros, y eliminarlos con el permiso correspondiente. Al crear un caso puedes vincular un deudor existente o crear uno nuevo al vuelo.

Las listas de deudores y de acreedores tienen búsqueda, un filtro, exportación y las acciones de cada fila (ver [Figura 5-1](#figura-5-1) y [Figura 5-3](#figura-5-3)). El alta de un deudor se diligencia en tres pestañas: Personal, Financiero y Contacto (ver [Figura 5-2](#figura-5-2)).

<a id="figura-5-1"></a>
<img src="manual-usuario/img/05-deudores/05-deudores-01-lista.png" alt="Lista de Deudores con los indicadores de total de deudores, ingresos y deuda, el botón Nuevo Deudor, la búsqueda con filtro por ocupación y exportación, y la tabla con las acciones de cada fila." width="1440">

_Figura 5-1. Lista de deudores._

- ① Botón **Nuevo Deudor**.
- ② Búsqueda, filtro por ocupación y exportación.
- ③ Acciones del deudor: ver, editar y eliminar (esta última, solo con el permiso).

<a id="figura-5-2"></a>
<img src="manual-usuario/img/05-deudores/05-deudores-02-nuevo-deudor.png" alt="Diálogo Nuevo Deudor en la pestaña Personal, con un nombre y un número de documento de ejemplo escritos." width="1024">

_Figura 5-2. Alta de un deudor._

- ① Pestañas Personal, Financiero y Contacto.
- ② Datos personales del deudor.
- ③ Botón **Guardar Deudor**.

<a id="figura-5-3"></a>
<img src="manual-usuario/img/05-deudores/05-deudores-03-acreedores.png" alt="Lista de Acreedores con los indicadores de total de acreedores y deuda, el botón Nuevo Acreedor, la búsqueda con filtro por tipo y exportación, y la tabla con tipo, NIT, representante, contacto y acciones." width="1440">

_Figura 5-3. Lista de acreedores._

- ① Botón **Nuevo Acreedor**.
- ② Búsqueda, filtro por tipo y exportación.
- ③ Acciones del acreedor: ver, editar y eliminar (esta última, solo con el permiso).

**En conciliación:** hay dos roles — **Convocante** (solicitante) y **Convocado** (contraparte). Se gestionan como acreedores bilaterales.

---

## 6. Generación de documentos

Módulo **Documentos**, tarjeta **Generación de Documentos**:

1. **Seleccionar caso.**
2. **Seleccionar paquete.** Se ofrecen solo los paquetes y las plantillas del
   tipo del caso (insolvencia, conciliación o acuerdo de apoyo): los números
   de paquete se repiten entre tipos con contenidos distintos. El número de
   documentos de cada opción se calcula en vivo contra las plantillas
   reales, así que puede variar si se agrega o quita una plantilla. Para un
   caso de insolvencia, las opciones son:
   - Todos los paquetes
   - Paquete 1 — Solicitud
   - Paquete 2 — Admisión y Apertura
   - Paquete 3 — Negociación y Acuerdo
   - Paquete 4 — Terminación Normal
   - Paquete 5 — Fracaso

   Ver [Figura 6-1](#figura-6-1).

   <a id="figura-6-1"></a>
   <img src="manual-usuario/img/06-documentos/06-documentos-01-paquetes.png" alt="Formulario de generación de documentos con la lista de paquetes desplegada: Todos los paquetes con 65 documentos y los paquetes 1 a 5 con su número de documentos." width="1280">

   _Figura 6-1. Lista de paquetes, con el número de documentos de cada uno._
   - ① Selector de paquete.
   - ② Paquetes disponibles.

3. **Seleccionar formato:** Solo PDF / Solo Word / Ambos.
4. **Generar documentos** (ver [Figura 6-2](#figura-6-2)).

   <a id="figura-6-2"></a>
   <img src="manual-usuario/img/06-documentos/06-documentos-02-formulario.png" alt="Formulario de generación con el caso INSOL-000005 de Jorge Enrique Salazar Peña, el Paquete 1 Solicitud, el formato Ambos y el aviso de que el caso ya tiene 4 documentos generados." width="1296">

   _Figura 6-2. Formulario completo antes de generar._
   - ① Caso.
   - ② Paquete.
   - ③ Formato.
   - ④ Aviso: el caso ya tiene documentos generados.
   - ⑤ Botón **Generar Documentos**.

**Lotes grandes (Todos los paquetes, o Paquete 5) se generan por tandas.**
El botón muestra _"Generando tanda X de Y..."_ mientras corre — es normal
que un lote grande tarde más que uno chico, y no se puede volver a hacer
clic hasta que termine. Si una tanda falla a mitad de camino (por ejemplo,
un corte de red), las tandas que ya terminaron **no se pierden**: aparece
un botón **"Reintentar"** que retoma solo la tanda que faltó, no el lote
completo desde el principio.

El sistema:

- Valida que el caso tenga los campos requeridos (muestra faltantes).
- Sube automáticamente los archivos a la carpeta del caso en **Google Drive**.
- Guarda un registro en la pestaña _Documentos_ del caso con link directo.
- Usa el membrete y la firma propios del centro de conciliación del caso
  (logo, nombre del centro, firma de la conciliadora) — cada centro ve sus
  documentos con su propia identidad, no una genérica.

**Alertas que puedes ver:**

- ⚠️ _Este caso ya tiene N documentos generados. Al generar nuevamente se crearán adicionales sin reemplazar los existentes._ (ver [Figura 6-2](#figura-6-2))
- ❌ _Error leyendo plantilla:_ significa que la plantilla base tiene un problema — contacta a soporte.
- ⚠️ _No se generó por datos incompletos:_ el documento se salta (no cuenta como error) porque al caso le falta un dato obligatorio para esa plantilla — complétalo y vuelve a generar.
- ❌ _Falta la firma del operador para <centro>. Contacta al administrador._ (o la firma del director, o el sello). Las firmas y el sello de cada centro los carga el administrador del sistema. Mientras falte una, ese centro no genera documentos, y en un lote no se genera ninguno.
- ⚠️ _Falta la cuenta de consignación de <centro>. Contacta al administrador._ (u otro dato del centro, como el nombre o el cargo del director). Lo que falta es un dato del centro, no del caso. Lo corrige el administrador del sistema, y no se resuelve editando el expediente. Hoy le pasa a Armonía con el Auto por Incumplimiento y el Auto de Reforma, mientras no esté cargada su cuenta de consignación: no es un error del caso.

---

## 7. Vista de documentos del caso

En el detalle del caso (acción **Ver detalles** del listado) → pestaña **8. Documentos**:

- **Estado de Documentos:** si el caso ya tiene carpeta en Google Drive (con el botón **Abrir carpeta** cuando existe) y cuántos documentos se han generado (ver [Figura 7-1](#figura-7-1)).
- **Generar Documentos por Etapa:** un botón por paquete (Solicitud, Admisión, Acuerdo y Fracaso); cada paquete indica los datos que le faltan antes de poder generarlo (ver [Figura 7-2](#figura-7-2)).
- **Documentos Generados:** la lista de documentos del caso; **Ver** abre el documento en una pestaña nueva (ver [Figura 7-3](#figura-7-3)).

<a id="figura-7-1"></a>
<img src="manual-usuario/img/07-documentos-caso/07-documentos-caso-01-pestana.png" alt="Pestaña 8. Documentos del detalle de un caso, con la fase actual y la tarjeta Estado de Documentos: carpeta de Google Drive no creada aún y 4 documentos generados." width="896">

_Figura 7-1. Pestaña Documentos del detalle del caso._

- ① Pestaña **8. Documentos**.
- ② Estado de los documentos del caso.

<a id="figura-7-2"></a>
<img src="manual-usuario/img/07-documentos-caso/07-documentos-caso-02-por-etapa.png" alt="Tarjeta Generar Documentos por Etapa con los paquetes de Solicitud, Admisión, Acuerdo y Fracaso; los de Admisión y Acuerdo indican los datos que les faltan." width="896">

_Figura 7-2. Generación de documentos por etapa._

- ① Botón **Generar** de un paquete disponible.
- ② Datos que faltan para poder generar un paquete.

<a id="figura-7-3"></a>
<img src="manual-usuario/img/07-documentos-caso/07-documentos-caso-03-generados.png" alt="Lista Documentos Generados con cuatro documentos del caso y un botón Ver en cada uno." width="896">

_Figura 7-3. Documentos generados del caso._

- ① Documentos generados del caso.
- ② Botón **Ver**.

Los documentos del caso se suben desde **Editar** → pestaña **8. Documentos** (ver 4.3).

---

## 8. Trazabilidad de pagos

### 8.1 Generar cronograma

En la pestaña **Pagos** del caso, botón **"Generar Cronograma de Pagos"** crea las cuotas según la propuesta de pago del caso (plazo, periodicidad y fecha de inicio) (ver [Figura 8.1-1](#figura-8-1-1)).

<a id="figura-8-1-1"></a>
<img src="manual-usuario/img/08-pagos/08-pagos-01-sin-cronograma.png" alt="Pestaña Pagos de un caso sin cronograma, con los botones Generar Cronograma de Pagos y Registrar Pago Manual." width="870">

_Figura 8.1-1. Caso sin cronograma de pagos._

- ① Botón **Generar Cronograma de Pagos**.
- ② Botón **Registrar Pago Manual**.

Con el cronograma creado, la pestaña muestra el resumen y cada cuota con su estado (ver [Figura 8.1-2](#figura-8-1-2)).

<a id="figura-8-1-2"></a>
<img src="manual-usuario/img/08-pagos/08-pagos-02-cronograma.png" alt="Pestaña Pagos del caso INSOL-000003 con el resumen (total, pagado, pendiente y una cuota vencida) y el cronograma: seis cuotas pagadas con comprobante, la séptima vencida y las siguientes pendientes." width="896">

_Figura 8.1-2. Cronograma de pagos de un acuerdo en curso._

- ① Resumen: total, pagado, pendiente y cuotas vencidas.
- ② Cuota pagada, con su comprobante.
- ③ Cuota vencida.
- ④ Botón **Pagar** de la cuota.

### 8.2 Registrar un pago

Botón **"Registrar Pago Manual"** (o **"Pagar"** en una cuota del cronograma):

- Monto
- Fecha de pago (solo en el registro manual; al pagar una cuota se registra la fecha del día)
- Método (Transferencia, Efectivo, Cheque, PSE, Otro)
- Observaciones
- **Comprobante** (PDF / JPG / PNG, máx. 4 MB)

Ver [Figura 8.2-1](#figura-8-2-1).

<a id="figura-8-2-1"></a>
<img src="manual-usuario/img/08-pagos/08-pagos-03-registrar-pago.png" alt="Diálogo Registrar Pago de la cuota 7 con el monto, el método PSE, una observación y el comprobante adjunto." width="448">

_Figura 8.2-1. Pago de una cuota del cronograma._

- ① Monto.
- ② Método de pago.
- ③ Observaciones.
- ④ Comprobante.
- ⑤ Botón **Registrar Pago**.

El comprobante se sube automáticamente a `{caso}/Comprobantes/` en Drive. Si el archivo pesa más de 4 MB, el formulario lo rechaza al elegirlo y dice cuánto pesa; una foto o un PDF escaneado suelen bajar de ese tamaño comprimiéndolos o guardándolos en menor resolución (ver [Figura 8.2-2](#figura-8-2-2)).

<a id="figura-8-2-2"></a>
<img src="manual-usuario/img/08-pagos/08-pagos-04-comprobante-pesado.png" alt="Diálogo Registrar Pago con el mensaje: el archivo pesa 5,2 MB y el máximo es 4 MB." width="448">

_Figura 8.2-2. Comprobante rechazado por tamaño._

- ① Mensaje con el peso del archivo y el máximo permitido.

### 8.3 Estados de pago

| Estado      | Significado                                                                                        |
| ----------- | -------------------------------------------------------------------------------------------------- |
| `pendiente` | Cuota programada, sin pago registrado                                                              |
| `pagado`    | Pago registrado (aunque el monto sea menor al de la cuota)                                         |
| `parcial`   | Existe como estado, pero hoy ninguna acción lo asigna: registrar un pago deja la cuota en `pagado` |
| `vencido`   | Fecha de vencimiento superada sin pago                                                             |

### 8.4 Reporte de trazabilidad

`Reportes → Trazabilidad de Pagos`:

- Filtros: estado, fechas, tiene comprobante, búsqueda.
- Totales: recaudado, pendiente, vencido y casos con pagos.
- Tabla expandible por caso con barra de progreso `pagado / obligación total` (ver [Figura 8.4-1](#figura-8-4-1)).

<a id="figura-8-4-1"></a>
<img src="manual-usuario/img/09-reportes/09-reportes-02-trazabilidad-pagos.png" alt="Pestaña Trazabilidad de Pagos en la vista Progreso por Caso: totales recaudado, pendiente y vencido, casos con pagos, y la fila del caso INSOL-000003 con su barra de progreso." width="1440">

_Figura 8.4-1. Reporte de trazabilidad, vista Progreso por Caso._

- ① Botón **Exportar Excel**.
- ② Un caso: obligación, pagado, pendiente, avance y cuotas; la flecha lo despliega.

Los filtros (estado, fechas, comprobante y búsqueda) están en la vista **Todos los Pagos**.

---

## 9. Reportes

| Reporte                   | Contenido                                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Estado de Casos**       | Total de casos, monto total de los casos de insolvencia, casos por fase y casos por tipo de servicio; filtrable por rango de fechas. |
| **Trazabilidad de Pagos** | Ver sección 8.4                                                                                                                      |

Los dos reportes se exportan a Excel (.xlsx) con el botón **Exportar Excel** (ver [Figura 9-1](#figura-9-1)).

En **Estado de Casos**, el rango de fechas filtra por la fecha de creación del caso, en hora de Colombia, e incluye los dos días elegidos. Los casos de la papelera no cuentan. Los casos sin fase se cuentan como «Inicial». El Excel trae los mismos casos que la pantalla, con una hoja **Resumen** y una por servicio; a diferencia de la pantalla, su resumen suma el monto de los tres servicios, no solo el de insolvencia.

<a id="figura-9-1"></a>
<img src="manual-usuario/img/09-reportes/09-reportes-01-estado-casos.png" alt="Pestaña Estado de Casos del módulo Reportes, con los filtros de fecha, los botones Filtrar y Exportar Excel, los totales de casos y de monto en insolvencia, y la tabla Casos por Fase." width="1440">

_Figura 9-1. Reporte Estado de Casos._

- ① Pestañas de los dos reportes.
- ② Botón **Exportar Excel**.

---

## 10. Gestión de usuarios y roles

`Usuarios` (permiso requerido; ver [Figura 10-1](#figura-10-1) y [Figura 10-2](#figura-10-2)):

- Crear usuario: nombre completo, correo electrónico, teléfono, tarjeta profesional, dirección y rol. Todos son obligatorios y están marcados con `*`. El sistema le envía al usuario un correo con un enlace de activación, válido por 48 horas, para que fije su contraseña. Si ese correo no se pudo enviar, al crear la cuenta aparece un aviso amarillo: la cuenta queda creada, y el usuario entra con **¿Olvidaste tu contraseña?**.
- Asignar rol.
- **Columna Términos:** muestra si cada usuario aceptó la versión vigente de los términos y de la política (ver 1.1). Dice **Al día** o **Pendiente**, y debajo, por documento, si la aceptó, si la que aceptó es una versión anterior o si está pendiente, con la versión y la fecha.
- **Cambio de correo:** si se cambia el correo de un usuario, la dirección anterior recibe un aviso, y la auditoría registra el correo anterior y el nuevo.

**Límites al asignar roles y permisos.** Nadie puede usar la gestión de usuarios o de roles para darse más acceso:

- No puedes cambiar tu propio rol.
- Solo puedes asignar roles, o agregar a un rol permisos, que tú mismo tienes.
- Al último Administrador de un centro no se le puede quitar el rol ni eliminar.

<a id="figura-10-1"></a>
<img src="manual-usuario/img/10-usuarios/10-usuarios-01-lista.png" alt="Pantalla Gestión de usuarios y permisos con las pestañas Usuarios y Roles y Permisos, el botón Nuevo Usuario, el filtro por rol y la tabla de usuarios con sus acciones." width="1440">

_Figura 10-1. Lista de usuarios._

- ① Pestañas **Usuarios** y **Roles y Permisos**.
- ② Botón **Nuevo Usuario**.
- ③ Filtro por rol.
- ④ Acciones del usuario: ver, editar y eliminar.

<a id="figura-10-2"></a>
<img src="manual-usuario/img/10-usuarios/10-usuarios-02-nuevo-usuario.png" alt="Diálogo Crear Nuevo Usuario con nombre, correo, teléfono, dirección y el rol Asistente Legal elegido, el aviso de credenciales automáticas y los permisos del rol." width="768">

_Figura 10-2. Alta de un usuario._

- ① Nombre completo.
- ② Correo electrónico.
- ③ Rol, con sus permisos debajo.
- ④ Botón **Crear Usuario**.

`Usuarios → Roles y Permisos` (ver [Figura 10-3](#figura-10-3) y [Figura 10-4](#figura-10-4)):

- Crear rol nuevo.
- Marcar permisos por módulo.

<a id="figura-10-3"></a>
<img src="manual-usuario/img/10-usuarios/10-usuarios-03-roles.png" alt="Pestaña Roles y Permisos con el botón Nuevo Rol y las tarjetas de cada rol; la de Operadora de Insolvencia está resaltada con su botón Editar." width="1440">

_Figura 10-3. Roles del centro y sus permisos._

- ① Botón **Nuevo Rol**.
- ② Tarjeta del rol, con algunos de sus permisos.
- ③ Botón **Editar** del rol.

<a id="figura-10-4"></a>
<img src="manual-usuario/img/10-usuarios/10-usuarios-04-permisos-rol.png" alt="Diálogo Editar Rol de la Operadora de Insolvencia con los permisos agrupados por módulo; el módulo Gestión de Casos muestra 5 de 9 permisos marcados." width="1024">

_Figura 10-4. Permisos de un rol, agrupados por módulo._

- ① Nombre del rol.
- ② Módulo de permisos.
- ③ Permisos marcados del módulo y casilla para marcarlo entero.
- ④ Botón **Guardar Cambios**.

---

## 11. Auditoría

`Auditoría` (permiso requerido): bitácora cronológica de acciones críticas:

- Creación, edición y eliminación de casos, deudores y acreedores; restauración y eliminación definitiva de casos
- Cambios de fase
- Generación de documentos
- Registro de pagos (aparecen como entradas del caso)
- Cambio y restablecimiento de contraseña (aparecen como actualización del usuario)
- Altas, cambios y bajas de usuarios y de roles, incluidos sus permisos

El inicio y el cierre de sesión no quedan registrados.

Filtrable por texto (nombre o usuario), tipo de entidad, acción, usuario y rango de fechas (ver [Figura 11-1](#figura-11-1)). El rango toma días completos en hora de Colombia, de las 00:00 del primero a las 23:59 del último.

**Exportar** descarga un Excel con los registros que cumplen los filtros, hasta 10.000, con la fecha y la hora de Colombia.

<a id="figura-11-1"></a>
<img src="manual-usuario/img/11-auditoria/11-auditoria-01-bitacora.png" alt="Registro de Auditoría con los filtros de texto, entidad, acción, usuario y fechas, y la tabla de registros con fecha, acción, entidad, descripción, usuario y cédula." width="1440">

_Figura 11-1. Registro de auditoría._

- ① Filtros.
- ② Un registro: fecha, acción, entidad, descripción y quién la hizo.

---

## 12. Notificaciones

Icono de campana en la barra superior muestra notificaciones internas. Dos fuentes:

**Eventos del sistema (tiempo real):**

- Caso creado / actualizado / eliminado
- Acreedor, deudor, usuario, rol (alta/modificación/baja)

**Alertas proactivas (se generan automáticamente cada día a las 3:00 a. m., hora de Colombia):**

- **Audiencia próxima** (ícono calendario, ámbar): aparece 48h antes de la fecha de audiencia del caso que tengas asignado.
- **Pago vencido** (ícono triángulo, rojo): aparece cuando un pago programado pasa su fecha límite sin registrarse. El estado del pago pasa automáticamente a "vencido".

Al hacer click se marcan como leídas. Por ahora estas alertas llegan solo a la campana: el envío por correo no está activado.

La página **Notificaciones** las lista todas; **Marcar todas como leídas** las marca de una vez (ver [Figura 12-1](#figura-12-1)).

<a id="figura-12-1"></a>
<img src="manual-usuario/img/12-notificaciones/12-notificaciones-01-centro.png" alt="Centro de Notificaciones de la operadora con el botón Marcar todas como leídas y tres notificaciones: Caso creado, sin leer, y Caso actualizado y Deudor creado, ya leídas." width="1440">

_Figura 12-1. Centro de notificaciones._

- ① Campana, con las notificaciones sin leer.
- ② Botón **Marcar todas como leídas**.
- ③ Notificación sin leer, resaltada.

---

## 13. Preguntas frecuentes

**¿Por qué no puedo editar un caso?**

- Puede estar cerrado (`resultDate` ya fijado).
- No tienes el permiso "Editar casos".
- Tu rol solo tiene permiso "Ver casos".

**El documento generado dice "Error leyendo plantilla":**
Contacta a soporte. La plantilla HTML base puede estar dañada o faltar.

**Subí un comprobante pero no aparece el link:**
Google Drive puede tardar unos segundos en propagar permisos. Recarga la pestaña.

**Al entrar me pide aceptar los términos otra vez:**
Cambió la versión de los términos de uso o de la política de privacidad. Cada versión se acepta una vez (ver 1.1).

**Cerré el formulario sin querer:**
Ábrelo de nuevo y elige **Restaurar** en el aviso del borrador. El borrador dura 48 horas en el mismo navegador; los archivos adjuntos hay que volver a cargarlos (ver 4.1).

**Un documento no se generó y dice «Falta la firma… Contacta al administrador»:**
Al centro le falta cargar una firma o el sello. No se resuelve desde el caso: avisa al administrador del sistema (ver 6).

**¿Puedo recuperar un caso eliminado?**
Sí, mientras esté en la papelera: botón **Papelera** en Gestión de Casos → **Restaurar** (ver 4.3.1). Un caso eliminado definitivamente ya no se puede recuperar desde la aplicación; contacta a un administrador — la auditoría conserva evidencia.

---

## Índice de figuras

- [Figura 1-1](#figura-1-1). Selección del centro de conciliación.
- [Figura 1-2](#figura-1-2). Formulario de inicio de sesión.
- [Figura 1-3](#figura-1-3). Mensaje cuando el correo o la contraseña no coinciden.
- [Figura 1-4](#figura-1-4). Aviso al ingresar con la contraseña pendiente de fijar.
- [Figura 1-5](#figura-1-5). Formulario de recuperación de contraseña.
- [Figura 3-1](#figura-3-1). Dashboard de la Administradora: barra superior, selector de tareas y notificaciones.
- [Figura 3-2](#figura-3-2). Indicadores y gráficos del dashboard.
- [Figura 3-3](#figura-3-3). Casos recientes.
- [Figura 3-4](#figura-3-4). Selector de tareas de la Secretaria.
- [Figura 4.1-1](#figura-4-1-1). Botón «Crear nuevo caso» y su menú de tipos de servicio.
- [Figura 4.1-2](#figura-4-1-2). Formulario de alta de insolvencia al abrirse, en la pestaña Solicitante.
- [Figura 4.1-3](#figura-4-1-3). Errores de validación al intentar crear el caso sin los datos obligatorios.
- [Figura 4.1-4](#figura-4-1-4). Pestaña Solicitante diligenciada: deudor, ficha, deuda total y causas.
- [Figura 4.1-5](#figura-4-1-5). Ámbito de aplicación y operador del caso.
- [Figura 4.1-6](#figura-4-1-6). Ingresos, gastos y recursos disponibles del deudor.
- [Figura 4.1-7](#figura-4-1-7). Datos de un acreedor y su deuda.
- [Figura 4.1-8](#figura-4-1-8). Resumen por clase y flujo de caja calculados.
- [Figura 4.1-9](#figura-4-1-9). Carga de documentos, con un archivo rechazado por tamaño.
- [Figura 4.1-10](#figura-4-1-10). El caso recién creado en el listado de casos.
- [Figura 4.1-11](#figura-4-1-11). Conciliación: pestaña Partes.
- [Figura 4.1-12](#figura-4-1-12). Conciliación: pestaña Solicitud.
- [Figura 4.2-1](#figura-4-2-1). Listado de casos.
- [Figura 4.2-2](#figura-4-2-2). Filtro de fase desplegado.
- [Figura 4.3-1](#figura-4-3-1). Diálogo de edición de un caso de insolvencia.
- [Figura 4.3.1-1](#figura-4-3-1-1). Confirmación para mandar un caso a la papelera.
- [Figura 4.3.1-2](#figura-4-3-1-2). Papelera vista por la Operadora: solo puede restaurar.
- [Figura 4.3.1-3](#figura-4-3-1-3). Papelera vista por la Administradora.
- [Figura 4.3.1-4](#figura-4-3-1-4). Confirmación del borrado definitivo.
- [Figura 4.4-1](#figura-4-4-1). Transiciones válidas desde la fase Inicial.
- [Figura 4.4-2](#figura-4-4-2). Paso a Fracaso: subtipo y fecha obligatorios.
- [Figura 5-1](#figura-5-1). Lista de deudores.
- [Figura 5-2](#figura-5-2). Alta de un deudor.
- [Figura 5-3](#figura-5-3). Lista de acreedores.
- [Figura 6-1](#figura-6-1). Lista de paquetes, con el número de documentos de cada uno.
- [Figura 6-2](#figura-6-2). Formulario completo antes de generar.
- [Figura 7-1](#figura-7-1). Pestaña Documentos del detalle del caso.
- [Figura 7-2](#figura-7-2). Generación de documentos por etapa.
- [Figura 7-3](#figura-7-3). Documentos generados del caso.
- [Figura 8.1-1](#figura-8-1-1). Caso sin cronograma de pagos.
- [Figura 8.1-2](#figura-8-1-2). Cronograma de pagos de un acuerdo en curso.
- [Figura 8.2-1](#figura-8-2-1). Pago de una cuota del cronograma.
- [Figura 8.2-2](#figura-8-2-2). Comprobante rechazado por tamaño.
- [Figura 8.4-1](#figura-8-4-1). Reporte de trazabilidad, vista Progreso por Caso.
- [Figura 9-1](#figura-9-1). Reporte Estado de Casos.
- [Figura 10-1](#figura-10-1). Lista de usuarios.
- [Figura 10-2](#figura-10-2). Alta de un usuario.
- [Figura 10-3](#figura-10-3). Roles del centro y sus permisos.
- [Figura 10-4](#figura-10-4). Permisos de un rol, agrupados por módulo.
- [Figura 11-1](#figura-11-1). Registro de auditoría.
- [Figura 12-1](#figura-12-1). Centro de notificaciones.

---

© 2025–2026 INSOLVENTIC
