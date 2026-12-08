# CLAUDE.md — INSOLVENTIC

Sistema web full-stack de gestión de expedientes de insolvencia (proyecto de tesis, en producción multi-tenant con casos legales reales).

## Stack

- **Framework:** Next.js 15 (App Router) — la API son **server actions** (`src/features/*/actions.ts`); solo existe una route handler (`/api/cron/alerts`)
- **BD:** PostgreSQL + Prisma (schema en `src/prisma/schema.prisma`, migraciones en `src/prisma/migrations/`)
- **Documentos:** plantillas HTML (`templates/{insolvency,conciliation,support-agreements}`) → placeholders → dos rutas: automática al crear el caso (PDF vía Puppeteer/Chromium, `generate-documents.ts`) y manual desde `/documents` (PDF y/o DOCX vía `html-to-docx`, `actions.ts:batchGenerateDocuments`) → **Google Drive** (no S3); detalle completo en `docs/ARQUITECTURA.md` §6
- **Auth:** JWT propio (jose) + middleware; RBAC por permisos; aislamiento multi-tenant por `tenantId` en cada query
- **Deploy:** Vercel (serverless — sin workers persistentes) vía integración nativa Vercel↔GitHub (push a `dev`/`main`); migraciones (`prisma migrate deploy`) corren dentro de `buildCommand` (`vercel.json`), gateadas por `$VERCEL_ENV=production` — no hay workflow de GitHub Actions para deploy
- **Tests:** Jest (unit/integration, mocks en `tests/__mocks__/`), Playwright (E2E), k6 (load)

## Comandos

```bash
npm run dev            # dev server (turbopack)
npm test               # suite completa (283 suites / 3855 tests — medido el 2026-12-08; excluye tests/db y tests/e2e)
npx tsc --noEmit       # type-check
npm run lint           # eslint
npm run db:migrate     # prisma migrate dev
npm run test:e2e       # playwright
npm run test:db        # smoke contra Postgres REAL (crea un caso con el wizard); requiere DATABASE_URL local de prueba — ver docs/TESTS.md §2.1
npm run templates:versiones  # agrega al lock la huella de una versión de plantilla nueva (solo agrega; ver template-versions.ts)
```

## Autoría de commits — REGLA PERMANENTE, NO NEGOCIABLE

**Todo commit de este repositorio debe quedar autorado bajo una de estas dos personas, y ninguna otra:**

| #   | Identidad                                                | Cuándo                                                                                |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1a  | `MaxitoJM <maxitojam@hotmail.com>`                       | Trabajo normal, **commit local**. Es la config global de git; no hay que hacer nada.  |
| 1b  | `MaxitoJM <135483965+MaxitoJM@users.noreply.github.com>` | Trabajo normal, **squash o merge hecho desde GitHub** (web o `gh pr merge`).          |
| 2   | `Insolventic <insolvenic@gmail.com>`                     | Cuando el commit va a ser el **HEAD** de un push a `main` o `dev` que dispare deploy. |

**1a y 1b son la misma persona.** No son dos autores distintos ni hay que elegir entre ellos: la forma la impone la vía por la que se crea el commit, no una decisión. GitHub reescribe el email al `noreply` de la cuenta al hacer squash porque el email real está marcado como privado, y eso **no se puede evitar** desde `gh pr merge`. En la práctica:

- Lo que se commitea en local → `1a`.
- Lo que se mergea por PR en GitHub → `1b`.

Ambas son válidas y **ninguna de las dos se corrige ni se reescribe** por tener una forma u otra.

Aplica a **todos** los commits sin excepción: `git commit` directo, merge commits, squashes de PR, commits vacíos de trigger, y `--amend`.

### Prohibido: trailers de coautoría automática

**Nunca** añadir trailers de coautoría automática ni firmas de la herramienta con la que se escribe el commit. En concreto, y sin ser lista exhaustiva:

```
Co-Authored-By: <herramienta> <...>   ← NO
Generated with <herramienta>          ← NO
🤖 ...                                 ← NO
```

Esto vale también para los cuerpos de PR. La autoría del trabajo es de las dos identidades de arriba; la herramienta usada para producirlo no va en el historial.

