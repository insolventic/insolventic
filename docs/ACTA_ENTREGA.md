# Acta de entrega — INSOLVENTIC 1.0.0

> **Plantilla.** Este repositorio es público: la versión firmada, con
> nombres, documentos de identidad y firmas, se guarda fuera de él. Lo que
> está marcado `⟨COMPLETAR⟩` lo llena el dueño del proyecto al momento de la
> entrega. El estado de §4 y §5 está tomado de los
> [criterios de aceptación](./CRITERIOS_ACEPTACION.md) al 2026-12-04, y hay
> que actualizarlo el día de la firma.

## 1. Partes

|                                        | Nombre      | Cargo o papel          |
| -------------------------------------- | ----------- | ---------------------- |
| Entrega                                | ⟨COMPLETAR⟩ | Desarrollo del sistema |
| Recibe por Centro Armonía              | ⟨COMPLETAR⟩ | ⟨COMPLETAR⟩            |
| Recibe por Centro Constructores de Paz | ⟨COMPLETAR⟩ | ⟨COMPLETAR⟩            |

Lugar y fecha: ⟨COMPLETAR⟩.

## 2. Objeto

Entrega del sistema web INSOLVENTIC para la gestión de expedientes de
insolvencia de persona natural no comerciante, conciliación y acuerdos de
apoyo, en la versión que se identifica en §3, con su documentación y el
traspaso de los servicios en que funciona.

## 3. Versión entregada

| Qué                        | Valor                                      |
| -------------------------- | ------------------------------------------ |
| Versión                    | 1.0.0                                      |
| Commit                     | ⟨COMPLETAR: SHA del commit de la versión⟩  |
| Fecha del despliegue       | ⟨COMPLETAR⟩                                |
| Dirección de la aplicación | https://insolventic.vercel.app             |
| Repositorio                | https://github.com/insolventic/insolventic |
| Registro de cambios        | `CHANGELOG.md`, sección 1.0.0              |

## 4. Qué se entrega

**El sistema**, con los módulos que describe el manual de usuario:

- casos, con sus fases y audiencias;
- deudores, acreedores y apoderados;
- generación de documentos, con 65 plantillas;
- pagos, reportes, usuarios y roles;
- auditoría, notificaciones y papelera.

**La documentación**, en `docs/`:

| Documento                                                | Para quién                           |
| -------------------------------------------------------- | ------------------------------------ |
| `MANUAL_USUARIO.md`                                      | Quienes usan el sistema              |
| `MANUAL_ADMINISTRADOR.md`                                | Administradores del centro y técnico |
| `GUIA_SOPORTE.md`                                        | Quien atiende las consultas          |
| `RUNBOOK.md` y sus anexos                                | Administrador técnico                |
| `PROCEDIMIENTO_ARCO.md`                                  | Responsable de datos de cada centro  |
| `CRITERIOS_ACEPTACION.md`                                | Las partes de esta acta              |
| `ARQUITECTURA.md`, `DECISIONES.md`, `MAPA.md` y el resto | Quien mantenga el código             |

**Los servicios** del inventario del RUNBOOK §0.2. Por cada uno queda
anotado quién es el dueño después de la entrega:

| Servicio                          | Dueño después de la entrega | Plan        | Traspaso hecho |
| --------------------------------- | --------------------------- | ----------- | -------------- |
| GitHub                            | ⟨COMPLETAR⟩                 | ⟨COMPLETAR⟩ | ☐              |
| Vercel                            | ⟨COMPLETAR⟩                 | ⟨COMPLETAR⟩ | ☐              |
| Neon (base de datos)              | ⟨COMPLETAR⟩                 | ⟨COMPLETAR⟩ | ☐              |
| Google Cloud (API de Drive)       | ⟨COMPLETAR⟩                 | ⟨COMPLETAR⟩ | ☐              |
| Cuenta de Google (Drive y correo) | ⟨COMPLETAR⟩                 | ⟨COMPLETAR⟩ | ☐              |
| Upstash                           | ⟨COMPLETAR⟩                 | ⟨COMPLETAR⟩ | ☐              |
| Sentry                            | ⟨COMPLETAR⟩                 | ⟨COMPLETAR⟩ | ☐              |

