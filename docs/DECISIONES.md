# Decisiones de arquitectura — Insolventic

Historial de decisiones técnicas por iteración de trabajo. Material de consulta, separado de `CLAUDE.md`, que apunta aquí.

## 2026-12-07 — Documentos generados: procedencia, revisiones y versiones de plantilla

**Contexto:** un documento emitido no guardaba con qué plantilla, versión ni datos se produjo. Las regeneraciones reales (el lote de `/documents` y las rutas por fase) creaban otra fila sin enlace con la anterior, y la acción de regenerar un documento suelto, que ninguna pantalla llama, la sobrescribía. Las plantillas viven en el repo y cualquier cambio de redacción se aplicaba hacia atrás a todos los casos. El diagnóstico está en `docs/DIAGNOSTICO_PLANTILLAS_EDITABLES.md`; de sus tres opciones se eligió la A: trazabilidad y versionado, con las plantillas en el repo y sin edición desde la aplicación.

**Decisión:**

- **Procedencia por emisión.** Cada fila `Document` generada guarda plantilla (`templateKey`, no `templateId`, que es la FK al catálogo de Drive), variante, versión, fecha de vigencia, huella del contenido y de la presentación, commit del deploy, huella y formato del archivo, usuario, solicitud y los datos usados (`DocumentDataSnapshot`, JSON canónico con gzip, deduplicado por caso y huella, borrado en cascada con el caso). Las firmas no se copian: quedan como su sha256. Las filas anteriores al cambio quedan `LEGACY`, sin inferir nada; el Excel consolidado, `SIN_PLANTILLA`.
- **Un emitido nunca se sobrescribe.** Regenerar crea una fila y enlaza la anterior (`supersededById`). Una sola vigente por caso, plantilla, variante y formato, garantizada por el índice único de `currentKey` con reintento ante `P2002`: el mismo patrón que `activeKey` (§Iteración 2), sin locks externos. El PDF y el DOCX son revisiones independientes porque la ruta manual sube los dos.
- **Versión por fecha de radicación.** La versión de cada plantilla la elige `fechaDeReferenciaDeVigencia` (radicación, y sin ella creación), con intervalos `[desde, hasta)` y fallo cerrado si ninguna rige. Es **provisional**: la valida la abogada, y si cambia, cambia esa función sola. Una versión anterior vive en una copia congelada `<Nombre>@<versión>.html`; `templates/versiones.lock.json` guarda la huella de cada versión, y el script que lo actualiza solo agrega.
- **La presentación no forma parte de la versión.** El CSS se registra por emisión, pero congelarlo obligaría a publicar versión de ~50 plantillas por cada arreglo de estilo.
- **Huellas en LF.** Git guarda `templates/` en LF y un checkout de Windows lo tiene en CRLF; sin normalizar, la misma versión tendría dos huellas.
- **El caso tiene que ser del centro que registra.** `registrarEmision` lo comprueba dentro de la transacción, antes de escribir nada (`CasoFueraDelCentroError`). Los llamadores ya cargan el caso acotado por centro; la comprobación es defensa en profundidad, porque el índice único solo para a otro centro cuando la clave ya existe. Incluye los casos en la papelera: un job que termina después de borrar el caso registra igual.
- **Historial en Drive al mejor esfuerzo, una vez por lote.** Los archivos de las revisiones reemplazadas se mueven a `04-Historial/` después de registrar todo el lote, de a 3 en paralelo, leyendo el caso y resolviendo la carpeta una sola vez. El lote de `/documents` lo deja para después de responder (`after()`), porque su tanda está calibrada contra `maxDuration` y los movimientos no tienen por qué competir con las subidas. Si Drive falla, o la función se corta, el registro ya está hecho y el archivo sigue donde estaba. Reemplaza a `archiveSupersededDocument`, que nunca se invocó.
- **Una errata que tiene que llegar a todos los casos** se publica como versión nueva con fecha de corte en un pasado remoto (`1900-01-01`): la anterior queda congelada y registrada, pero ninguna fecha real la elige. Nunca editando una versión publicada ni regenerando el lock. Funciona para la primera versión de una plantilla; con varias versiones fechadas, una posterior no se puede corregir hacia atrás dentro de su tramo. Quién aprueba que una corrección rija hacia atrás lo decide la abogada. Pasos en el encabezado de `template-versions.ts`.
- **El versionado cubre el HTML de la plantilla, no el texto que inyecta el código.** Lo que llega por placeholders (`placeholder-mapper.ts`, `placeholders/*`, `membrete-centro.ts`) cambia la salida de todas las versiones, también hacia atrás, sin que el lock falle; lo detecta el golden de render. Redacción legal que deba versionarse va en la plantilla.
- **Migración solo aditiva.** Todo nullable; nada se renombra ni se borra. Un generado con `provenance` NULL es equivalente a `LEGACY`: lo escribió el código viejo durante el deploy, después del backfill.