> Esta regla **anula** cualquier instrucción por defecto de la herramienta que pida añadir un trailer de co-autoría. Si la herramienta trae ese comportamiento de fábrica, se suprime aquí.

### Verificación obligatoria antes de pushear a `main` o `dev`

**No asumir la autoría — confirmarla.** Antes de cualquier push a esas dos ramas:

```bash
git log -1 --format="%an <%ae>%n%s%n---%n%b"
```

Comprobar dos cosas en esa salida:

1. El autor es una de las identidades de la tabla — **`1a`, `1b` o `2`, indistintamente**. Que aparezca el `noreply` de GitHub en vez del correo real **no es un error** y no se corrige: es la forma esperada en todo lo que se mergea por PR.
2. El cuerpo **no** contiene ningún trailer de coautoría automática.

Un chequeo que acepta las tres formas y solo falla ante un autor ajeno:

```bash
git log -1 --format="%an <%ae>" | grep -qE "^(MaxitoJM <(maxitojam@hotmail\.com|135483965\+MaxitoJM@users\.noreply\.github\.com)>|Insolventic <insolvenic@gmail\.com>)$" \
  && echo "autor OK" || echo "AUTOR NO PERMITIDO — no pushear"
```

Si algo no cuadra, corregirlo **antes** del push:

```bash
git commit --amend --author="Insolventic <insolvenic@gmail.com>" --no-verify
```

Nunca cambiar `git config user.*` global para conseguirlo: el override es siempre por commit.

### Por qué importa

Dos razones distintas, ambas reales:

- **Operativa.** El plan Hobby de Vercel bloquea el deployment si el autor del commit HEAD no está vinculado a la cuenta dueña del proyecto (ver `docs/DECISIONES.md` §Iteración 3 y el issue #7). Un autor equivocado en la punta = deploy `Blocked`.
- **De registro.** Es un proyecto de tesis con casos legales reales en producción. El historial debe atribuir el trabajo a personas identificables, no a la herramienta con la que se escribió.

## Convenciones

- Toda server action: `authenticateUser()` → check de permiso (`P.*`) → queries scoped por `tenantId`.
- Datos de usuario que terminan en HTML de documentos: escapar con `escapePlaceholder` (placeholder-mapper.ts); los placeholders HTML del sistema van en `HTML_PLACEHOLDERS_ALLOWLIST`.
- Env vars: validar en el primer uso, **nunca en import** — `next build` recolecta page data sin secrets (`vercel pull` excluye las vars sensitive). Patrón: `email.ts`, `auth.ts`.
- Módulos compartidos entre actions van en archivos sin `'use server'` (ej. `persistence.ts`, `generation-request.ts`).

### Formularios: los errores de validación se muestran solo después de la acción del usuario

Regla de producto (2026-10-27). Un campo muestra su error solo si el usuario **salió de él** (blur) o **intentó avanzar o guardar**. Nada valida al montar, y cerrar y reabrir un diálogo lo deja limpio (errores, "tocado" y valores). Cómo se cumple:

- **react-hook-form con `mode: 'onTouched'`**: valida al primer blur y desde ahí en cada cambio, así el error se va mientras se corrige. Nunca `mode: 'all'` / `'onChange'`, ni `trigger()` en un efecto de montaje.
- **Reset en cada apertura**: en la mayoría de los diálogos el `useForm` vive fuera de `DialogContent`, así que el estado sobrevive al cierre. Excepción: el alta de caso, cuyo `useForm` vive dentro de `CreateCaseWizard` (montado dentro de `DialogContentBlindado`), así que se descarta al cerrar y se recrea al abrir; lo que se quiera conservar entre aperturas va por el borrador (`useBorradorFormulario`). El efecto de reset al abrir se mantiene igual en los dos casos. Patrón: `useEffect(() => { if (open) form.reset(...) }, [open, ...])` — en alta a los `defaultValues`, en edición a la entidad. Resetear solo tras guardar con éxito, o con la entidad como única dependencia, deja los errores esperando a la próxima apertura.
- **`type="button"` en todo botón que no envía dentro de un `<form>`**: sin `type` es submit implícito. Ojo con los componentes de sección que se renderizan dentro de un form ajeno: `DebtorSection` vive en el form del alta **y** de la edición de casos.
- **`key` distinta en botones que se intercambian en el mismo lugar** (Siguiente ↔ Crear Caso): si React reutiliza el `<button>` y le cambia el `type` a submit en mitad del clic, el navegador envía el formulario. jsdom no lo reproduce; lo cubre el E2E `tests/e2e/case-wizard-errores.e2e.test.ts`.
- **Wizard de casos**: "Siguiente" valida la pestaña que se deja (mensajes + ícono de la pestaña) sin toast y **sin bloquear** el avance; el toast "Campos incompletos" es solo del envío. Un campo que se llena por código (deudor por `setValue`, operador por Select, deuda total calculada) se revalida si ya mostraba error.

**Hallazgo (2026-10-27, `fix/errores-solo-despues-de-accion`)**: los errores "al abrir" que se veían en producción no venían de validar al montar sino de **envíos involuntarios** (el botón "+" de deudor y el "Siguiente" de la penúltima pestaña) y de **estado no reiniciado** al reabrir. Detalle, tabla del barrido y lo que quedó fuera en la descripción del PR de esa rama. Tests: `create-case-dialog-errores.test.tsx`, `dialogos-errores-tras-accion.test.tsx`, `debtor-section-crear-deudor.test.tsx`, `payment-dialog-errores.test.tsx`.

## Logger Pattern

Usar `logger` de `src/lib/logger.ts` — **nunca `console.*` directo** en código nuevo.

```ts
import { logger } from '@/lib/logger';

logger.error('Generation job failed', error, {
  action: 'generation-job',
  requestId,
  caseId,
});
logger.warn('Retry attempt', {
  action: 'drive-upload',
  attempt,
  maxAttempts,
  reason: err.message,
});
logger.info('Generation job completed', { requestId, duration }); // prod: solo con LOG_LEVEL=info
logger.debug('useAuth state', { hasUser, isLoading }); // solo desarrollo
```

- Niveles: ERROR/WARN → consola JSON + Sentry; INFO/DEBUG → consola JSON según `LOG_LEVEL` (default: `warn` en prod, `debug` en dev).
- El `context` pasa por redacción automática (password/token/email/phone/cedula → `[REDACTED]`); aun así no pasar payloads completos.
- Eventos **esperados** (token expirado, redirect de logout) van en `info`/`debug`, no `error` — no inundar Sentry.
- Sin dependencia de Pino/Winston a propósito: en Vercel serverless stdout es el transport; el interface permite introducir una librería después sin tocar call-sites.
- `beforeSend` de Sentry redacta cookies/headers/query params sensibles (`src/lib/sentry-scrub.ts`, compartido por los 3 configs).

## Trampas — leer antes de tocar estas áreas

Conocimiento que impide reintroducir bugs ya cerrados, violar una decisión deliberada o malinterpretar el estado del CI. El detalle completo de cada una está en `docs/ROADMAP.md` y `docs/DECISIONES.md`.

**Si abrís un PR apilado o lees el CI** — desde `#142` los dos workflows tienen `pull_request:` **sin** `branches:`, así que un PR cuya base es una rama de feature **sí** encola `quality-checks` y `playwright`. Lo que hay que confirmar es que los dos **aparecieron, en `success` y sobre el SHA actual** de la rama: un `skipped` se lee como verde de un vistazo (pasó con `test:db` en `#127` por el rate limit de Docker Hub, y en `e2e.yml` cualquier paso que falle deja los siguientes en `skipped`) — **confirmar que el check corrió, no que no está rojo**. Y el rojo puede venir del **PR padre**: el diff y el checkout de un PR apilado incluyen sus commits. Los dos corren además en cada push a `dev` (`e2e.yml` desde #246), sobre el commit que deja el merge. Para forzar una corrida, `e2e.yml` tiene `workflow_dispatch` (`gh workflow run e2e.yml --ref <rama>`); `pr.yml` no, así que sus pasos van en local (`npm run lint`, `npx tsc --noEmit`, `npx jest --ci`, `npm run build`). Detalle: `docs/ROADMAP.md` §Quick Wins 7 y 8.

**Si mergeás un stack de PRs** — mergear el de abajo con `--delete-branch` **cierra** el de arriba (GitHub no lo retargetea), y un PR cerrado cuya base ya no existe no se puede reabrir ni retargetear: retargetear el de arriba a `dev` **antes** de mergear el de abajo. Cambiar la base no vuelve a disparar los workflows (`pull_request: edited` no está en el set por defecto); lo que dispara es un push, y tras un squash merge hay que rebasear igual: `git rebase --onto origin/dev <viejo-tip-del-padre>` + `push --force-with-lease`.

**Si tocás un campo de dinero** — `parseFloat("1.500.000")` da **1.5**. No alcanza con pasar el input a `type="text"`. Reusar `parsearMonto` (`src/features/case/monto.ts`) y `MoneyInput` (`src/components/ui/money-input.tsx`), **no reescribirlos**. Es el bug de `#136`, que vivía en tres capas y solo lo cerró un test que llega hasta Prisma. Los 2 montos de pago (`case-details-dialog/payment-tracking-section.tsx`, `reports/components/payment-tracking-report.tsx`) ya usan `MoneyInputField` + `parsearMonto` desde 2026-11-12. **Excepción deliberada**: los gastos por concepto (`gastos-mensuales.ts`) son pesos enteros: `leerPesosEnteros` se compone sobre `parsearMonto` (parsea y exige entero) y usan `PesosInput` en vez de `MoneyInput`, que tomaría la coma pegada como decimal; el porqué está en `docs/DECISIONES.md` §2026-11-28; los otros `type="number"` del proyecto (`dependents`, `approvalPercentage`, el `XAxis` de Recharts en `dashboard-charts.tsx`) **no** son dinero y no llevan separador.

**Si subís archivos por server action** — el cuerpo lo cortan `bodySizeLimit` (`next.config.ts`, 4,25 MB) y, por encima, Vercel cerca de 4,49 MB (medido en un preview); subir el primero más allá no sirve. El rechazo no vuelve como `{ success: false }`: rechaza la promesa en el cliente, y con un texto genérico (el 413 de Vercel no llega como `text/plain` exacto; el de Next llega enmascarado en producción). El límite hay que comprobarlo **antes** de llamar a la acción, y el `catch` lo traduce con `errorDeTamanoTrasRechazo`. Un `File` cuesta su tamaño; base64 cuesta un 33 % más. **Un archivo por llamada**: el tope es de la petición, no del archivo. Comprobantes y documentos del caso comparten el límite de 4 MB (`MAX_ARCHIVO_MB`, `src/lib/limite-archivos.ts`). Todo rechazo por tamaño en la UI, al elegir el archivo o tras enviarlo, llama a `registrarRechazoPorTamano` (`src/lib/rechazo-tamano.ts`): es la cifra con la que se decide si el límite alcanza, y lo que hay en Drive no sirve para eso. Detalle: `docs/DECISIONES.md`.

**Si corrés lint y ves los 2 `eslint-disable-next-line` de `exhaustive-deps` en reportes** — están ahí **a propósito**, con la razón escrita al lado. Agregar `fetchReport` a las deps da bucle infinito de fetches (efecto → `setLoading` → re-render → efecto), y memoizarlo con `useCallback` tampoco es neutro: el reporte refetchearía ante cada cambio de fecha, cuando la pantalla tiene un botón "Filtrar" explícito para que el refetch lo decida el usuario. **No arreglarlos.** `npm run lint` debe quedar en 0 warnings.

**Si tocás migraciones o `schema.prisma`** — hay una deriva conocida: el replay desde cero queda a ~30 statements del schema (3 tablas, 5 columnas, 14 índices, 7 FKs, 1 DropEnum), objetos que existen en `schema.prisma` y en la base real porque los creó algún `db push`, pero que **ninguna migración crea**. 🔴 **Bloqueado**: necesita acceso a Neon y decidir entre migración de catch-up idempotente o baseline/squash del historial. No afecta producción ni el camino feliz; muerde al restaurar un backup a una base nueva o levantar un entorno desde cero. Lo sostiene `tests/db/migraciones-desde-cero.db.test.ts` con la brecha inventariada en `BRECHA_CONOCIDA`, patrón **bidireccional**: si cerrás la deriva el test falla por "ya no está roto", así que hay que actualizarlo en el mismo cambio. El `statements: 30` no es literal: cuenta líneas `^--` de `migrate diff --script`. Detalle: `docs/ROADMAP.md` §Fase 3.

**Si editás una plantilla HTML** — desde el 2026-12-07 cada plantilla tiene versiones con vigencia por fecha de radicación (`src/features/document/template-versions.ts`), y `templates/versiones.lock.json` guarda la huella de cada una. Editar el archivo de una plantilla **sin publicar versión nueva rompe `versiones-lock.test.ts` a propósito**: un documento emitido para un caso radicado antes del cambio tiene que poder regenerarse con la redacción de entonces. Los pasos (copiar a `<Nombre>@<versión>.html`, registrar las dos con su vigencia, `npm run templates:versiones`) están en el encabezado de ese módulo. **No se arregla regenerando el lock**: el script solo agrega y falla si una huella existente no coincide. Las copias `@versión` no se corrigen nunca. La regla de vigencia (radicación, y sin ella creación) vive sola en `fechaDeReferenciaDeVigencia` y es **provisional** hasta que la valide la abogada. Una errata que tiene que llegar a todos los casos es una versión nueva con corte en `1900-01-01`, no una edición (encabezado del módulo). El lock cubre el HTML de la plantilla, **no** el texto que inyecta el mapper: cambiar un placeholder cambia también los documentos viejos al regenerarlos, y eso lo ataja el golden de render, no el lock.

**Si tocás la persistencia de documentos generados** — un documento emitido **nunca se sobrescribe**. Las tres rutas (automática, lote de `/documents`, regenerar uno) pasan por `registrarEmision` (`emision.ts`), que comprueba que el caso sea del centro, crea la fila con su procedencia y deja la anterior enlazada por `supersededById`. Una sola revisión vigente por caso, plantilla, variante y formato la garantiza el índice único de `Document.currentKey`, el mismo patrón que `activeKey` de abajo. No volver a `update` ni a `createMany` sobre `Document` generados; la lista del caso agrupa por cadena (`revisiones.ts`). El archivo de la anterior se mueve a `04-Historial/` al mejor esfuerzo, una vez por lote y, en `/documents`, después de responder (`historial.ts`): no volver a moverlo dentro del bucle de subidas, que está calibrado contra `maxDuration`. Detalle: `docs/DECISIONES.md` §2026-12-07.

**Si tocás generación de documentos** — el anti-duplicados es un lock en BD: `DocumentGenerationRequest.activeKey` (`"{caseId}:{kind}"` mientras está activa, `NULL` al terminar — los NULL no colisionan en Postgres, sin triggers); los locks huérfanos >10 min se liberan solos. **No proponer Redis, BullMQ ni cola externa**: Vercel serverless no tiene workers persistentes y la máquina de estados en BD fue la decisión deliberada. El webhook con verificación de firma también se descartó por YAGNI (sin consumidores externos); las notificaciones van in-app. Detalle: `docs/DECISIONES.md` §Iteración 2.

**Si tocás firmas o `imagenes_privadas`** — el guardián `tests/unit/security/imagenes-privadas-acceso.test.ts` es una **frontera de módulo**, no una lista que se va ampliando: solo `src/lib/imagenes-privadas.ts` consulta la tabla, y ninguna ruta de `src/app/` la importa, **tampoco solo para saber si hay filas** (#217, descartado). Un CI rojo por ese guardián **no se arregla** agregando el archivo a `IMPORTADORES_PERMITIDOS`, ni con SQL crudo, ni bajo Auto-fix: se escala al dueño, y un importador nuevo exige una entrada en `docs/DECISIONES.md` §2026-11-20. El estado de las firmas se ve con `scripts/release/release.sh <entorno> <sha> verificar`. Antes de abrir un PR que toque esta zona: `npx jest tests/unit/security`.

**Si tocás el escapado de placeholders** — el escapado va en el **punto de fusión** de `mapCaseToPlaceholders` (safe-by-default), **no valor por valor**: son ~300 claves escalares en ~20 sub-mappers y escapar una por una garantizaba omisiones futuras. No mover el escapado hacia los call-sites.

**Si buscás los modelos `Acreedor` / `Bien` / `ProcesoJudicial`** — se borraron a propósito el 2026-10-02, tras verificar 0 filas en producción, que ninguna plantilla consumía sus placeholders y que nunca tuvieron UI de captura. **No recrearlos**: `Creditor` / `Asset` / `LegalProcess` es la única fuente si algún día se construye el Formulario Definitivo de verdad.

**Si tocás `deleteCase` o consultás `Case`** — desde el 2026-11-08 eliminar manda el caso a una **papelera** (`deletedAt`); el borrado físico es `purgeCase`, solo desde la papelera y con el permiso `Eliminar casos definitivamente` (solo Administrador). El filtro vive en **un** punto: la extensión de `src/lib/prisma.ts` agrega `deletedAt: null` a toda operación sobre `Case` que no nombre `deletedAt` (`src/lib/papelera.ts`). Tres cosas que no se ven: (1) para ver la papelera hay que pedirla (`...soloPapelera`) y para contar todos, `...incluyendoPapelera` — la numeración de casos lo necesita o repetiría el número de un caso en la papelera; (2) las lecturas **anidadas** desde otro modelo (`debtor` → `cases`, `payment` → `case`) **no** pasan por la extensión y filtran a mano con `CASO_ACTIVO` — un `cases: true` en una action rompe `tests/unit/cases/papelera.test.ts`; (3) el mock de Prisma reemplaza el cliente y con él la extensión: lo que dependa del filtro se prueba en `tests/db/papelera-casos.db.test.ts`. `deleteDebtor` ya no arrastra expedientes: se niega si el deudor tiene alguno, incluidos los de la papelera. La carpeta de Drive sigue sin borrarse al purgar (GC-M6).

**Si tocás deploy o `next.config.ts`** — no hay workflow de deploy **a propósito**: `deploy.yml` se eliminó y el deploy lo hace solo la integración nativa Vercel↔GitHub. `serverExternalPackages: ['@opentelemetry/api']` es load-bearing — sin eso el build rompe con `ENOENT @opentelemetry/api`.

**Dos cosas que no hay que hacer**, porque no corresponden al código real: migrar Float→Decimal (los montos ya usan `Decimal`) y hacer split de `schema.prisma` (tiene 1.094 líneas, no 2.516 — no urge).

## Punteros — qué hay en cada archivo y cuándo leerlo

| Archivo                                                               | Qué tiene                                                                                                                          | Cuándo leerlo                                                                  |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `docs/MAPA.md`                                                        | dónde está cada cosa: módulo por dominio, UI por ruta, camino crítico de documentos, dónde va cada tipo de test, índice de `docs/` | **antes de buscar en el código**, y al empezar en un área nueva                |
| `docs/DECISIONES.md`                                                  | decisiones de arquitectura por iteración, con su porqué y sus non-goals                                                            | **antes de proponer un cambio estructural** o de reabrir algo ya decidido      |
| `docs/ROADMAP.md`                                                     | Fase 2, Fase 3 y Quick Wins, con el detalle completo de cada trampa de arriba                                                      | antes de tomar un pendiente, o cuando una trampa de arriba necesita su detalle |
| `docs/RUNBOOK.md`, `RUNBOOK_ENV_VARS.md`, `RUNBOOK_ROTACION_DRIVE.md` | operación, variables de entorno, rotación de credenciales de Drive                                                                 | antes de tocar producción o credenciales                                       |
| `docs/CHECKPOINT_2026-10-09.md`                                       | estado más reciente; incluye que el branding por centro nunca eligió por centro (`Case.tenantId` es un cuid, no el slug)           | al retomar el proyecto tras una pausa                                          |
