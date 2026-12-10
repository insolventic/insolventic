-- Permiso nuevo "Cambiar fase de casos" (N-A1-14). Hasta ahora el cambio de
-- fase se controlaba con "Editar casos". Solo datos: no hay DDL.
--
-- Preserva el comportamiento: cada rol que hoy tiene "Editar casos" recibe
-- también "Cambiar fase de casos", en cada centro, incluidos los roles que
-- crearon los propios centros. Así nadie pierde acceso al desplegar, y desde
-- ahí cada centro decide qué roles conservan el permiso.
--
-- El Administrador lo recibe por la misma regla: sin él no podría asignar
-- roles que lo tengan, porque el control de escalada (#202) no deja dar
-- permisos que uno no tiene.
--
-- Idempotente (ON CONFLICT), mismo patrón que 20261109000000_case_papelera.
-- En una base vacía (sin centros) no inserta nada.
-- Rollback: borrar las filas de RolePermission de este permiso y la fila de
-- Permission; el código anterior no lo lee.

INSERT INTO "Permission" ("id", "name", "category", "createdAt", "updatedAt", "tenantId")
SELECT md5(t."id" || ':Cambiar fase de casos'),
       'Cambiar fase de casos',
       'Casos',
       NOW(),
       NOW(),
       t."id"
FROM "Tenant" t
ON CONFLICT ("name", "tenantId") DO NOTHING;

INSERT INTO "RolePermission" ("id", "roleId", "permissionId", "tenantId")
SELECT md5(rp."roleId" || ':' || nuevo."id"),
       rp."roleId",
       nuevo."id",
       rp."tenantId"
FROM "RolePermission" rp
JOIN "Permission" editar
  ON editar."id" = rp."permissionId"
 AND editar."name" = 'Editar casos'
JOIN "Permission" nuevo
  ON nuevo."tenantId" = rp."tenantId"
 AND nuevo."name" = 'Cambiar fase de casos'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