**Non-goals:** edición de plantillas desde la aplicación (opciones B y C del diagnóstico), versionar el CSS, bloquear la regeneración de documentos radicados, reconstruir la procedencia de los documentos LEGACY.

**Consecuencias:** editar el texto de una plantilla exige publicar una versión nueva (pasos en `template-versions.ts`). La lista del caso muestra la vigente y debajo las anteriores. Los conteos que suman filas `Document` (papelera, selector de casos en `/documents`) cuentan también las revisiones anteriores. Quedan para una migración posterior, también aditiva: un índice sobre `Document.data_snapshot_id` (la FK no tiene, y el `SET NULL` de la purga recorre la tabla) y decidir si el índice `(caseId, template_key)` tiene una consulta que lo use. Los ajustes de la revisión independiente del 2026-12-08 están en esta entrada.

## 2026-11-28 — Gastos mensuales: pesos enteros sobre `parsearMonto`, con su propio campo

**Contexto:** el bloque de gastos por concepto (`feat/gastos-mensuales-detallados`) trajo su propio lector de montos (`leerPesosEnteros`) y su propio input (`PesosInput`), contra la trampa de dinero de `CLAUDE.md` ("reusar `parsearMonto` y `MoneyInput`, no reescribirlos"). Lo marcó la revisión independiente del 2026-11-28 (M-2).

**Decisión:**

- **El lector se compone sobre `parsearMonto`.** `leerPesosEnteros` (`src/features/case/gastos-mensuales.ts`) ya no tiene reglas propias de puntos y comas: llama a `parsearMonto` y después exige que el número sea entero, finito, no negativo y seguro. Le agrega dos cosas, las dos propias de un monto **sin centavos**:
  - Antes de leer, `1,234,567` (miles con coma, como llega al pegar desde fuentes en inglés) se pasa a `1234567`. `parsearMonto` lee esa coma como decimal, que es lo correcto para un monto con centavos; en pesos enteros no hay otra lectura que miles.
  - Rechaza lo que no tiene forma de monto escrito por una persona (`1e5`, `0x10`, `.5`), que `Number` aceptaría.
  - El comportamiento no cambió: `1.500.000` → 1500000, `1.234,00` → 1234, y `1234,5` o `1.234,50` se rechazan con "Escriba el valor en pesos enteros, sin decimales".
- **`formatearPesos` es `formatearMonto` sin centavos.**
- **`PesosInput` sigue separado de `MoneyInput`, a propósito.** No es otro parser: muestra y lee con las funciones de arriba. La diferencia es cómo trata lo que se escribe:
  - `MoneyInput` reformatea en cada tecla con `formatearMientrasEscribe`, que toma la coma como decimal y **descarta** el resto de lo pegado. `1,234,567` pegado queda `1,23`, y `1500.50` escrito a mano se vuelve `150.050` sin aviso. Para un monto con centavos es lo esperado; para pesos enteros convierte un error de tipeo en un monto equivocado y silencioso.
  - `PesosInput` solo reformatea mientras se escriben dígitos. Ante cualquier otro carácter deja el texto como está hasta salir del campo, y ahí lo normaliza o muestra el error (con `aria-invalid` y `aria-describedby`). El servidor aplica la misma regla, así que lo que la UI acepta y lo que se guarda coinciden.
  - Unirlos exigiría un modo "enteros" en `MoneyInput` que cambia su comportamiento al escribir, y `MoneyInput` lo usan los demás campos de dinero, que sí llevan centavos.

**Consecuencias:** sigue habiendo un solo parser de dinero (`parsearMonto`). Hay dos campos de dinero: `MoneyInput` para montos con centavos, y `PesosInput` solo para el bloque de gastos por concepto. Un campo nuevo de dinero usa `MoneyInput`, salvo que el requisito sea explícitamente "pesos enteros, rechazar decimales".

## 2026-11-26 — Aceptación de términos: bloquea, falla abierto y no guarda IP

**Problema (N-G-07 del diagnóstico del 2026-11-12):** los términos de uso existían, pero nada probaba que un usuario los hubiera aceptado ni qué versión. Sin ese registro, sus cláusulas valen poco como prueba.

**Decisión:**

