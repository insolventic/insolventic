# Runbook operativo — INSOLVENTIC

Guía de respuesta a incidentes, rollback y operaciones de emergencia.
Escrita para que alguien que no tocó el código en semanas pueda actuar a las
2 de la mañana sin leer el repositorio entero.

> **Campos marcados `⟨COMPLETAR⟩`**: datos que dependen de las cuentas y no
> están en el código — hoy son los planes de los servicios de §0.2. Quedan
> todos juntos en la checklist de §0.3, que es lo único que falta para cerrar
> el handover. Los datos personales (nombres, teléfonos) **no** van en este
> archivo: ver §0.1.

---

## 0. Datos de contacto y accesos

| Qué                                                | Dónde / quién                                                                                    |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| App en producción                                  | https://insolventic.vercel.app                                                                   |
| Repositorio                                        | https://github.com/insolventic/insolventic — **público**                                         |
| Dashboard de Vercel                                | https://vercel.com/insolventics-projects                                                         |
| Proveedor de PostgreSQL                            | **Neon** — https://console.neon.tech · conexión y rotación: `docs/RUNBOOK_ENV_VARS.md`           |
| Sentry                                             | `https://sentry.io/organizations/<slug>/issues/` — el slug es el valor de `SENTRY_ORG` en Vercel |
| Upstash (rate limiting)                            | https://console.upstash.com                                                                      |
| Cuenta de Google (Drive + SMTP)                    | `insolvenic@gmail.com`                                                                           |
| Responsable técnico y contactos de los dos centros | **No van en este archivo** — §0.1 dice dónde                                                     |

### 0.1 Los contactos no van en el repositorio

Este repositorio es **público** (comprobado el 2026-10-29: `gh repo view` →
`"visibility": "PUBLIC"`). Hasta hoy esta sección pedía "nombre + teléfono"
del responsable técnico y de una persona en cada centro, en celdas
`⟨COMPLETAR⟩`. Rellenarlas habría publicado datos personales de terceros en
internet — en un sistema que, además, tiene su propio procedimiento de
derechos ARCO (`docs/PROCEDIMIENTO_ARCO.md`). Así que no se rellenan acá.

Dónde van:

1. **En la máquina de quien opera.** Copiar `docs/CONTACTOS.example.md` a
   `docs/CONTACTOS.local.md` y rellenarlo. `.gitignore` ignora
   `docs/*.local.md`, así que no hay forma de commitearlo por descuido.
2. **O en el gestor de contraseñas del centro**, junto con las credenciales,
   que es lo que conviene para el handover: una sola cosa que entregar.

A las 2 de la mañana hace falta el teléfono, no esta explicación: tener ese
archivo creado **antes** del go-live es el primer ítem de la checklist de
§0.3.

### 0.2 Inventario de servicios — qué hay que transferir

Ocho servicios sostienen el sistema. La columna "si se pierde el acceso" dice
qué **deja de funcionar**, no qué se degrada.

| Servicio                                  | Para qué                                                                                 | Plan                                                  | Si se pierde el acceso                                                                           | Qué se transfiere                                                                                        |
| ----------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| **GitHub** (`insolventic/insolventic`)    | Código, CI, releases. El deploy lo dispara el push a `dev`/`main`                        | ⟨COMPLETAR⟩ (lo habitual: Free, repo público)         | No hay CI **ni deploy**: la integración de Vercel escucha a este repo                            | Propiedad de la cuenta/org, el secret `VERCEL_TOKEN` de Actions, y revisar Settings → Collaborators      |
| **Vercel** (`insolventics-projects`)      | Hosting, deploy, variables de entorno y el cron                                          | **Hobby** (de ahí el techo de 60 s y 1 cron al día)   | La app deja de servir                                                                            | Propiedad del proyecto, las env vars de Production **y** Preview, y el dominio si se registra uno propio |
| **Neon** (PostgreSQL)                     | La base entera: todos los expedientes                                                    | ⟨COMPLETAR⟩ — define la retención de backups          | No hay sistema, y tampoco backups                                                                | Propiedad del proyecto, la contraseña de `neondb_owner`, y qué retención da el plan                      |
| **Google Cloud** (proyecto con Drive API) | El cliente OAuth con el que la app sube documentos                                       | Free tier de la Drive API                             | No se suben ni se crean carpetas nuevas en Drive                                                 | El proyecto de GCP, `CLIENT_ID` / `CLIENT_SECRET`, y rehacer el refresh token (`RUNBOOK_ROTACION_DRIVE`) |
| **Cuenta Google** `insolvenic@gmail.com`  | Es la **dueña de las carpetas de Drive** donde viven los documentos, y la que envía mail | Free                                                  | Se pierde el acceso a los documentos **ya subidos**, y dejan de salir los emails                 | La cuenta, o mover las carpetas a una cuenta del centro, más una app password nueva para SMTP            |
| **Upstash Redis**                         | Rate limiting distribuido                                                                | ⟨COMPLETAR⟩ (el free tier alcanza para el uso actual) | El rate limiting cae a un contador en memoria, que en serverless **no protege** (§3.7)           | La base de Upstash y los dos valores `UPSTASH_REDIS_REST_*`                                              |
| **Sentry**                                | Errores de producción                                                                    | ⟨COMPLETAR⟩                                           | Nada deja de funcionar: se opera a ciegas                                                        | La organización/proyecto y el DSN                                                                        |
| **Vercel Cron** (parte de la cuenta)      | Dispara `/api/cron/alerts` una vez al día (08:00, `vercel.json`)                         | Incluido en Hobby: 2 crons, 1 invocación diaria       | No salen las alertas de audiencias ni de pagos vencidos, y **nadie se entera** salvo que se mire | Nada aparte de Vercel; verificar que el cron quedó configurado tras el traspaso (§3.6)                   |

Las celdas `⟨COMPLETAR⟩` de esta tabla son planes de servicios: solo las sabe
quien es dueño de las cuentas, y la de Neon es la que importa, porque de ella
depende cuánto se puede recuperar (§3.1).

### 0.3 Checklist de handover — lo que solo puede hacer el dueño

- [ ] Crear `docs/CONTACTOS.local.md` a partir del ejemplo (responsable
      técnico + una persona por centro).
- [ ] Completar los cuatro planes `⟨COMPLETAR⟩` de §0.2 y el slug de Sentry
      de §0.
- [ ] Anotar, por servicio, **quién queda como dueño** después de la entrega.
- [ ] **Hacer una prueba de restauración del backup de producción.** El
      procedimiento ya se probó sobre preview (2026-12-03, §3.1). Falta
      hacerlo con un respaldo de producción, o de una rama creada desde
      producción, que es lo que hace el ensayo del §8.3. Necesita el acceso a
      Neon. Con expedientes legales reales en producción, un backup no
      probado no es un backup.
- [ ] Responder los cuatro `⟨COMPLETAR⟩` de `docs/PROCEDIMIENTO_ARCO.md` (a
      quién le llega el canal, cómo se verifica la identidad de quien pide,
      en cuántos días hábiles responde el centro, y dónde se registra).
- [ ] Decidir si el repositorio sigue siendo público. Hoy lo es, y eso
      condiciona qué se puede escribir en estos documentos.

---

## 1. Triage: ¿qué está pasando?

Ante cualquier reporte de "no funciona", en este orden y sin saltear pasos:

1. **Health check** — dice en un request si la app y la BD están vivas:

   ```bash
   curl -s https://insolventic.vercel.app/api/health | jq
   ```

   - `200 {"status":"ok"}` → la app y la BD están bien; el problema es de
     una funcionalidad puntual (Drive, email, generación), no de la
     plataforma. Saltar a la sección correspondiente.
   - `503 {"status":"degraded"}` → la BD no responde. Ir a **§3.1**.
   - Sin respuesta / timeout → la app no está sirviendo. Ir a **§3.2**.

   **¿Qué commit está desplegado?** El detalle no es público: hay que
   mandar el header con el valor de `HEALTH_DETAILS_TOKEN`.

   ```bash
   curl -s -H "x-health-token: $HEALTH_DETAILS_TOKEN" \
     https://insolventic.vercel.app/api/health | jq .deployment
   # → { "version": "0.3.0", "commit": "abc123…", "branch": "main", "deploymentEnv": "production" }
   ```

   Sirve para confirmar si el rollback tomó efecto, o si producción está
   corriendo el commit que se cree. Si `commit` dice `unknown`, el proyecto
   en Vercel no tiene habilitado "Automatically expose System Environment
   Variables".

