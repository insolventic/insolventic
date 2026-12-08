-- Procedencia de los documentos generados y datos usados en cada emisión
-- (docs/DIAGNOSTICO_PLANTILLAS_EDITABLES.md §3.4 y §5, brechas P0).
--
-- Aditiva: columnas nuevas que aceptan NULL en "Document", una tabla nueva
-- ("document_data_snapshots") y sus índices y FKs. No borra ni renombra nada;
-- "Document"."templateId" se conserva aunque queda obsoleto para generados.
--
-- La única escritura sobre filas existentes es la marca LEGACY de los
-- documentos generados antes de este registro: se marcan como tales y no se
-- les infiere plantilla, versión ni datos.
--
-- Reversa (manual; Prisma no ejecuta migraciones hacia abajo):
--   ALTER TABLE "Document" DROP CONSTRAINT "Document_data_snapshot_id_fkey";
--   DROP TABLE "document_data_snapshots";
--   DROP INDEX "Document_current_key_key";
--   DROP INDEX "Document_caseId_template_key_idx";
--   ALTER TABLE "Document" DROP COLUMN "provenance", DROP COLUMN "template_key",
--     DROP COLUMN "variant_key", DROP COLUMN "template_version",
--     DROP COLUMN "template_content_sha256",
--     DROP COLUMN "template_presentation_sha256", DROP COLUMN "vigencia_fecha",
--     DROP COLUMN "release_sha", DROP COLUMN "output_sha256",
--     DROP COLUMN "output_format", DROP COLUMN "generated_by_id",
--     DROP COLUMN "generation_request_id", DROP COLUMN "data_snapshot_id",
--     DROP COLUMN "current_key";
-- y borrar la fila de esta migración en "_prisma_migrations". Se pierde la
-- procedencia registrada después de aplicarla.
--
-- El DDL es el que produce `prisma migrate diff` contra schema.prisma, para no
-- ampliar la deriva conocida entre migraciones y schema.

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "current_key" TEXT,
ADD COLUMN     "data_snapshot_id" TEXT,
ADD COLUMN     "generated_by_id" TEXT,
ADD COLUMN     "generation_request_id" TEXT,
ADD COLUMN     "output_format" TEXT,
ADD COLUMN     "output_sha256" TEXT,
ADD COLUMN     "provenance" TEXT,
ADD COLUMN     "release_sha" TEXT,
ADD COLUMN     "template_content_sha256" TEXT,
ADD COLUMN     "template_key" TEXT,
ADD COLUMN     "template_presentation_sha256" TEXT,
ADD COLUMN     "template_version" TEXT,
ADD COLUMN     "variant_key" TEXT,
ADD COLUMN     "vigencia_fecha" TEXT;

-- CreateTable
CREATE TABLE "document_data_snapshots" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_data_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "document_data_snapshots_tenantId_idx" ON "document_data_snapshots"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "document_data_snapshots_caseId_sha256_key" ON "document_data_snapshots"("caseId", "sha256");

-- CreateIndex
CREATE UNIQUE INDEX "Document_current_key_key" ON "Document"("current_key");

-- CreateIndex
CREATE INDEX "Document_caseId_template_key_idx" ON "Document"("caseId", "template_key");

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_data_snapshot_id_fkey" FOREIGN KEY ("data_snapshot_id") REFERENCES "document_data_snapshots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_data_snapshots" ADD CONSTRAINT "document_data_snapshots_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_data_snapshots" ADD CONSTRAINT "document_data_snapshots_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "Case"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: los generados que ya existen quedan marcados como LEGACY.
UPDATE "Document" SET "provenance" = 'LEGACY' WHERE "isGenerated" = true;