- **Qué se guarda.** Tabla `aceptaciones_documentos_legales`, solo de inserts: usuario, centro, documento (`terminos` o `privacidad`), versión, `sha256` del texto, `requestId` y fecha. Guarda también el nombre y el correo del usuario en ese momento. Ninguna action edita ni borra una fila (`src/features/legal/actions.ts`).
- **Sin FK hacia `User`**, como `AuditLog`: la constancia tiene que sobrevivir al borrado de la cuenta. **Tampoco hacia `Tenant`**, para no tocar su bloque del schema, que modifican otras ramas. `purgeTenant` de los tests la borra igual, porque recorre toda tabla con `tenantId`.
- **Sin IP ni user-agent.** Por el principio de necesidad de la Ley 1581, solo se guarda lo indispensable para la prueba. La identidad la da la sesión autenticada (cuenta personal, `tokenVersion`). Una IP de oficina detrás de NAT aporta poco y sumaría una finalidad que declarar en la política. Si el abogado la pide, es una columna nueva.
- **Versión y hash.** La versión es la fecha de "Última actualización" y vive en `src/features/legal/documentos.ts`, de donde la toman las páginas. `tests/unit/legal/version-documentos-legales.test.tsx` hashea el texto del `<article>` de cada página y falla si cambió sin tocar `documentos.ts`. Una aceptación cubre la versión vigente solo si coinciden la versión **y** el hash.
- **Qué entra en el hash (2026-11-29).** Todo lo que el usuario lee como documento: el aviso de borrador, el título, la fecha y el cuerpo. Fuera del `<article>` queda solo el enlace para volver al login, y un test lo comprueba. Antes, el aviso estaba fuera, y quitarlo no habría obligado a nadie a volver a aceptar: el registro no distinguiría el texto aceptado con aviso del texto sin él. El cambio subió las dos versiones a `2026-11-29`. En producción todavía no había aceptaciones, así que no le costó nada a nadie.
- **Privacidad: lectura, no consentimiento.** La política trata datos de deudores y acreedores. El operador no es su titular y no puede consentir por ellos, así que lo que declara es que la leyó.
- **Cuándo se pide.** Al primer ingreso y cada vez que cambia la versión de cualquiera de los dos documentos. El diálogo vive en el header compartido (`DashboardHeaderClient`), que está en todas las páginas con sesión. **Bloquea**: no se cierra con Escape ni con un clic afuera, y la única salida sin aceptar es cerrar sesión. Decisión del usuario.
- **Falla abierto.** Si la consulta de qué falta aceptar falla, el diálogo no aparece y se registra el error. Una caída de la base no puede dejar a un centro sin trabajar en sus casos.
- **Cuentas existentes:** la migración no inserta filas, porque fabricar aceptaciones sería evidencia falsa. Se les pide al próximo ingreso.
- **Dónde se ve:** el historial propio en `/profile` y el estado por usuario en la columna "Términos" de `/users` (permiso `Ver usuarios`, que ya existía).

**Descartado:**

- Hacerlo cumplir en el middleware: corre en edge y no puede consultar Prisma. Meter la versión aceptada en el JWT obligaría a reemitir el token al aceptar.
- Hacerlo cumplir en `authenticateUser`: sumaría una consulta a cada server action, y una falla de esa consulta cerraría toda la app, lo contrario de fallar abierto. La puerta es de UI. La prueba está en la tabla, no en el bloqueo.
- Un trigger que impida `UPDATE`/`DELETE`: el proyecto evita triggers (ver Iteración 2), y nada en la app escribe sobre esas filas.

**Consecuencias:** cambiar el texto de /terminos o /privacidad obliga a subir la versión, y eso hace que todos vuelvan a aceptar. Pasará cuando se completen los `<Completar>` de la política (N-G-01).

## 2026-11-22 — Carpetas de Drive: sin lock, convergen en la más antigua

**Diagnóstico:** `createFolderHierarchy` buscaba cada nivel por nombre, sin orden, y se quedaba con la primera carpeta que devolvía Drive. Dos peticiones simultáneas sobre el mismo caso (un Regenerar y una generación de `/documents`, o el primer comprobante y el job del alta) podían no encontrar la subcarpeta, crearla las dos y quedarse cada una con la suya. Las siguientes caían en cualquiera de las dos, y los documentos del caso quedaban repartidos.

**Decisión:**

- Se usa siempre la carpeta **más antigua** por `createdTime`. La búsqueda pide `orderBy: 'createdTime'` y excluye la papelera (`trashed=false`); después de crear, vuelve a buscar por si otra petición la creó antes (`buscarOCrearCarpeta`, `src/lib/google-drive.ts`).
- La carpeta del caso ya era idempotente en la base: `resolveCaseFolder` la guarda con un `updateMany` condicionado a `driveFolderId = null`, y la petición que pierde usa la guardada.
- La convergencia es **eventual**, no inmediata. Un `files.list` puede no mostrar todavía una carpeta recién creada: si pasa en una carrera, cada petición se queda con la suya y puede subir archivos a ella. Por eso la carpeta que sobra **puede no quedar vacía**. Desde que Drive muestra las dos, todas las peticiones usan la más antigua.
- Cada vez que una búsqueda encuentra más de una carpeta con el mismo nombre, se registra en el log `Carpeta duplicada en Drive; se usa la más antigua` con lo necesario para unirlas a mano: el caso (`caseId`), el centro (`tenantId`), el nombre de la carpeta, la carpeta padre, la usada y las sobrantes. Se repite en cada búsqueda hasta que se unen, y Sentry los agrupa en un solo issue.
- Unirlas es a mano: mover los archivos de la sobrante a la más antigua y borrar la vacía. Nada se mueve ni se borra en Drive desde la app. Mientras tanto no se pierde nada: los documentos del caso guardan su propio id de archivo, y la pestaña Drive de `/documents` recorre la carpeta del caso completa, con las dos subcarpetas.