Las credenciales se entregan por ⟨COMPLETAR: el medio acordado, por ejemplo
el gestor de contraseñas del centro⟩, nunca dentro de este documento.

## 5. Estado al momento de la entrega

**Verificado** (detalle y evidencia en los criterios de aceptación):

- **Funcionalidad:** casos, deudores, acreedores, documentos, Drive,
  audiencias, pagos, alertas en la campana, papelera, usuarios y roles,
  auditoría y aceptación de los términos.
- **Seguridad:**
  - aislamiento entre centros y permisos por acción;
  - límites para no escalar permisos;
  - firmas fuera del código;
  - escapado de los datos en los documentos;
  - redacción de datos personales en los errores.
- **Revisión independiente:** una revisión de seguridad independiente
  (2026-12-01), con sus hallazgos de código corregidos.
- **Controles del código:** cada cambio pasa lint, tipos, tests, build y
  E2E. La suite completa estaba en verde el 2026-12-05, con 271 suites y
  3731 tests, y el E2E con los tests contra Postgres también, sobre el
  mismo código.
- **Respaldo:** el procedimiento de restauración se probó sobre la base de
  preview: las 29 tablas restauradas son iguales al original.

**Pendiente a la fecha de esta plantilla** (criterios de aceptación,
«Pendientes»). Marcar lo que esté resuelto al firmar:

- ☐ P1. Revisión legal de los términos, la política y la ayuda del Poder, y
  publicación de la versión aprobada.
- ☐ P2. Plan de Vercel y de cada servicio, protección del repositorio y
  licencia.
- ☐ P3. Variables de Production en Vercel.
- ☐ P4. Ensayo, release y prueba de restauración con un respaldo de
  producción.
- ☐ P5. Contactos y dueños de cada servicio.
- ☐ P6. Procedimiento ARCO completo, encargo de datos y aviso a la SIC.
- ☐ P7. Firmas y director de cada centro confirmados.
- ☐ P8. Decisión sobre el contenido histórico del repositorio.
- ☐ P9. Acuerdo de mantenimiento.
- ☐ Verificación manual de los reportes con datos reales (criterio F8).

**Limitaciones conocidas que se aceptan** (criterios de aceptación, L1 a
L6). Se entregan documentadas y con su forma de manejarlas:

- **L1:** bloqueo de una conexión compartida tras 30 fallos de inicio de
  sesión en 15 minutos;
- **L2:** alertas por correo apagadas;
- **L3:** carpeta de Drive y cierre de sesiones a mano;
- **L4:** deriva de migraciones;
- **L5:** plan de Vercel;
- **L6:** un centro nuevo exige desarrollo.

Quedan para después de la 1.0.0, con issue abierto: #230, #231, #3, #9, #16,
#7 y #17.

## 6. Mantenimiento y soporte después de la entrega

| Qué                                                           | Acordado    |
| ------------------------------------------------------------- | ----------- |
| Quién da soporte de nivel 3 (técnico)                         | ⟨COMPLETAR⟩ |
| Por cuánto tiempo y con qué plazo de respuesta                | ⟨COMPLETAR⟩ |
| Quién hace las tareas periódicas (manual de administrador §8) | ⟨COMPLETAR⟩ |
| Cómo se piden y se priorizan los cambios                      | ⟨COMPLETAR⟩ |
| Propiedad del código y licencia                               | ⟨COMPLETAR⟩ |

## 7. Conformidad

Las partes declaran que recibieron el sistema, la documentación y los
servicios descritos, en el estado de §5, con las limitaciones y los
pendientes que ahí constan.

| Entrega     | Recibe por Centro Armonía | Recibe por Centro Constructores de Paz |
| ----------- | ------------------------- | -------------------------------------- |
| ⟨firma⟩     | ⟨firma⟩                   | ⟨firma⟩                                |
| ⟨COMPLETAR⟩ | ⟨COMPLETAR⟩               | ⟨COMPLETAR⟩                            |