2. **Sentry** — errores de las últimas horas, agrupados. Un pico que arranca
   en un timestamp concreto casi siempre correlaciona con un deploy.

3. **Vercel → Deployments** — ¿hubo un deploy reciente? Si el incidente
   empezó justo después, el rollback (**§2**) es la primera medida, antes
   de diagnosticar la causa raíz.

4. **Vercel → Logs (Runtime)** — filtrar por `"level":"ERROR"`. Los logs
   son JSON estructurado y traen `requestId`: si un usuario reporta un
   error, pedirle el momento exacto y correlacionar.

---

## 2. Rollback de un deploy

**Cuándo:** el incidente empezó después de un deploy y no hay una causa
obvia y corregible en minutos. Rollback primero, diagnóstico después.

### 2.1 Rollback de la aplicación (rápido, ~1 min)

1. Vercel → proyecto → **Deployments**.
2. Buscar el último deploy **Ready** anterior al problemático (verificar la
   fecha/commit).
3. Menú `···` → **Instant Rollback**. Reasigna el dominio a ese deploy sin
   reconstruirlo, y por eso no vuelve a correr migraciones.
4. Verificar con el smoke test:
   ```bash
   npm run test:smoke -- https://insolventic.vercel.app
   ```

**Límites del plan Hobby** (documentación de Vercel,
<https://vercel.com/docs/instant-rollback>, revisada el 2026-11-29):

- **Solo se puede volver al deploy de producción inmediatamente anterior.** Si
  después del deploy problemático salió otro, el rollback ya no llega al que
  funcionaba. En ese caso, corregir hacia adelante.
- **Después de un rollback, los pushes nuevos a `main` no se publican**: Vercel
  apaga la asignación automática del dominio de producción. Para deshacerlo,
  Deployments → **Manage** en la tarjeta de producción → elegir el deploy →
  **Confirm**, o `vercel promote <deploy>`.
- Un deploy que ya estuvo en producción no se puede volver a promover: se
  vuelve a él con rollback.

### 2.2 ⚠️ El rollback NO revierte migraciones de base de datos

Las migraciones corren dentro del `buildCommand` de `vercel.json`, gateadas
por `$VERCEL_ENV=production`:

```
npx prisma generate && ( [ "$VERCEL_ENV" != "production" ] || npx prisma migrate deploy ) && next build
```

Consecuencias que hay que tener presentes:

- Si el build falla **después** de `migrate deploy`, la base queda adelantada
  respecto del código en producción.
- Al promover un deploy anterior, el esquema **sigue migrado**. El código
  viejo corre contra el esquema nuevo.

Por eso la regla operativa es: **las migraciones deben ser siempre
aditivas** (agregar tablas/columnas nullable; nunca renombrar ni borrar en
el mismo release que las deja de usar). Con migraciones aditivas, el código
viejo sigue funcionando contra el esquema nuevo y el rollback de app es
suficiente.

Si una migración destructiva ya se aplicó y hay que volver atrás:

1. **Parar** — no improvisar SQL contra producción.
2. Restaurar desde backup / PITR (**§3.1**), asumiendo pérdida de los datos
   escritos desde el punto de restauración.
3. Recién entonces promover el deploy anterior.

Un cambio destructivo se hace en dos releases (expand → contract): primero
se agrega lo nuevo y el código escribe en ambos; cuando ese release está
estable, un segundo release borra lo viejo.

---

## 3. Incidentes por componente

### 3.1 La base de datos no responde (`/api/health` → 503)

1. Confirmar en el panel del proveedor: ¿instancia arriba, límite de
   conexiones, mantenimiento?
2. Si es saturación de conexiones: los deploys serverless abren pools por
   instancia; un pico de tráfico puede agotarlas. Mitigación inmediata:
   reducir tráfico (Vercel → pausar el proyecto solo si el negocio lo
   justifica) y escalar el plan de la BD.
3. Si hay pérdida o corrupción de datos → **restauración**:
   - Identificar el punto de restauración (timestamp anterior al incidente).
   - Restaurar a una **instancia nueva**, nunca encima de la productiva.
   - Verificar contra la instancia restaurada antes de repuntar
     `DATABASE_URL`.
   - Cambiar la env var en Vercel y **redeploy** (obligatorio: Vercel aplica
     los cambios de variables solo a deployments nuevos; ver
     `docs/RUNBOOK_ENV_VARS.md` §2).
   - Avisar a ambos centros: los expedientes creados después del punto de
     restauración se perdieron y hay que recargarlos.

> ⚠️ **Pendiente de go-live: la restauración de producción sigue sin
> probarse** (hallazgo A-4). Lo que hay hoy es una prueba del
> **procedimiento** sobre la base de preview (abajo). Prueba que el respaldo
> se puede restaurar entero; no dice cuánto tarda con el volumen de
> producción ni prueba el respaldo de producción. El ensayo del release
> (§8.3, paso 2) repite la prueba sobre una rama creada desde producción:
> anotar acá sus tiempos.

#### Prueba de restauración con `release.sh`

Restaura un respaldo en un Postgres descartable de la máquina local, nunca en
Neon, y compara las filas de cada tabla con las que tenía la base al momento
del respaldo. Lee la base una sola vez (el `respaldo`) y no escribe en ella.

```bash
R=scripts/release/release.sh
bash $R <entorno> <sha> respaldo
bash $R <entorno> <sha> probar-restauracion .release/respaldos/neon-<entorno>-<fecha-hora>.dump
```

- **`respaldo`** deja en `.release/respaldos/` el dump y dos archivos al
  lado:
  - `.conteos`: los conteos de referencia;
  - `.tablas`: las filas exactas de cada tabla de `public`.

  Si la base cambia mientras corre el dump, avisa qué tablas cambiaron: la
  comparación de después puede diferir sin que el respaldo esté mal.

- **`probar-restauracion`** levanta el Postgres con la misma versión mayor
  que el dump. Usa `initdb` si la instalación local trae el servidor; si no,
  usa Docker:
  - el contenedor se llama `insolventic-restore-test-<fecha-hora>`;
  - escucha solo en `127.0.0.1`, en un puerto entre 55000 y 55999 que no
    publique ningún otro contenedor.

  Después:
  - restaura con `pg_restore` y muestra su código y toda su salida;
  - compara las filas tabla por tabla y aborta si alguna difiere;
  - corre `prisma migrate status` sobre la copia.

  Al terminar, por bien o por mal, borra el contenedor **con su volumen**
  (`docker rm -f -v`).

- **Al terminar:** borrar el dump y sus dos archivos. Son una copia completa
  de la base, con datos personales:
  ```bash
  rm .release/respaldos/neon-<entorno>-<fecha-hora>.dump*
  ```
  Comprobar que no quedó el contenedor:
  ```bash
  docker ps -a --filter label=insolventic.restore-test=1
  ```
- **Docker Desktop** levanta al arrancar los contenedores que tenga la
  máquina con política de reinicio. La prueba no los toca, pero conviene
  mirar `docker ps` antes de empezar.

**Resultado en preview (2026-12-03, `dev` en `2ddffa4`).**

| Paso                                | Resultado                                                                    |
| ----------------------------------- | ---------------------------------------------------------------------------- |
| `respaldo`                          | 29 tablas con datos, 780 KB, 16 s; la base no cambió durante el dump         |
| Contenedor                          | `postgres:17-alpine`, la misma versión mayor que Neon                        |
| `pg_restore`                        | código 0, sin errores ni avisos, menos de 1 s                                |
| Filas por tabla                     | las 29 tablas, iguales a la base                                             |
| Conteos de referencia               | iguales                                                                      |
| `prisma migrate status` en la copia | 21 migraciones, «Database schema is up to date»                              |
| `probar-restauracion` completo      | 58 s, de los que 48 s son el `npm ci` del worktree                           |
| Limpieza                            | contenedor y volumen borrados por el script; dump y archivos borrados a mano |

No hubo fallos. Preview tiene 5 casos y 98 documentos, así que estos tiempos
no sirven para estimar los de producción.

### 3.2 La app no responde / error 500 generalizado

1. Vercel → Deployments: ¿el último deploy quedó **Error** o **Building**?
   - Si el deploy falló, producción sigue sirviendo el anterior: el problema
     es otro.
2. Vercel → Logs: buscar excepciones al inicio de la función. Causa típica:
   una env var faltante que revienta en el primer uso (patrón de
   lazy-init del proyecto: el fallo aparece en runtime, no en build).
3. Verificar que las env vars críticas existan en el entorno correcto:
   `DATABASE_URL`, `JWT_SECRET`, `GOOGLE_DRIVE_*`, `SMTP_*`.
4. Si no hay causa clara → rollback (**§2**).

### 3.3 Los documentos no se generan

La generación corre en background (`after()` de Next) con una máquina de
estados en la tabla `document_generation_requests`.

1. Estado de las solicitudes recientes:
   ```sql
   SELECT id, "caseId", kind, status, error, "createdAt", "finishedAt"
   FROM document_generation_requests
   ORDER BY "createdAt" DESC LIMIT 20;
   ```
2. Interpretación:
   - `FAILED` con `error` → leer el mensaje; casi siempre es Drive (§3.4).
     Si dice `Falta la firma … para <centro>`, ese centro no tiene la firma
     cargada en la base (§7.3).
   - `PROCESSING` hace más de 10 minutos → job huérfano. El sistema los
     recupera solo: el lock se libera a los 10 min y la siguiente solicitud
     lo re-reclama. Si el usuario no puede esperar, reintentar desde la UI.
   - `COMPLETED_WITH_ERRORS` → parte de los documentos se generaron;
     regenerar los faltantes individualmente desde el caso.
3. Si fallan **todas** las generaciones, sospechar Chromium/memoria: la
   generación levanta un navegador por documento (deuda conocida, P1). Un
   caso con muchos documentos puede agotar la memoria de la función.
   Mitigación: generar por tandas más chicas desde la UI.

### 3.4 Google Drive falla (subidas, carpetas)

Síntoma típico: errores `invalid_grant`, `401` o `403`. Sentry los muestra
como `Error generating document` con `action: 'generate-documents'`; el
error original de Google (`invalid_grant`) está en Vercel → Logs (Runtime),
porque `src/lib/google-drive.ts` lo registra con `console.error`.

- **`invalid_grant`** → el refresh token de OAuth se revocó o expiró. Es la
  causa más común y requiere **rotar el token**. Procedimiento completo
  (OAuth Playground, variables, verificación y el aviso sobre el modo
  "Testing" de Google, que expira el token a los 7 días):
  `docs/RUNBOOK_ROTACION_DRIVE.md`. Resumen: regenerar el token con la cuenta
  `insolvenic@gmail.com`, actualizar `GOOGLE_DRIVE_REFRESH_TOKEN` en Vercel
  (Production y Preview) y redeployar.
- **`403 quota`** → límite de la API de Drive. Esperar la ventana o pedir
  aumento de cuota en Google Cloud Console.
- Las subidas ya tienen reintento con backoff exponencial (3 intentos), así
  que un error aislado que llega a Sentry significa que los 3 fallaron.

### 3.5 No salen los emails

- El envío usa Gmail SMTP con app password (`SMTP_USER` / `SMTP_PASSWORD`).
- Causas frecuentes: app password revocada, límite diario de envío de Gmail
  alcanzado, o la cuenta pidió reverificación.
- Verificar en Sentry errores con `action` de email.
- **Impacto**: el registro de usuarios por admin depende del email de
  activación. Si el email está caído, un usuario nuevo no puede activarse.
  Workaround: generar el enlace de reset manualmente desde
  "¿Olvidó su contraseña?" una vez restablecido el envío.

### 3.6 El cron de alertas no corre

- Endpoint: `GET /api/cron/alerts`, programado 08:00 diario (`vercel.json`).
- `503` → falta `CRON_SECRET` en el entorno.
- `401` → el token que manda Vercel no coincide con el configurado.
- Prueba manual:
  ```bash
  curl -H "Authorization: Bearer $CRON_SECRET" https://insolventic.vercel.app/api/cron/alerts
  ```
- La respuesta trae `totalCreated`, `totalErrors` y `requestId`. Un
  `timedOut: true` indica que el escaneo excedió los 60s.
- `tokens`: cuántos enlaces de activación o recuperación borró por centro
  (los vencidos hace más de 7 días, `purgarTokensDeEnlaceVencidos`). `-1` es
  que la purga de ese centro falló: queda en Sentry, no cuenta en
  `totalErrors` y la próxima corrida los borra igual.
- **Impacto**: sin cron no salen avisos de audiencias próximas ni pagos
  vencidos. No corrompe datos; se puede disparar a mano.
- **Correos** (`ALERTS_EMAIL_ENABLED=true`): cada escaneo espera sus correos
  antes de terminar, de a 3 a la vez. Antes salían sin esperar y en
  serverless se podían perder sin rastro. Esperar cuesta tiempo de la corrida:
  con muchos correos el cron puede llegar al deadline (`timedOut: true`) y
  dejar centros sin revisar. Un correo que falla queda en Sentry (`No se pudo
enviar el correo de …`) y no cuenta en `totalErrors`.

**Cómo se detecta** (antes no se detectaba: se descubría cuando un operador
notaba que no le llegaban avisos). Dos cosas distintas vigilan dos cosas
distintas:

| Qué vigila                         | Quién                                                                                                    | Cómo avisa                                    |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Que la **app y la base** respondan | `monitor.yml` contra `/api/health`: programado cada 30 min, pero corre 2 o 3 veces por día (ver la nota) | GitHub manda un mail cuando el workflow falla |
| Que el **cron corra**              | Cron monitor de Sentry (`cron-alertas`)                                                                  | Sentry alerta si el check-in **no llega**     |

El monitor de Sentry se crea solo con el primer check-in del cron: no hay que
configurarlo a mano. La corrida se cierra como `error` —no solo ante una
excepción— también si se cortó por el deadline (`timedOut`) o si algún tenant
acumuló errores, porque en los dos casos el resultado no es el que esta
sección espera.

Si el cron dejó de correr, el check-in que **no llega** es la señal: un cron
que no corre no produce ningún error que reportar, así que sin esto el
síntoma era silencio. `monitor.yml` también se puede correr a mano desde
Actions contra cualquier URL (`workflow_dispatch`), útil durante un incidente
o contra un preview.

> Un servicio de uptime externo (Better Stack, UptimeRobot, el monitor de
> Vercel en Pro) sigue siendo mejor herramienta: chequea desde varias regiones
> y avisa por SMS. `monitor.yml` es lo que se puede tener sin abrir otra cuenta.
> Y ojo con su límite: GitHub no garantiza la puntualidad de `schedule`. Medido
> entre el 2026-11-28 y el 2026-12-01, corrió 2 o 3 veces por día, con huecos
> de 8 a 13 horas (`gh run list --workflow monitor.yml`). Una caída puede pasar
> medio día sin que nadie la vea. Para la entrega hace falta un monitor
> externo que avise a una persona con nombre.

> ⚠️ **Lo que ninguna de las dos vigilancias ve: un cron que corre sin revisar
> nada.** Hasta #225 (release 1.0.0) el cron recorría la lista fija de
> `getAvailableTenants()`, cuyo `id` es el slug (`armonia`), y filtraba los
> casos por un `tenantId` que en producción es un cuid. Respondía `ok` con
> `totalCreated: 0`, el check-in de Sentry llegaba, y no salió ninguna alerta
> desde abril. Ahora los centros salen de la base
> (`prisma.tenant.findMany`), y `tests/db/cron-alertas-centros.db.test.ts` lo
> sostiene con un centro cuyo `id` no es su slug.
>
> Cómo darse cuenta si vuelve a pasar: en la respuesta, `hearings` y
> `payments` traen un elemento por centro con su `tenantId`. Tienen que ser
> cuids (no `armonia`), uno por centro de la base. Un `totalCreated: 0`
> sostenido durante semanas, con audiencias programadas, también es señal.

### 3.7 Rate limiting degradado

- Si Upstash no está configurado o Redis falla, el sistema **cae al
  limitador in-memory** y sigue funcionando (decisión deliberada: es
  preferible a dejar a los centros sin poder entrar).
- Señal en Sentry: warn `Upstash no configurado — rate limiting degradado`
  o `Redis falló — rate limiting degradado a in-memory`.
- Mientras esté degradado, la protección contra fuerza bruta es por
  instancia, no global: atender pronto, pero no es una emergencia que
  justifique rollback.
- El inicio de sesión cuenta solo los intentos **fallidos**: 5 por correo y
  conexión, y 30 por conexión sumando todos los correos, cada 15 minutos
  (`RATE_LIMIT_CONFIGS.loginFallidosPor*`). Cada intento se consume antes
  de comparar la contraseña y se devuelve si no fue un fallo, así que
  peticiones en paralelo no pasan del tope. Un ingreso correcto reinicia el
  contador de su cuenta. Señal en Sentry de alguien probando contraseñas:
  warn `Inicio de sesión bloqueado por intentos fallidos` con
  `motivo: 'ip'`. El bloqueo de una sola cuenta (`motivo: 'cuenta'`) es casi
  siempre alguien que olvidó su clave, y va a `info`, no a Sentry.
- **Qué es «una conexión»:** la IPv4, o el prefijo /64 de una IPv6
  (`conexionParaLimite`), porque un cliente con IPv6 tiene un /64 entero y
  podría estrenar una dirección por intento. La IP sale de `x-forwarded-for`,
  que Vercel sobrescribe para que no se pueda falsificar. **Si algún día se
  pone otro proxy delante de Vercel** (Cloudflare, por ejemplo), esa cabecera
  trae la IP del proxy: todos compartirían un contador y la oficina entera se
  bloquearía junta. Hay que revisarlo antes de hacer ese cambio.
- **Límite conocido:** no hay tope por cuenta sumando todas las conexiones.
  Quien tenga muchas IP puede probar 5 contraseñas por conexión cada 15
  minutos. Un tope global por cuenta permitiría a cualquiera bloquearle la
  cuenta a otro desde afuera; es una decisión pendiente (issue #242, B4).

---

## 4. Despliegue manual de emergencia

**Cuándo:** la integración Vercel↔GitHub no dispara, o hay que publicar un
fix sin pasar por el repositorio.

```bash
npm i -g vercel          # si no está instalado
vercel login             # cuenta insolvenic@gmail.com
vercel link              # vincular al proyecto (una sola vez)

vercel --prod            # build y deploy directo a producción
```

Consideraciones:

- `vercel --prod` construye en la infraestructura de Vercel usando el
  `buildCommand` de `vercel.json`, así que **corre las migraciones** si
  `VERCEL_ENV=production`. Tener presente §2.2.
- Un deploy manual **no** queda reflejado como commit: apenas pase la
  emergencia, llevar el cambio al repositorio para no perderlo.

### 4.1 El deploy queda "Blocked"

El plan Hobby de Vercel bloquea deploys de la integración nativa cuando el
autor del commit HEAD no está vinculado a la cuenta dueña del proyecto. La
cuenta autorizada es `Insolventic <insolvenic@gmail.com>`.

El check aplica **solo al commit HEAD** del push. El remedio es un commit vacío
con ese autor encima, sin reescribir nada:

```bash
git commit --allow-empty --author='Insolventic <insolvenic@gmail.com>' -m "chore: redeploy"
git push origin ⟨RAMA⟩
```

El invariante es que `main` esté siempre contenido en `dev`, porque el §8
publica con un fast-forward de `dev` a `main`. Por eso el commit vacío no se
hace sobre `main`:

- **Si `dev` y `main` están en el mismo commit** (lo normal justo después de un
  release): el commit vacío va en `dev`, y `main` avanza con él.
  ```bash
  git switch dev && git pull --ff-only
  git commit --allow-empty --author='Insolventic <insolvenic@gmail.com>' -m "chore: redeploy"
  git push origin dev && git push origin dev:main
  ```
- **Si `dev` ya tiene commits que no van a producción**: el commit vacío va
  encima de `main` desde una rama temporal, y después `main` se lleva a `dev`
  con un merge commit (en local o con un PR de sincronización mergeado con
  _merge commit_, nunca con squash). Un `merge --ff-only` no sirve: falla en
  cuanto `dev` tiene algo propio.
  ```bash
  git switch -c redeploy origin/main
  git commit --allow-empty --author='Insolventic <insolvenic@gmail.com>' -m "chore: redeploy"
  git push origin redeploy:main
  git switch dev && git pull --ff-only && git merge --no-ff origin/main -m "chore: sincroniza main en dev"
  git push origin dev && git branch -D redeploy
  ```

**No usar `--amend` + `push --force` sobre `main` ni `dev`**: reescribe lo que ya
está en producción y lo que otros tienen descargado. `--amend` solo sirve para
corregir el autor **antes** del primer push (ver la regla de autoría en
`CLAUDE.md`).

> Pendiente de fondo: vincular la cuenta de Vercel del desarrollador al
> proyecto para no depender de este override.

---

## 5. Rotación de secretos

Rotar ante sospecha de exposición (secreto en un log, en un screenshot, en
un repositorio público, o salida de una persona con acceso).

| Secreto                       | Cómo se rota                                                                                                                                 | Impacto de rotar                                                                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `JWT_SECRET`                  | Generar: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`                                                          | **Cierra todas las sesiones activas.** Todos los usuarios deben volver a entrar. Avisar antes.                                             |
| `GOOGLE_DRIVE_REFRESH_TOKEN`  | Rehacer el flujo OAuth: `docs/RUNBOOK_ROTACION_DRIVE.md`                                                                                     | Ninguno si se hace de corrido; entre medio fallan las subidas.                                                                             |
| `SMTP_PASSWORD`               | Nueva app password en https://myaccount.google.com/apppasswords                                                                              | Ninguno; los emails en vuelo pueden fallar.                                                                                                |
| `CRON_SECRET`                 | Generar random y actualizar en Vercel                                                                                                        | El cron falla hasta que Vercel tome el valor nuevo (redeploy).                                                                             |
| `UPSTASH_REDIS_REST_TOKEN`    | Rotar en la consola de Upstash                                                                                                               | Rate limiting degrada a in-memory hasta actualizar (no bloquea usuarios).                                                                  |
| `HEALTH_DETAILS_TOKEN`        | Generar random y actualizar en Vercel                                                                                                        | Ninguno para los usuarios; hasta actualizarlo, `/api/health` deja de devolver el detalle del deploy.                                       |
| `DATABASE_URL` + `DIRECT_URL` | Reset de la contraseña de `neondb_owner` en Neon y actualizar **ambas** variables en Production **y** Preview: `docs/RUNBOOK_ENV_VARS.md` §4 | Requiere redeploy; hay downtime breve. Rotar solo una deja una falla silenciosa (`DIRECT_URL` vieja rompe el próximo build de producción). |

Después de cualquier rotación: actualizar en Vercel → **redeploy** →
smoke test.

---

## 6. Verificación post-incidente

Antes de dar por cerrado cualquier incidente:

```bash
npm run test:smoke -- https://insolventic.vercel.app
```

Y a mano, con una sesión real:

- [ ] Login y logout funcionan en **ambos** centros.
- [ ] Un caso existente abre y muestra sus documentos.
- [ ] `/api/health` responde `200 ok`.
- [ ] Sentry no muestra errores nuevos en los últimos 15 minutos.
- [ ] Si hubo restauración de BD: ambos centros confirman que sus
      expedientes recientes están.

Dejar registrado en un post-mortem breve: qué pasó, desde cuándo hasta
cuándo, qué se hizo, y qué haría falta para que no vuelva a pasar.

---

## 7. Mantenimiento programado

### 7.1 Actualización anual del SMMLV

Cuando se decrete el salario mínimo del año siguiente —normalmente en
diciembre—, agregarlo a `SMMLV_BY_YEAR` en
`src/features/case/validation-rules.ts` y revisar si queda algún `TODO(legal)`
de valor transitorio.

Por qué no es opcional: de esa tabla cuelgan los dos umbrales de cuantía del
trámite, y de uno de ellos —la mínima cuantía, 40 SMMLV— depende si el
apoderado judicial es obligatorio en un expediente real. Es la **única** fuente
de SMMLV del sistema: la usan la validación del caso (servidor y wizard) y el
Check List de los documentos.

Mientras el año no esté cargado, `getSmmlv` no falla: cae al último año
conocido y lo registra con `logger.warn` (`action: 'smmlv'`), de modo que los
centros pueden seguir radicando. Esa degradación es visible en los logs, y es
la señal de que esta tarea quedó pendiente.

Qué hacer:

1. Agregar la fila del año nuevo a `SMMLV_BY_YEAR`, con la fuente normativa
   anotada al lado como las demás.
2. Revisar el `TODO(legal)` del encabezado: si el valor de un año anterior era
   transitorio y ya hay norma en firme, actualizar el comentario o retirarlo.
3. Correr `npx jest tests/unit/cases/smmlv-fuente-unica.test.ts` y el golden
   master (`npm test`): agregar un año no debería cambiar ningún documento de
   un expediente ya radicado, porque el año sale de su fecha de radicación.

### 7.2 El seed (`npm run db:seed`) nunca va contra producción

El seed crea 2 centros con 5 usuarios demo cada uno
(`beatriz.malavera`, `sofia.torres`, `maximiliano.jaramillo`,
`carlos.rodriguez`, `maria.gonzalez` `@insolventic.com`), roles, permisos y
casos de ejemplo. Es para bases **de prueba**.

**Por qué hay guarda.** Hasta 1.0.0-rc.2 el seed les ponía a esos usuarios la
contraseña literal `123456` (bcrypt de costo 10), el repositorio es público, y
el seed llegó a correr contra la base de producción: quedaron cuentas reales
con una contraseña publicada. Los hashes `$2b$10$` en `User.password` son la
huella de eso —la aplicación hashea con costo 12—, y limpiar esas cuentas es
una tarea manual del dueño, aparte de este arreglo.

**Qué hace hoy** (`src/prisma/seed-guard.ts`, probado en
`tests/unit/config/seed-guard.test.ts`):

- **Aborta antes de escribir** si `DATABASE_URL` o `DIRECT_URL` no apuntan a
  `localhost`/`127.0.0.1`/`::1` con un nombre de base que contenga `e2e`,
  `test` o `smoke` (el mismo criterio que `tests/db/db-guard.ts`). Ojo:
  `prisma.config.ts` carga el `.env`, así que en una máquina con el `.env` de
  Vercel un `npm run db:seed` "suelto" apuntaba a Neon. `npm run db:reset:seed`
  evalúa la misma guarda **antes** de borrar.
- **No hay contraseña literal.** Usa `SEED_PASSWORD` (mínimo 12 caracteres) y,
  si falta, genera una aleatoria y la imprime **una sola vez** en la salida.
  Costo 12. Solo afecta a los usuarios que el seed **crea**: los que ya existen
  no se tocan (`upsert` con `update: {}`).
- **Opt-in para otra base**: `SEED_PERMITIR_BASE_REAL=1`. Solo si de verdad
  hace falta poblar una base que no es de prueba local. En ese caso las cuentas
  quedan con `mustChangePassword: true`: el login las rechaza hasta que su
  dueño fije una contraseña propia por "¿Olvidó su contraseña?". En una base
  de prueba local quedan en `false`, porque los E2E entran con ellas.

**Nunca** usar el opt-in contra la base de producción: los centros reales no
necesitan usuarios demo ni casos de ejemplo.

**`npm run db:reset` (y `db:reset:seed`) tiene su propia guarda**
(`src/prisma/reset-guard.ts`, probada en `tests/unit/config/reset-guard.test.ts`):
el mismo criterio de destino, evaluado antes de la primera consulta, también
con `--tenant=`. A diferencia del seed **no tiene opt-in**: borrar no tiene
mitigación, así que fuera de una base de prueba local se niega siempre, aunque
esté `SEED_PERMITIR_BASE_REAL=1`.

### 7.3 Firmas de los documentos (`imagenes_privadas`)

Las firmas que insertan las plantillas no se versionan: el repositorio es
público. Viven en la tabla `imagenes_privadas`, una fila por centro y tipo
(`firma-operador`, `firma-director` y, en Constructores de Paz, `sello`: el
logo que acompaña la firma), y solo las lee
`src/lib/imagenes-privadas.ts` al generar. Si a un centro le falta una, ese
centro no genera documentos: el usuario ve «Falta la firma del operador para
<centro>. Contacta al administrador.» y Sentry registra el evento
`documentos.imagen-privada` con `centro` y `clave`. El porqué del diseño está
en `docs/DECISIONES.md` (2026-11-20).

**Preparar los archivos**, fuera del repositorio (`privado/` está ignorado por
git y sirve de carpeta local):

```
<carpeta>/armonia/firma-operador.png
<carpeta>/armonia/firma-director.jpg
<carpeta>/constructores-paz/firma-operador.png
<carpeta>/constructores-paz/firma-director.jpg
<carpeta>/constructores-paz/sello.png
```

La subcarpeta es el slug del centro y el nombre del archivo es el tipo. PNG o
JPEG, hasta 1 MB; el formato se comprueba por el contenido. Si dos centros usan
la misma firma, el archivo va en las dos subcarpetas: cada centro tiene su fila.

**Cargar y verificar**, en este orden y con `DATABASE_URL` (y `DIRECT_URL`)
apuntando a la base del entorno:

```bash
npx prisma migrate deploy                                           # 1. crea la tabla si falta
npx tsx scripts/imagenes-privadas/cargar.ts <carpeta>               # 2. simulación: muestra qué cargaría
npx tsx scripts/imagenes-privadas/cargar.ts <carpeta> --confirmar   # 3. escribe (upsert por centro y tipo)
npx tsx scripts/imagenes-privadas/verificar.ts                      # 4. sale con 1 si a algún centro le falta algo
```

Los dos scripts imprimen el host de la base antes de hacer nada. `cargar.ts` es
idempotente, valida todos los archivos antes de escribir (si uno no sirve no
carga ninguno), se niega a leer archivos versionados en el repositorio e
imprime por cada firma el tipo, el tamaño y una huella `sha256` corta, nunca el
contenido. En producción la migración también corre en el build de Vercel, pero
la carga y la verificación tienen que ir **antes** del deploy: un deploy con la
tabla vacía deja a los dos centros sin poder generar documentos.

Para reemplazar una firma basta con volver a correr `cargar.ts` con el archivo
nuevo; el cambio aplica desde la siguiente generación.

**Huellas para el CI.** `scripts/imagenes-privadas/huellas.txt` guarda la huella
`sha256` de cada archivo de la carpeta, y el CI de cada PR compara contra ella
todos los archivos versionados: una copia de una firma corta el PR aunque tenga
otro nombre. La huella no permite reconstruir la imagen, por eso la lista sí se
versiona. Cada vez que se agrega o se reemplaza una firma, regenerarla desde la
misma carpeta y commitear el `huellas.txt` resultante:

```bash
npx tsx scripts/imagenes-privadas/huellas.ts generar <carpeta>   # reescribe huellas.txt
npx tsx scripts/imagenes-privadas/huellas.ts revisar             # lo que corre el CI
```

Una imagen incrustada en un PDF o un DOCX no conserva la huella y este control
no la detecta.

---

## 8. Release a producción

**Cuándo:** pasar `dev` a `main` cuando el release trae migraciones o requiere
cargar datos (firmas) antes del deploy. Un release sin migraciones puede
saltarse los pasos de base, pero no la verificación.

Todo lo que toca una base pasa por `scripts/release/release.sh`: el mismo
comando para el ensayo y para producción.

```bash
bash scripts/release/release.sh <preview|ensayo|prod> <sha> <modo> [arg]
```

### 8.1 Antes de la primera vez

**Herramientas**, en la máquina desde la que se hace el release:

- Git Bash (Windows): el script es bash y usa `cygpath`;
- `psql`, `pg_dump` y `pg_restore`, de una versión mayor igual o más nueva que
  la del servidor de Neon (`pg_dump --version`);
- Node 24 con `npm`: el script corre `npm ci` en un worktree por SHA;
- `gh`, autenticado en la cuenta con acceso al repositorio;
- Docker o un servidor Postgres local, solo para `probar-restauracion`;
- el disco cifrado (BitLocker) y la carpeta del repositorio fuera de OneDrive
  u otra sincronización: el respaldo es una copia completa de producción.

**Configuración**, que no se versiona:

1. `cp scripts/release/release.conf.example scripts/release/release.conf` y
   completar `ENDPOINT_<ENTORNO>` con el endpoint de Neon de cada entorno que
   se vaya a usar: el primer tramo del host, sin `-pooler` ni el dominio. Por
   ejemplo, en `ep-ancho-rio-a1b2c3d4-pooler.c-2.us-east-1.aws.neon.tech` el
   endpoint es `ep-ancho-rio-a1b2c3d4`.
2. Un archivo de entorno por base, en `privado/` (ignorado por git), con dos
   líneas. Las dos salen de la consola de Neon → la rama → **Connect**:
   - `DATABASE_URL`: la cadena con **Connection pooling** activado (host con
     `-pooler`);
   - `DIRECT_URL`: la misma cadena sin pooling. Es la que usan Prisma y
     `pg_dump`.

   | Entorno   | Archivo                   | Cuándo existe                         |
   | --------- | ------------------------- | ------------------------------------- |
   | `preview` | `privado/.env.preview`    | siempre                               |
   | `ensayo`  | `privado/.env.ensayo`     | solo durante el ensayo (paso 2)       |
   | `prod`    | `privado/.env.production` | solo el día del release; se borra (6) |

### 8.2 Modos

| Modo                             | Qué hace                                                                                                                                                                                                                                                                                                                                                                                | Escribe en la base                   |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `precheck`                       | Comprueba que el SHA se pueda publicar en `main` y revisa el historial de migraciones contra el SHA, nombre por nombre y checksum por checksum. Comprueba que lo que crean las pendientes no exista ya (la deriva de `db push`), los índices únicos de cada `ON CONFLICT`, los centros con su rol Administrador y que no haya transacciones largas abiertas. Deja conteos de referencia | No                                   |
| `respaldo`                       | `pg_dump` a `.release/respaldos/`, con los conteos de la base (`.conteos`) y las filas de cada tabla (`.tablas`) al lado                                                                                                                                                                                                                                                                | No                                   |
| `estado`                         | `prisma migrate status`                                                                                                                                                                                                                                                                                                                                                                 | No                                   |
| `migrar`                         | `precheck` otra vez, y si pasa, `prisma migrate deploy` y `estado`                                                                                                                                                                                                                                                                                                                      | **Sí**                               |
| `resolver-revertida <migración>` | Después de un `migrar` fallido: comprueba que la migración falló, muestra el error que dejó Prisma y que no quedó nada de lo que crea, y la marca revertida (`prisma migrate resolve --rolled-back`). Si quedó algo, aborta                                                                                                                                                             | **Sí**, solo `_prisma_migrations`    |
| `firmas-simular <carpeta>`       | `cargar.ts` sin escribir (§7.3)                                                                                                                                                                                                                                                                                                                                                         | No                                   |
| `firmas-cargar <carpeta>`        | `cargar.ts --confirmar` y `verificar.ts`                                                                                                                                                                                                                                                                                                                                                | **Sí**                               |
| `verificar`                      | `verificar.ts`: firmas y membrete de cada centro                                                                                                                                                                                                                                                                                                                                        | No                                   |
| `fichas-en-cero`                 | Lista los expedientes cuyo deudor tiene ingresos en 0 (bug F6, #223) en un CSV de `.release/informes/`, con centro, número de caso y fecha, sin nombres. Se corre después de migrar                                                                                                                                                                                                     | No                                   |
| `probar-rollback [sha]`          | Solo en `preview` o `ensayo`. Corre el `migrate deploy` del código de producción contra la base ya migrada; lo esperado es «No pending migrations»                                                                                                                                                                                                                                      | Solo fuera de prod, sin aplicar nada |
| `probar-restauracion <dump>`     | Restaura el dump en un Postgres descartable local y compara tabla por tabla las filas y los conteos con los que guardó `respaldo`                                                                                                                                                                                                                                                       | No, es local                         |

**Guardas del script:**

- El host de `DATABASE_URL` y `DIRECT_URL` tiene que ser exactamente el
  endpoint del entorno pedido, con o sin `-pooler`. Se rechazan las URLs con
  varios hosts o con `host=`, `hostaddr=` o `service=` en la query, y se borran
  las variables `PG*` heredadas del shell.
- De cada archivo de entorno se leen solo `DATABASE_URL` y `DIRECT_URL`, sin
  ejecutar el archivo ni imprimirlas.
- Los modos que escriben en la base exigen
  `RELEASE_CONFIRMAR="<entorno>:<sha7>:<modo>"` en la línea de comandos;
  `release.conf` no puede definirla. En producción exigen además que el SHA se
  pueda publicar: `origin/dev` en ese SHA, `origin/main` ancestro suyo, autor
  `Insolventic <insolvenic@gmail.com>` y sin trailers de coautoría. Así un
  problema de esos aparece **antes** de migrar, no en el push.
- `respaldo` guarda el dump con su nombre final solo si `pg_restore` lo lee
  entero y tiene tablas con datos. `migrar` exige un respaldo del día, lo
  vuelve a validar y, en producción, exige
  `RAMA_NEON_RESPALDO=<rama de backup creada en la consola de Neon>`.
- Prisma y `tsx` corren desde un worktree limpio en el SHA
  (`.release/worktrees/<sha7>/`), con `npm ci`, sin `.env` y sin archivos sin
  versionar en `src/prisma`. Cada archivo de migración en disco tiene que ser
  idéntico a su blob, para que el checksum que guarda Prisma sea el del build
  de Vercel.
- La carpeta de firmas no puede estar en una ruta versionada. Si está dentro
  del repo, git tiene que ignorarla.
- Todo queda en `.release/logs/`, con URLs y endpoints ocultos.

### 8.3 Orden

En todos los comandos, `X` es el SHA completo del release:

```bash
X=<sha completo del commit de release>
R=scripts/release/release.sh
```

1. **Preparación**, sin tocar producción:
   - el commit de release sobre `dev`, hecho en local con autor
     `Insolventic <insolvenic@gmail.com>` y sin trailers (§4.1): el
     `CHANGELOG` con el encabezado `## [x.y.z] - <fecha>`, `package.json` con
     esa versión y los conteos de tests de `CLAUDE.md`, `README.md` y
     `docs/TESTS.md`. Ese SHA es el que llega a `main`;
   - `dev` congelado en ese SHA, con CI, Vercel y `e2e.yml` en `success`
     sobre él. `e2e.yml` corre solo en cada push a `dev`; si no aparece, o
     para repetirlo, `gh workflow run e2e.yml --ref dev`. Confirmar que
     **corrieron**, no solo que no están en rojo, y que «DB smoke tests» no
     quedó en `skipped`;
   - en Vercel → Settings → Environment Variables (Production), que **existan**:
     - `HEALTH_DETAILS_TOKEN`, que hace falta para la verificación (paso 4);
     - `CRON_SECRET`: sin ella el cron de alertas responde 503 todos los días;
     - `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN`: sin ellas el
       límite de intentos de login es por instancia y en serverless no
       protege (§3.7).

     Y una que se **decide**: `ALERTS_EMAIL_ENABLED`. Sin `true`, las
     alertas del cron llegan solo a la campana; con `true`, además por
     correo. Para la primera corrida de la 1.0.0 conviene dejarla en `false`
     o sin definir, por el volumen. Un pago vencido se vuelve a avisar en
     cada corrida diaria mientras siga vencido: la ventana de deduplicación es
     de 20 h. Así, cada corrida puede mandar un correo por pago vencido y por
     operador, hasta 500 por centro, y la cuenta de Gmail tiene un tope de
     unos 500 correos por día que comparte con el restablecimiento de
     contraseñas. Activarla después de ver el `totalCreated` de las primeras
     corridas (§3.6);

     `E2E_DISABLE_RATE_LIMIT` y `CI_SKIP_BUILD_TYPECHECK` no tienen efecto en
     Vercel, porque exigen `CI === 'true'` y Vercel define `CI='1'`. Si están,
     se quitan igual, por higiene. Anotar en el registro solo los **nombres** de
     las variables, nunca los valores;

   - en Vercel → Settings → Deployment Protection: que los Previews pidan
     inicio de sesión. El del paso 2.4 sirve una copia de producción;
   - abrir el registro del release a partir de la plantilla del §8.4;
   - aviso a los centros, con la hora de la ventana. Durante las primeras horas
     no deben usar la papelera ni la eliminación definitiva, ni editar los
     gastos por concepto (ver el paso 5).

2. **Ensayo sobre una copia de producción.** En preview las migraciones ya
   están aplicadas, así que `migrar` ahí no aplica nada (el `precheck` lo
   avisa). La única corrida que ejercita la deriva real es sobre una rama de
   Neon creada desde producción:
   1. En la consola de Neon → **Branches** → **Create branch**, desde
      `production`, con nombre `ensayo-<fecha>`. Es copy-on-write, se crea en
      segundos y **tiene datos personales**: se borra en el paso 6.
   2. Completar `ENDPOINT_ENSAYO` en `release.conf` y crear
      `privado/.env.ensayo` con sus dos cadenas (§8.1).
   3. Correr, con el mismo SHA que va a producción:
      ```bash
      bash $R ensayo $X precheck
      bash $R ensayo $X respaldo
      RELEASE_CONFIRMAR="ensayo:${X:0:7}:migrar" bash $R ensayo $X migrar
      bash $R ensayo $X firmas-simular <carpeta de firmas>
      RELEASE_CONFIRMAR="ensayo:${X:0:7}:firmas-cargar" bash $R ensayo $X firmas-cargar <carpeta de firmas>
      RELEASE_CONFIRMAR="ensayo:${X:0:7}:probar-rollback" bash $R ensayo $X probar-rollback
      bash $R ensayo $X probar-restauracion .release/respaldos/neon-ensayo-<fecha-hora>.dump
      ```
      Anotar cuánto tardan `respaldo`, `migrar` y `probar-restauracion`: son
      los tiempos de la ventana y de una restauración (§3.1).
   4. **El código viejo contra el esquema nuevo**, que es lo que de verdad
      ejercita un Instant Rollback, porque no reconstruye:
      - en Google Drive, crear una carpeta descartable,
        `ENSAYO-<fecha> (borrar)`, y copiar su id;
      - en Vercel → Settings → Environment Variables, agregar **solo para
        Preview y solo para la rama** `ensayo/codigo-viejo`:
        - `DATABASE_URL` y `DIRECT_URL` de la rama de ensayo;
        - `GOOGLE_DRIVE_FOLDER_ID` con el id de esa carpeta.

        Sin esta última, un caso nuevo crearía su carpeta en la raíz de
        Drive que use Preview, que puede ser la de producción;

      - `git push origin origin/main:refs/heads/ensayo/codigo-viejo`. Vercel
        construye un Preview del código de producción contra la rama de
        ensayo, sin migrar (el build solo migra en Production);
      - en ese Preview: entrar, crear **un caso nuevo con un deudor ficticio**
        (apellido `PRUEBA ENSAYO`) y generar un documento sobre él. **Nunca
        generar sobre un caso copiado de producción:** cada uno trae el
        `driveFolderId` de su expediente real, y el documento se subiría a
        esa carpeta (`resolveCaseFolder` la usa tal cual). Navegar por los
        casos existentes sí se puede;
      - borrar las tres variables, la rama
        (`git push origin --delete ensayo/codigo-viejo`) y la carpeta de
        Drive.

   5. En el Preview normal del SHA (base de preview): generar documentos de
      cada tipo en cada centro.

   Si algo falla en el ensayo, se corrige con un SHA nuevo y se vuelve al
   paso 1.

3. **Ventana en producción**, a la hora de menos uso y con los centros
   avisados. Crear `privado/.env.production` (§8.1) y completar
   `ENDPOINT_PROD`.
   1. En la consola de Neon, una rama de backup desde `production`:
      `backup-pre-release-<fecha>`. Confirmarla a ojo: el script no puede
      comprobarla. Después:
      ```bash
      bash $R prod $X respaldo
      ```
   2. Tag del commit que corre hoy en producción, para volver a él:
      ```bash
      P=$(git rev-parse origin/main)
      git tag -a "prod-$(date +%Y%m%d)-${P:0:7}" "$P" -m "Producción antes del release"
      git push origin "prod-$(date +%Y%m%d)-${P:0:7}"
      ```
   3. `bash $R prod $X precheck`. Tiene que terminar en `PRECHECK OK`, con la
      sección 0 en OK.
   4. Migrar:
      ```bash
      RELEASE_CONFIRMAR="prod:${X:0:7}:migrar" RAMA_NEON_RESPALDO=backup-pre-release-<fecha> \
        bash $R prod $X migrar
      ```
      Las migraciones son aditivas (§2.2), así que el código que todavía corre
      tolera el esquema nuevo. **Si `migrar` falla:**
      - no pushear a `main`: producción sigue en el código viejo, pero con una
        migración sin terminar todo `migrate deploy`, incluido el del build de
        Vercel, falla con P3009;
      - guardar el log de `.release/logs/`;
      - marcar la migración revertida con el script, nunca con `npx prisma` a
        mano (el worktree no tiene credenciales a propósito):
        ```bash
        RELEASE_CONFIRMAR="prod:${X:0:7}:resolver-revertida" \
          bash $R prod $X resolver-revertida <nombre de la migración>
        ```
        Prisma manda cada migración como un solo script y Postgres la revierte
        entera si falla: ninguna de este repo tiene `COMMIT` ni
        `CONCURRENTLY`. El modo lo comprueba igual: si alguna tabla, índice,
        constraint o columna de la migración existe, **quedó a medias**, el
        modo aborta y hay que restaurar desde la rama de backup (§3.1) antes
        de cualquier otra cosa;
      - corregir la causa con un SHA nuevo y volver al paso 1.
   5. Si el release trae firmas:
      ```bash
      RELEASE_CONFIRMAR="prod:${X:0:7}:firmas-cargar" bash $R prod $X firmas-cargar <carpeta de firmas>
      ```
      `firmas-cargar` termina con `verificar`. **Si `firmas-cargar` o
      `verificar` fallan:** no pushear. El código que corre hoy sigue usando
      las firmas de `templates/`, y el esquema nuevo no le molesta, así que
      producción no se ve afectada.
      - Si el problema es de los archivos (carpeta equivocada, un archivo
        que falta), corregirlo y repetir este paso con el mismo SHA.
      - Si es del código, corregir con un SHA nuevo y volver al paso 1. El
        `precheck` de la próxima vez va a decir que no hay migraciones
        pendientes, y es lo esperado.
   6. Publicar. El script ya comprobó autor, trailers y fast-forward en
      `migrar`; se mira una vez más con el chequeo de `CLAUDE.md`:
      ```bash
      git log -1 --format="%an <%ae>%n%s%n---%n%b" $X
      git push origin $X:main
      ```
      El build de Vercel corre `migrate deploy` y no encuentra nada pendiente.
   7. Esperar el deploy de **Production** del SHA: en Hobby llega minutos
      después del Preview. **Si el build falla o queda `Blocked`,** producción
      sigue en el código viejo con el esquema nuevo. Eso es tolerable (§2.2),
      pero no hay que quedarse así:
      - `Blocked`: el remedio es el commit vacío del §4.1, en `dev` y `main`
        a la vez;
      - el build falla: se corrige con un SHA nuevo desde el paso 1.

      No pushear arreglos uno tras otro a `main` durante las primeras horas.
      El Instant Rollback de Hobby solo vuelve al deploy **inmediatamente
      anterior**, así que con dos deploys nuevos el código de hoy ya no se
      alcanza con un rollback (§2.1).

4. **Verificación:**
   - `smoke.yml` en `success`, y
     `npm run test:smoke -- https://insolventic.vercel.app`;
   - `/api/health` con el token, que debe informar `version` y `commit`. Sin
     dejar el token en el historial del shell:
     ```bash
     read -rs T && curl -s -H "x-health-token: $T" https://insolventic.vercel.app/api/health; unset T
     ```
   - entrar y generar un documento por centro sobre un caso de prueba: es lo
     que confirma que la app desplegada ve las firmas (`verificar` del paso
     3.5 las revisó en la base).
     - El caso, con un deudor ficticio de apellido `PRUEBA VERIFICACIÓN`,
       para que nadie lo confunda con uno real mientras exista.
     - Después: enviarlo a la papelera, eliminarlo definitivamente y
       **borrar su carpeta de Drive** a mano (la purga no la borra, GC-M6).
     - Lo de la carpeta no es opcional. Al purgarlo, su número de caso queda
       libre: el próximo caso real del centro lo vuelve a usar, porque la
       numeración sigue al último caso que existe. Con la carpeta de prueba
       en Drive, los dos expedientes compartirían el mismo nombre de carpeta;
   - Sentry sin errores nuevos;
   - el tag de versión, anotado, que dispara el GitHub Release de
     `release.yml`:
     ```bash
     git tag -a v<x.y.z> $X -m "Insolventic <x.y.z>"
     git push origin v<x.y.z>
     ```
   - al día siguiente, la corrida del cron de alertas (§3.6). En el log de
     Vercel o con la prueba manual, la respuesta tiene que traer **un
     elemento por centro** en `hearings` y en `payments`, con `tenantId`
     cuid, y no un 503 (falta `CRON_SECRET`). La primera corrida después del
     release 1.0.0 manda de golpe los avisos acumulados (#225): avisar a los
     centros antes. Anotar su `totalCreated` en el registro, que es el dato
     para decidir si se activa `ALERTS_EMAIL_ENABLED` (paso 1);
   - **expedientes con el deudor en ingresos 0.** Hasta #223, crear un caso
     ponía en 0 los ingresos y gastos de la ficha del deudor. Después de
     migrar, listar los afectados:
     ```bash
     bash $R prod $X fichas-en-cero
     ```
     El script deja un CSV en `.release/informes/` con el centro, el número de
     caso y la fecha, sin nombres ni cédulas. Entregarle a cada centro su
     parte para que revise esas fichas. Un 0 puede ser legítimo: eso lo
     decide el centro. Los valores anteriores solo se pueden recuperar de la
     historia de Neon, dentro de su ventana de retención.
5. **Si algo sale mal en las primeras horas** (no se puede entrar, ningún
   centro genera documentos, 5xx sostenido): Instant Rollback (§2.1). El
   esquema es compatible con el código anterior, pero **lo que se escribió con
   el código nuevo no siempre se lee igual con el viejo**:
   - los casos enviados a la papelera vuelven a aparecer como activos
     (listados, alertas, reportes y documentos), y el código viejo los puede
     borrar en cascada. Antes del rollback, contarlos:
     `bash $R prod $X precheck` muestra `Case en la papelera` en la sección 6
     (solo lectura). Si hay, avisar a los centros de que esos casos se van a
     ver y no se deben borrar;
   - los gastos por concepto no se ven en el código viejo, y lo que se edite
     durante el rollback no actualiza ese detalle;
   - la hora de una audiencia reprogramada se pierde.

   Pasadas las primeras horas, se corrige hacia adelante.

6. **Cierre**, el mismo día. Lo que queda en la máquina tiene datos personales
   de expedientes:
   - borrar los respaldos de producción y del ensayo, incluidos los
     `.conteos`, los `.tablas` y cualquier `.parcial`:
     `rm .release/respaldos/neon-prod-* .release/respaldos/neon-ensayo-*`;
   - borrar `.release/informes/` una vez entregada la lista de fichas en cero
     a los centros;
   - borrar `privado/.env.production` y `privado/.env.ensayo`, y vaciar
     `ENDPOINT_ENSAYO` en `release.conf`;
   - en la consola de Neon, borrar la rama `ensayo-<fecha>`. La rama
     `backup-pre-release-<fecha>` se conserva hasta que pasen las primeras
     horas (paso 5) y se borra después: también es una copia completa;
   - quitar los worktrees del release:
     `git worktree remove .release/worktrees/<sha7>` por cada uno, y
     `git worktree prune`;
   - los logs de `.release/logs/` no tienen URLs ni datos de expedientes
     (solo conteos y slugs): se guardan hasta el próximo release;
   - anotar en el registro del release (§8.4) quién borró qué y cuándo.

### 8.4 Registro del release

Va en `privado/notas/RELEASE_<fecha>.md` (ignorado por git), y se completa
mientras se avanza, no al final. Sirve para dos cosas: para reconstruir qué
pasó si algo sale mal, y como constancia de qué se hizo con los datos
personales.

```markdown
# Release <x.y.z> — <fecha>

- SHA: <X> · autor verificado: Insolventic, sin trailers
- Quién lo hace: <nombre> · desde qué máquina: <equipo>
- Variables de Production revisadas (solo nombres): <lista>

| Hora | Paso (§8.3)                                                | Resultado | Log en .release/logs/ |
| ---- | ---------------------------------------------------------- | --------- | --------------------- |
|      | 2.3 ensayo: precheck / respaldo / migrar / …               |           |                       |
|      | 3.1 rama de backup `backup-pre-release-<fecha>` y respaldo |           |                       |
|      | 3.3 precheck prod                                          |           |                       |
|      | 3.4 migrar prod                                            |           |                       |
|      | 3.5 firmas-cargar / verificar                              |           |                       |
|      | 3.6 push a main                                            |           |                       |
|      | 4 verificación (smoke, health, documentos, Sentry, tag)    |           |                       |

## Tiempos medidos

respaldo: … · migrar: … · probar-restauracion: … (pasarlos a §3.1)

## Incidencias

<qué falló, qué se decidió y quién>

## Cierre (paso 6)

| Qué se borró                                        | Quién | Cuándo |
| --------------------------------------------------- | ----- | ------ |
| dumps de prod y ensayo, .conteos, .tablas, .parcial |       |        |
| .release/informes/                                  |       |        |
| privado/.env.production, privado/.env.ensayo        |       |        |
| rama ensayo-<fecha> en Neon                         |       |        |
| rama backup-pre-release-<fecha> en Neon             |       |        |
| worktrees de .release/worktrees/                    |       |        |
```

---

## 9. Referencias

- Release a producción: §8 y `scripts/release/release.sh`

- Arquitectura y flujos: `docs/ARQUITECTURA.md`
- Auditoría pre-producción y hallazgos abiertos:
  `docs/AUDITORIA_PREPRODUCCION_2026-08-25.md`
- Convenciones de código y decisiones por sesión: `CLAUDE.md`
- Variables de entorno: `.env.example`
- Conexión a la base (`DATABASE_URL` / `DIRECT_URL`) y rotación de la
  contraseña de Neon: `docs/RUNBOOK_ENV_VARS.md`
- Rotación del refresh token de Google Drive:
  `docs/RUNBOOK_ROTACION_DRIVE.md`