**Descartado:**

- Un lock en la base por caso (una fila con clave única mientras se crea la carpeta, como `DocumentGenerationRequest.activeKey`): garantiza que no exista una segunda carpeta, pero suma una escritura y una espera a cada subida a Drive (comprobantes, adjuntos, cada documento) para cubrir una carrera rara cuyo peor resultado es una subcarpeta duplicada que se une a mano. Un lock que quede huérfano además bloquea las subidas de ese caso hasta que venza.
- Borrar o vaciar la carpeta que sobra desde la app: puede tener archivos subidos, y un movimiento o un borrado automático que falle a la mitad deja peor estado que una carpeta duplicada registrada en el log.

**Consecuencias:** la garantía es la de la API de Drive, no la de una transacción. Una subcarpeta puede quedar duplicada, con archivos en las dos, hasta que alguien la una con los datos del aviso.

## 2026-11-20 — Firmas de los documentos: en la base, por centro

**Diagnóstico:** el repositorio es público y versionaba cuatro imágenes de firmas manuscritas (`templates/branding/*/firma-operador.png` y `templates/insolvency/img/`), algunas desde febrero de 2026. Las plantillas las leían del disco al generar. Además, la firma de la Designación del Conciliador estaba escrita a mano en la plantilla y salía igual para los dos centros.

**Decisión:**

- Las firmas se guardan en la tabla `imagenes_privadas` (Neon), una fila por **centro y tipo** (`@@unique([tenantId, tipo])`, FK a `Tenant` con borrado en cascada). Si dos centros usan la misma imagen, se guarda dos veces: una fila nunca se comparte entre centros.
- El mapper no emite una ruta sino un ref simbólico sin centro (`imagen-privada:firma-operador`). Cada punto de entrada de la generación (job inicial, etapas, regenerar, vista previa y el lote de `/documents`) resuelve las firmas con el `tenantId` del expediente **antes** de crear carpetas o convertir el primer documento, en una sola consulta, y las inyecta como data URI. El centro sale siempre del expediente, nunca de un valor de la plantilla.
- Si falta una firma, el documento **no se genera**: `ImagenPrivadaFaltanteError` con el centro y el tipo, un mensaje para el usuario sin detalles internos y un evento en Sentry con centro y clave, sin la imagen ni datos del caso. En un lote falla todo antes de empezar. Es el mismo criterio del gate de placeholders sin resolver.
- `inlineAssets` corta si recibe un ref de firma sin resolver, para que un punto de entrada nuevo que olvide resolverlas falle en vez de producir una imagen rota.
- Carga y verificación por scripts (`scripts/imagenes-privadas/`), fuera del ciclo de la app: no hay UI ni ruta que lea o escriba la tabla, y un guardián estático (`tests/unit/security/imagenes-privadas-acceso.test.ts`) lo sostiene. El formato (PNG/JPEG por contenido) y el tamaño (1 MB) se validan al cargar y otra vez al leer.
- `.gitignore` y un paso de `pr.yml` impiden que vuelva a entrar una imagen de firma o sello.

**Descartado:**

