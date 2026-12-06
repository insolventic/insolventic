# Criterios de aceptación — versión 1.0.0

Qué tiene que cumplir INSOLVENTIC para darse por entregado, y en qué estado
está cada criterio. Es la base del [acta de entrega](./ACTA_ENTREGA.md).

**Estado al 2026-12-05, sobre `dev` en `59a3c12`.** Cada criterio tiene uno
de estos estados:

- ✅ **Verificado:** hay una prueba o una corrida concreta que lo muestra, y
  se cita.
- ⏳ **Pendiente:** falta hacerlo, y se dice quién lo hace.
- ⚠️ **Con limitación:** se cumple, pero con un límite conocido que se
  entrega documentado.

Lo que no tiene evidencia no se marca como verificado.

---

## 1. Funcionalidad

| #   | Criterio                                                                                              | Estado | Evidencia o qué falta                                                                                                                                                                                                |
| --- | ----------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Alta, edición, cambio de fase y cierre de casos de insolvencia, conciliación y acuerdo de apoyo       | ✅     | Tests unitarios y de integración del módulo de casos; el E2E del asistente (`tests/e2e/`) y `test:db`, que crea un caso con el asistente contra Postgres real                                                        |
| F2  | Deudores, acreedores y apoderados                                                                     | ✅     | Tests de sus acciones y diálogos                                                                                                                                                                                     |
| F3  | Generación de los documentos de las 65 plantillas, en PDF y DOCX, con los datos del caso y del centro | ✅     | Golden master de los documentos (`tests/unit/documents/mapper-golden.test.ts`, dentro de `npm test`) y tests del mapeo de datos                                                                                      |
| F4  | Documentos guardados en Google Drive, en la carpeta del caso                                          | ✅     | Tests de `case-folder.ts`. Producción genera y sube desde el 2026-11-13                                                                                                                                              |
| F5  | Audiencias: programar, reprogramar, cancelar, calendario y aviso de choque de horario                 | ✅     | Tests unitarios y `tests/db/choque-audiencias.db.test.ts` en CI                                                                                                                                                      |
| F6  | Trazabilidad de pagos: cronograma, registro, comprobantes y estados                                   | ✅     | Tests de las acciones de pagos; los comprobantes se validan por contenido                                                                                                                                            |
| F7  | Alertas de audiencia próxima y de pago vencido en la campana                                          | ✅     | `tests/db/cron-alertas-centros.db.test.ts` en CI, con centros identificados como en producción. El correo está apagado a propósito (ver ⚠️ L2)                                                                       |
| F8  | Reportes y exportación                                                                                | ⏳     | Estado de Casos y su Excel, con tests unitarios y contra Postgres (`reportes.db.test.ts`); Trazabilidad de Pagos, sus montos. Falta una verificación manual de cada reporte con datos reales, a cargo de los centros |
| F9  | Papelera de casos: restaurar y eliminación definitiva                                                 | ✅     | `tests/unit/cases/papelera.test.ts` y `tests/db/papelera-casos.db.test.ts`                                                                                                                                           |
| F10 | Usuarios, roles y permisos administrables por cada centro                                             | ✅     | Tests de los límites de permisos; el enlace de activación, de punta a punta contra Postgres (`tests/db/enlace-activacion.db.test.ts`, #237)                                                                          |
| F11 | Auditoría de las acciones críticas                                                                    | ✅     | Tests de las acciones que la escriben, y un guardián que impide que la escritura quede expuesta al navegador                                                                                                         |
| F12 | Aceptación registrada de los términos de uso y de la política de privacidad                           | ✅ ⏳  | El mecanismo está probado. Los textos están en borrador hasta la revisión legal (⏳ P1)                                                                                                                              |

## 2. Seguridad y datos

| #   | Criterio                                                       | Estado | Evidencia o qué falta                                                                                                                                                                      |
| --- | -------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S1  | Un centro nunca ve ni modifica datos de otro                   | ✅     | Toda consulta va filtrada por centro; tests de aislamiento en las acciones                                                                                                                 |
| S2  | Cada acción exige sesión y el permiso que corresponde          | ✅     | Tests de permisos por acción                                                                                                                                                               |
| S3  | Nadie puede darse más permisos de los que tiene                | ✅     | Tests de los límites de usuarios y roles                                                                                                                                                   |
| S4  | Las firmas no están en el código y solo un módulo las lee      | ✅     | Guardián `tests/unit/security/imagenes-privadas-acceso.test.ts`                                                                                                                            |
| S5  | Los datos del caso que terminan en un documento se escapan     | ✅     | Escapado en el punto de fusión del mapeo y escenario de inyección en el golden master                                                                                                      |
| S6  | Los errores de producción llegan a Sentry sin datos personales | ✅     | Redacción del logger y `src/lib/sentry-scrub.ts`, con tests                                                                                                                                |
| S7  | El inicio de sesión limita los intentos                        | ⏳     | Cuenta solo los fallos y no se salta con peticiones en paralelo (#241), con tests (`login-solo-fallidos.test.ts`, `login-limite-upstash.test.ts`). ⏳ Faltan las variables de Upstash (P3) |
| S8  | Revisión de seguridad independiente                            | ✅     | Auditoría independiente del 2026-12-01: sin regresiones; sus hallazgos de código, corregidos en #225–#229                                                                                  |

## 3. Operación y continuidad

| #   | Criterio                                                                 | Estado | Evidencia o qué falta                                                                                                                                                           |
| --- | ------------------------------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1  | Cada cambio pasa lint, tipos, tests, build y E2E antes de llegar a `dev` | ✅     | Workflows `pr.yml` y `e2e.yml` en cada PR; `npm run lint` en 0 avisos                                                                                                           |
| O2  | La suite completa en verde sobre lo que se entrega                       | ✅     | 273 suites y 3739 tests sobre `dev` en `59a3c12`, el 2026-12-05, y E2E con `test:db` en verde sobre el mismo SHA (corrida 47591556910). Se repite sobre el commit de la versión |
| O3  | Procedimiento de release con respaldo, ensayo y guardas                  | ✅ ⏳  | ✅ `scripts/release/release.sh` y RUNBOOK §8. ⏳ El ensayo sobre una rama de producción necesita el acceso a Neon (P4)                                                          |
| O4  | El respaldo se puede restaurar entero                                    | ✅ ⏳  | ✅ Procedimiento probado sobre preview el 2026-12-03: 29 tablas iguales (RUNBOOK §3.1). ⏳ Falta con un respaldo de producción (P4)                                             |
| O5  | Hay un runbook para los incidentes conocidos                             | ✅     | `docs/RUNBOOK.md`                                                                                                                                                               |
| O6  | Inventario de servicios y de quién queda a cargo                         | ✅ ⏳  | ✅ Inventario en el RUNBOOK §0.2. ⏳ Planes, dueños y contactos (P5)                                                                                                            |
| O7  | Las migraciones reproducen la base desde cero                            | ⚠️     | Deriva conocida (L4)                                                                                                                                                            |
| O8  | Comportamiento bajo carga medido                                         | ⏳     | Los escenarios de k6 existen (`tests/load/`) pero no se corrieron contra un entorno con datos                                                                                   |

## 4. Documentación

| #   | Criterio                    | Estado | Evidencia o qué falta                                                        |
| --- | --------------------------- | ------ | ---------------------------------------------------------------------------- |
| D1  | Manual de usuario           | ✅     | `docs/MANUAL_USUARIO.md`, con capturas                                       |
| D2  | Manual de administrador     | ✅     | `docs/MANUAL_ADMINISTRADOR.md`                                               |
| D3  | Guía de soporte y preguntas | ✅     | `docs/GUIA_SOPORTE.md`                                                       |
| D4  | Documentación técnica       | ✅     | Arquitectura, decisiones, mapa, diccionario de datos, tests (`docs/`)        |
| D5  | Procedimiento ARCO          | ⏳     | `docs/PROCEDIMIENTO_ARCO.md` tiene 4 `⟨COMPLETAR⟩` que define el centro (P6) |

---

## Limitaciones conocidas (⚠️)

Se entregan documentadas; ninguna impide el uso.

- **L1. Bloqueo de una conexión compartida.** El inicio de sesión cuenta
  solo los intentos fallidos: 5 por correo y conexión, y 30 por conexión
  sumando todos los correos, cada 15 minutos. Hasta el 2026-12-03 contaba
  también los correctos, por IP, y una oficina que sale por una sola
  conexión se habría bloqueado al sexto ingreso. Lo que queda: si desde una
  conexión se acumulan 30 fallos en 15 minutos, todos los de esa conexión
  esperan esos 15 minutos. En el uso normal no pasa; si pasa, es una señal
  de alguien probando contraseñas (RUNBOOK §3.7).
- **L2. Alertas por correo apagadas.** Llegan a la campana. Encender el
  correo es una decisión, por el tope de envíos de Gmail y por la ráfaga de
  la primera corrida (RUNBOOK §3.6).
- **L3. Lo que no se borra solo:**
  - la carpeta de Drive de un caso eliminado definitivamente, que se borra a
    mano;
  - cerrar las sesiones de un usuario, que no tiene botón en la aplicación.
- **L4. Deriva de migraciones.** Unos 30 objetos de la base no los crea
  ninguna migración. No afecta a producción; afecta a levantar una base
  desde cero. Está bloqueada por el acceso a Neon (`docs/ROADMAP.md` §Fase 3).
- **L5. Plataforma.**
  - El plan Hobby de Vercel limita cada operación a 60 segundos, y por eso
    los lotes grandes de documentos se parten (issue #3).
  - Hobby es para uso no comercial: hay que decidir el plan (P2).
- **L6. Centros.** Agregar un tercer centro exige desarrollo (manual de
  administrador §9). El membrete de cada centro se cambia en el código.

## Pendientes (⏳)

| #   | Qué                                                                                                                         | Quién                   |
| --- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| P1  | Revisión legal de los términos de uso y la política de privacidad, y de la ayuda del Poder; publicar la versión aprobada    | Dueño y abogada         |
| P2  | Plan de Vercel y de cada servicio; protección de ramas y administradores del repositorio; licencia del código               | Dueño                   |
| P3  | Variables de Production en Vercel: token de salud, secreto del cron, Upstash; Previews con inicio de sesión                 | Dueño                   |
| P4  | Acceso a Neon: credenciales, retención de respaldos, rama de ensayo; ensayo, release y prueba de restauración de producción | Dueño, luego desarrollo |
| P5  | Contactos, dueño de cada servicio después de la entrega y planes (RUNBOOK §0.3)                                             | Dueño                   |
| P6  | Los `⟨COMPLETAR⟩` del procedimiento ARCO, y el encargo de datos y el aviso a la SIC                                         | Centros y abogada       |
| P7  | Firmas y director de cada centro cargados y confirmados                                                                     | Dueño y centros         |
| P8  | Una decisión sobre el contenido histórico del repositorio público, antes de etiquetar la versión                            | Dueño                   |
| P9  | Acuerdo de mantenimiento: quién y con qué frecuencia hace las tareas periódicas (manual de administrador §8)                | Dueño                   |

Después de la 1.0.0 quedan, con issue abierto:

- #230: pendientes de la auditoría del 2026-10-27;
- #242: lo que quedó de la auditoría del 2026-12-03 y pide una decisión (tope de intentos por cuenta, correo resumen por operador, fechas de pago anteriores);
- #231: source maps de Sentry;
- #3: lotes grandes de documentos;
- #9: un error de cierre de sesión mal clasificado;
- #16: alerta del plazo de corrección del acuerdo;
- #7 y #17: infraestructura del CI y del entorno local.