- Variables de entorno con la imagen en base64: Vercel limita a 64 KB el total de las variables de un deployment y cuatro firmas en base64 se llevan buena parte, las variables `sensitive` no bajan con `vercel pull` (los builds y la CI las ven vacías) y reemplazar una firma obliga a redeployar.
- Vercel Blob: otro proveedor y otra credencial para cuatro archivos de 20 KB, y una URL que, aun firmada, existe fuera de la app. La base ya está, ya tiene backups y ya aísla por `tenantId`.
- Google Drive: es donde se suben los documentos generados, con permisos pensados para los operadores; mezclar ahí las firmas las expone a quien navega la carpeta, y suma una llamada de red con reintentos a cada generación.
- Leer cada firma por documento con una caché global por instancia: una caché que sobrevive entre peticiones y centros es un punto más donde un centro podría recibir la imagen de otro, y una sola consulta por generación ya es barata.
- Una imagen de ejemplo en desarrollo cuando falta la real: evita cargar firmas en local, pero deja un camino por el que un documento puede salir con una firma falsa.
- **Informar en `/api/health` (con token) qué firmas tiene cada centro** (#217, cerrado el 2026-11-29 tras una segunda opinión). Como información era inocuo: solo presencia, nunca el contenido. Pero habría sido la primera ruta de `src/app/` en consultar la tabla y en importar el módulo, a cambio de poco:
  - las firmas no forman parte del deploy, así que revisarlas después de desplegar no detecta nada que la verificación previa no haya visto;
  - quien puede corregir una faltante necesita las credenciales de la base de todas formas;
  - `verificar.ts` es más fuerte, porque además valida el contenido y el membrete;
  - la versión «completa», con `motivoImagenInvalida`, traería los bytes a una ruta HTTP.

  La verificación es `scripts/release/release.sh <entorno> <sha> verificar` antes del deploy y generar un documento por centro después (`docs/RUNBOOK.md` §8). El guardián es una frontera de módulo, no una lista que se va ampliando: agregar un importador o una consulta exige una entrada aquí.

**Consecuencias:** cada entorno (local, Preview, producción) necesita sus firmas cargadas antes de generar documentos; el checklist de despliegue suma migración → carga → verificación antes del deploy. Las firmas siguen en el historial de git hasta que se reescriba, que es una operación aparte.

**Sello de Constructores de Paz.** Su `logo-firma.png` es un sello, no un logo, así que sigue el mismo camino: tipo `sello`, exigido solo a los centros de `CENTROS_CON_SELLO`, y `{{LOGO_FIRMA_SRC}}` de ese centro pasa a resolverse contra la base. Los logos de Armonía se quedan en `templates/branding/armonia/`.

**Non-goals:** quién firma la Designación del Conciliador por cada centro (ítem 12 de `PENDIENTES_DECISION_LEGAL.md`), una UI para administrar las firmas, y mover a la base los logos que no son sellos, que son públicos.

## 2026-11-08 — Papelera de casos (soft-delete)

**Diagnóstico:** `deleteCase` borraba en cascada y sin recuperación, con expedientes legales reales en producción y backups nunca probados (A-8, GC-M6). Además `deleteDebtor` destruía todos los expedientes del deudor sin la confirmación escrita ni la auditoría de `deleteCase`.

**Decisión (dueño del proyecto):**

- Eliminar marca `deletedAt`, `deletedById` y `deletedByName` (texto, no relación: un usuario borrado no debe arrastrar ni bloquear el registro). Restaurar devuelve el caso entero; nada se borra al mandarlo a la papelera.
- Ver la papelera y restaurar: el mismo permiso que elimina (`Eliminar casos`).
- Borrado físico (`purgeCase`): permiso nuevo `Eliminar casos definitivamente`, que la migración `20261109000000_case_papelera` crea en cada centro y da **solo** a Administrador. Solo sobre casos ya en la papelera, con confirmación escrita contra la base y auditoría `purged` antes de borrar (si no queda escrita, no se borra). Nunca automático: chocaría con la retención documental.
- `deleteDebtor` se niega si el deudor tiene casos, incluidos los de la papelera.

**Dónde vive el filtro:** una extensión de `query` en `src/lib/prisma.ts` pasa toda operación sobre `Case` por `conFiltroDePapelera` (`src/lib/papelera.ts`): si el `where` no nombra `deletedAt`, agrega `deletedAt: null`. Son ~60 consultas en 13 módulos; filtrarlas una por una garantizaba omisiones futuras (mismo criterio que el escapado de placeholders en el punto de fusión). Aplica también dentro de `$transaction(async (tx) => …)` — verificado contra Postgres real. Las lecturas **anidadas** (`debtor` → `cases`, `payment` → `case`, avisos) no pasan por extensiones de Prisma y filtran a mano con `CASO_ACTIVO` / `AVISO_SIN_CASO_EN_PAPELERA`; una guarda en `tests/unit/cases/papelera.test.ts` falla si aparece un `cases: true` en una action.

**Descartado:**

- Filtrar a mano en cada consulta: la omisión es silenciosa (un caso eliminado reaparece en un reporte) y nadie la nota.
- Una vista de Postgres o RLS: el proyecto no usa ninguna de las dos y exigía cambiar cómo Prisma lee `Case`.
- Purga automática tras N días: contradice la obligación de conservar expedientes.

**Non-goals:** borrar la carpeta de Drive al purgar (sigue pendiente GC-M6; el registro guarda `driveFolderId`), soft-delete de otros modelos, y recortar quién tiene `Eliminar casos` (decisión del 2026-10-17, que ahora es menos crítica porque eliminar es reversible).

## 2026-11-05 — ¿Alcanzan 4 MB? Drive no lo puede responder; se mide hacia adelante

**Por qué no se midió Drive:** lo que hay guardado no dice cuánto pesa lo que la gente quiere subir, solo lo que cupo.

- Antes de este límite no había `bodySizeLimit`, así que Next cortaba el cuerpo en 1 MB: por la app solo entraban archivos de hasta unos 760 KB. Lo que pase de eso en Drive se subió a mano.
- Los comprobantes fallan desde el 2026-03-24 (`e777c30`): `uploadReceiptToDrive` recibía como carpeta el primer carácter del id. Lo corrige `#178`. Por la app no debería haber ninguno en Drive.

Cualquier porcentaje "sobre 4 MB" calculado con esos datos saldría cerca de cero por construcción, y se leería como evidencia a favor de 4 MB sin serlo. Por eso no se tocó producción.

**Decisión:** registrar cada archivo rechazado por tamaño (`registrarRechazoPorTamano`, `src/lib/rechazo-tamano.ts`) y decidir con esa cifra. Sale el origen, un intervalo y una categoría de tipo, de listas cerradas. No sale el nombre del archivo, ni el peso exacto, ni nada del caso.

- **El contador es el issue de Sentry.** El repo no tiene otra forma de contar eventos. Cada combinación es un mensaje fijo, Sentry agrupa por mensaje, y el número de eventos del issue es la cuenta.
- **Va en `warn` aunque sea un evento esperado.** El rechazo ocurre en el navegador: en `info` no saldría de la consola del usuario. Y va en el mensaje porque `logger.warn` no le pasa el contexto a Sentry.
- **`scrubSentryEvent` les quita la URL, las migas de pan, el usuario, los tags, los contextos y la ruta.** El SDK los agrega por su cuenta y pueden traer datos del expediente. Comprobado con el SDK real contra un receptor local: el evento de rechazo sale solo con mensaje, nivel y metadatos del SDK, y uno de control desde la misma página sí llevaba URL y migas con esos datos.
- **Solo se registra lo que ve el usuario:** el rechazo al elegir el archivo y el corte de la plataforma tras enviarlo (`errorDeTamanoTrasRechazo`), en los dos diálogos de pago, la pestaña de documentos y `subirDocumentosDelCaso`. La validación del servidor no registra, para no contar dos veces: a ella solo se llega saltándose la UI.

**Qué no cuenta:** quien ni lo intenta porque la pantalla ya dice "Máximo 4 MB", y quien comprime y vuelve a subir (cuenta el primer intento).

**`bodySizeLimit` frente a los topes:**

| Cifra                      | Bytes            | Fuente                                                                                                                                                                        | Estado                                                                                          |
| -------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Archivo máximo (4 MB)      | 4.194.304        | `MAX_ARCHIVO_BYTES`                                                                                                                                                           | Comprobado en `next dev`: pasa con 2.000 caracteres más en el formulario                        |
| Sobrecosto multipart       | 442 más el texto | Medido con `FormData` en Node                                                                                                                                                 | Medido en local                                                                                 |
| `bodySizeLimit` (`4.25mb`) | 4.456.448        | `next.config.ts`, leído con `bytes` como Next                                                                                                                                 | Comprobado en `next dev`: 4,25 MB exactos se rechazan, 3 KB menos pasan                         |
| Tope de Vercel             | 4.493.312        | Preview de `#180`, bisección con `curl` (detalle en `#182`). La [documentación](https://vercel.com/docs/functions/limitations) dice 4,5 MB y `413 FUNCTION_PAYLOAD_TOO_LARGE` | Medido una vez, sin sesión y con un id de acción falso. Con una cookie de 4 KB baja a 4.490.297 |

El tope medido es menor que los 4.500.000 de leer "4,5 MB" en decimal, así que esa lectura no es la más estricta. `bodySizeLimit` queda 33.849 bytes por debajo del tope con esa cookie, y el cuerpo de un `File` de 4 MB (4.194.627 bytes) unos 295 KB por debajo. **Sin verificar:** una subida completa con sesión en un despliegue, y que `NEXT_PUBLIC_SENTRY_DSN` esté definido en producción, sin lo cual el registro no llega a Sentry.

**Cómo decidir:** revisión pendiente en `docs/ROADMAP.md`, Quick Win 10.

## 2026-11-05 — Cambio de centro: solo por el login

**Diagnóstico:** `switchTenant` elegía la cuenta destino solo por el correo del token, y `updateUser` deja poner en la propia cuenta un correo que existe en otro centro, porque la unicidad es por centro. Con `P.EDITAR_USUARIOS` del centro A se podía entrar a la cuenta de un usuario del centro B sin su clave. Confirmado contra Postgres real en `tests/db/switch-tenant-correo-ajeno.db.test.ts`.

**Decisión:** eliminar la action. Ninguna pantalla la llamaba: "Cambiar Organización" usa `switchDatabase`, que cierra la sesión y lleva al login. Quien tiene cuenta en dos centros cambia entrando con la clave de la cuenta destino.

**Descartado:**

- Pedir la clave de destino dentro de `switchTenant`: exigía una pantalla nueva y mantener una segunda puerta de login para un flujo que ya existe.
- Un vínculo explícito entre cuentas: exigía migración y definir quién lo aprueba y cómo se prueba que ambas cuentas son de la misma persona.

**Non-goal:** cambiar de centro sin volver a poner la clave. Si algún día hace falta, se construye con alguna de esas dos opciones; nunca a partir del correo del token, porque el usuario puede editarlo.

## 2026-11-05 — Documentos del caso: un archivo por llamada y el mismo límite que los comprobantes

**Diagnóstico:** la UI y el esquema prometían 10 MB por archivo, pero `uploadCaseDocuments` recibía todos los archivos del caso en una sola server action y en base64. Reproducido contra `next dev`: un lote de 2 + 1 MB pasa, 2 + 2 MB rechaza la promesa con `Body exceeded 4.25mb limit`, y un solo archivo de 3,5 MB también, porque en base64 ocupa 4,89 MB. El caso ya estaba creado cuando la subida fallaba, y al editar el fallo era silencioso.

**Medición del tope real** (2026-11-05, `File` en una server action real, Chromium):

| Cuerpo o archivo                        | `next dev`                               | Preview de Vercel                     |
| --------------------------------------- | ---------------------------------------- | ------------------------------------- |
| `File` de 4 MB (cuerpo 4.194.627)       | pasa, 10 de 10 (también en `next start`) | llega a la función, 5 de 5            |
| Cuerpo de 4.456.448 (`bodySizeLimit`)   | es el borde; un byte más rechaza         | llega a la función                    |
| Cuerpo de 4.493.312                     | rechazado por `bodySizeLimit`            | último que pasa; uno más responde 413 |
| `File` de 4 MB + 261 KB de otros campos | pasa                                     | sin medir                             |
| `File` de 4 MB + 267 KB de otros campos | rechazado                                | sin medir                             |

Un `File` cuesta su tamaño más 323 bytes de multipart. El preview se midió con `curl` y un id de acción falso, sin sesión: prueba el corte de la plataforma, no una acción completa.

**Decisión:** una llamada por archivo y como `File` (`uploadCaseDocument`), con `MAX_ARCHIVO_MB = 4` en `src/lib/limite-archivos.ts`, compartido con los comprobantes. El límite de los 3 MB por lote era de base64 y del envío conjunto, no del archivo. Quedan 261 KB de margen sobre `bodySizeLimit`, de sobra para los pocos bytes que acompañan al archivo. Los archivos se suben de a uno, porque cada llamada busca o crea la carpeta de adjuntos, y un fallo no detiene a los siguientes.

**Rechazo de la plataforma:** el 413 de Vercel llega como `text/plain; charset=utf-8`, y el cliente de Next solo copia el texto si el tipo es exactamente `text/plain`: la promesa rechaza con "An unexpected response was received from the server.". El rechazo de `bodySizeLimit` llega enmascarado en producción. `errorDeTamanoTrasRechazo` (`limite-archivos.ts`) los traduce al mensaje del límite por los bytes enviados (`new Blob([file]).size`) y, si no, por el texto del rechazo.

## 2026-11-05 — Comprobantes de pago: 4 MB por server action, sin subida directa a Drive

**Diagnóstico:** la UI y el manual prometían 10 MB, pero el comprobante viajaba en base64 dentro de una server action sin `bodySizeLimit`. Next corta en 1 MB: reproducido contra `next dev`, 760 KB reales pasan y 780 KB rechazan la promesa en el cliente, que mostraba "Error al registrar pago".

**Decisión:** 4 MB (hoy `MAX_ARCHIVO_MB`, `src/lib/limite-archivos.ts`) y `bodySizeLimit: '4.25mb'` (`next.config.ts`). El techo es de la plataforma: Vercel corta el cuerpo de las funciones cerca de 4,49 MB (medido). El archivo pasa a viajar como `File` y no en base64, que con ese mismo techo solo dejaría 3 MB.

**Descartado por ahora — subida directa con sesión reanudable de Drive** (la única forma de mantener 10 MB):

- El servidor deja de ver los bytes: tamaño y tipo solo se pueden comprobar después de subidos, y un fallo entre la subida y el registro del pago deja archivos huérfanos que hay que limpiar.
- El flujo pasa de una llamada a tres (abrir sesión, subir, confirmar), y su parte crítica (CORS de la sesión de Drive) no se puede probar sin el Drive real.

Se reabre si 4 MB resulta poco en uso real, por ejemplo con fotos de celular. Que `bodySizeLimit`, la constante y el manual sigan de acuerdo lo vigila `tests/unit/payments/comprobante-limite-tamano.test.ts`.

## 2026-11-03 — Calendario: quién puede abrirlo (solución por ahora)

- Regla: abre el calendario quien tenga `Ver calendario` **o** `Editar casos` (`MODULES.calendar.alternateGatePermissions`). La usan las cuatro puertas: middleware, página, dashboard y `getHearings`. Lo que cada quien ve lo sigue acotando `getHearings`, por centro y por alcance de fila.
- Razón: quien programa audiencias tiene que poder verlas. Se resolvió en código porque los roles de producción son filas en la base y el seed no les llega; asignar el permiso habría exigido una migración de datos que corre sola en el deploy.
- **Limitación aceptada:** un administrador **no puede quitarle el calendario a un rol que edita casos**, aunque el editor de roles lo muestre desmarcado. Mientras el rol tenga `Editar casos`, desmarcar "Calendario" no tiene efecto.
- Estado: aceptada por ahora para cualquier rol con `Editar casos`. Separar el permiso queda como tarea aparte.

## Iteración 3 (2026-08-18) — Deploy: workflow roto → integración nativa de Vercel

**Diagnóstico:** `deploy.yml` (`vercel deploy --prebuilt`) fallaba siempre en ~2s (`ENOENT @opentelemetry/api`) y, al competir con la integración nativa Vercel↔GitHub, tapaba los previews nativos reales — no se podía validar el fix de OTel (`serverExternalPackages: ['@opentelemetry/api']`, ya en `next.config.ts`) contra un build real.

**Cambios:**

- Se eliminó `.github/workflows/deploy.yml` por completo. El deploy queda a cargo exclusivo de la integración nativa Vercel↔GitHub; `pr.yml`, `e2e.yml`, `release.yml` no se tocaron.
- Migraciones: siguen gateadas por `$VERCEL_ENV=production` en el `buildCommand` de `vercel.json` (ya no dependía de ese workflow — `deploy.yml` corría `prisma migrate deploy` sin ese guard, incluso en preview).
- Validado: preview nativo de `dev` (commit `70868c6`) → Ready verde, build real (~3min), sin el error de OTel. Promovido a `main` por fast-forward (`70868c6`) → producción Ready verde, migraciones corridas por el guard, app funcional.

**Nota operativa importante — autor de commit y plan Hobby de Vercel:**

- El plan Hobby de Vercel bloquea ("Blocked") deployments de la integración nativa cuando el autor del commit HEAD que dispara el push no está vinculado a la cuenta dueña del proyecto. La cuenta autorizada es `Insolventic <insolvenic@gmail.com>` (la misma que el workflow viejo usaba internamente vía `git commit --amend --reset-author` "for Vercel team access", y la de los commits originales del repo).
- El check aplica solo al commit HEAD del push que dispara el deploy (no a cada commit del rango) — por eso alcanza con que el commit de la punta tenga ese autor para destrabar el deploy, sin necesidad de reescribir el resto de la historia.
- Trabajo normal sigue con autor `MaxitoJM` (config global de git sin cambios). Cuando un push a `dev`/`main` necesite disparar un deploy real, el commit HEAD debe tener autor `Insolventic <insolvenic@gmail.com>` — vía `git commit --amend --author=... --no-verify` puntual (nunca cambiar `git config user.*` global) seguido de push (`--force-with-lease` si ya estaba pusheado).
- Pendiente a futuro: vincular la cuenta de Vercel de `MaxitoJM` al proyecto para no depender de este override manual en cada deploy.

## Iteración 2 (2026-07-11) — Document Generation P3/P4 + CI Stabilization

**P3: Lock atómico de generación (anti-duplicados)**

- Implementación: tabla `DocumentGenerationRequest` con clave única parcial (`activeKey = "{caseId}:{kind}"` mientras activa, `NULL` al terminar — los NULL no colisionan en Postgres, sin triggers)
- Carrera: N claims simultáneos → 1 gana; el resto recibe `{success:false, requestId}` con la solicitud activa (409 semántico en server actions)
- Recuperación de huérfanos: locks >10 min se liberan y re-reclaman automáticamente
- Razón: Vercel serverless (sin workers BullMQ persistentes); máquina de estados en BD preferida sobre cola externa

**P4: Generación en background vía `after()` de Next + notificaciones in-app**

- Flujo: `createCase` responde de inmediato; `after()` ejecuta el job post-response; estados PENDING→PROCESSING→COMPLETED/COMPLETED_WITH_ERRORS/FAILED en la fila de solicitud
- Retry: backoff exponencial 3× (`src/lib/retry.ts`) en subida a Drive y creación de carpetas (operaciones idempotentes)
- Notificaciones: in-app vía el modelo `Notification` existente (sin consumidores externos de webhook → YAGNI)
- Polling: server action `getGenerationRequestStatus(caseId)` para la UI
- Razón: no hay Redis/BullMQ en producción; serverless-friendly; notificación in-app más barata que infra de webhooks

**CI Stabilization (hallazgo bonus)**

- Node.js 20 → 24 en los 3 workflows (deprecación de runners de GitHub Actions)
- `actions/checkout@v4` → v5, `actions/setup-node@v4` → v5 (la anotación era por el runtime interno de las actions)
- Lazy-init de `JWT_SECRET` en `auth.ts` (se validaba en import y rompía los builds con `vercel pull` desde abril)
- Patrón: igual que `email.ts` (Fase 1) — el fail-fast se mueve al runtime, donde el secret realmente se necesita
- Resultado: primer deploy exitoso del workflow desde abril; `prisma migrate deploy` ahora corre automáticamente en cada push a main

**Non-Goals (fuera de scope)**

- Webhook con verificación de firma/retry de entrega (sin consumidores externos; YAGNI documentado)
- Integración de polling en la UI (`documents-section` puede llamar `getGenerationRequestStatus()` — pendiente del próximo sync de frontend)
- Split estructural del placeholder-mapper (2.877 líneas → N archivos; tarea aparte de ~4h en Fase 2)

## Iteración 1 (2026-07-10) — P2 XSS en placeholders

- Escapado OWASP en el **punto de fusión** de `mapCaseToPlaceholders` (safe-by-default) + allowlist de 16 placeholders HTML del sistema; interpolaciones de usuario escapadas dentro de los builders y en `buildConciliationContext`.
- Razón: ~300 claves escalares en ~20 sub-mappers — escapar valor-por-valor garantizaba omisiones futuras.
