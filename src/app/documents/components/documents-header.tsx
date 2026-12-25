'use client';

import { useTransition } from 'react';
import { Cloud, Loader2, Info } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { P } from '@/lib/permissions';
import {
  syncTemplatesWithGoogleDrive,
  syncDocumentsWithGoogleDrive,
} from '@/features/document/actions';

interface DocumentsHeaderProps {
  onShowPlaceholders: () => void;
  onTemplatesSynced: () => void;
  onDocumentsSynced: () => void;
}

export function DocumentsHeader({
  onShowPlaceholders,
  onTemplatesSynced,
  onDocumentsSynced,
}: Readonly<DocumentsHeaderProps>) {
  const { checkPermission } = useAuth();
  const canGenerateDocuments = checkPermission(P.GENERAR_DOCUMENTOS);
  const canViewDocuments = checkPermission(P.VER_DOCUMENTOS);
  const [isPending, startTransition] = useTransition();

  const handleSyncAll = () => {
    startTransition(async () => {
      const { success: templatesSuccess } =
        await syncTemplatesWithGoogleDrive();

      if (templatesSuccess) {
        onTemplatesSynced();
      } else {
        // Antes solo quedaba en la consola del navegador.
        toast.error('No se pudieron sincronizar las plantillas con Drive');
      }

      const { success: documentsSuccess, data: documentsData } =
        await syncDocumentsWithGoogleDrive();

      if (documentsSuccess) {
        // La sincronización lee Drive con un tope de tiempo: lo que no
        // alcanzó a leer queda para la próxima, que empieza por ahí.
        if (documentsData && documentsData.pendientes > 0) {
          toast.info('La sincronización con Drive quedó a medias', {
            description: `Faltan ${documentsData.pendientes} carpeta(s) por leer. Vuelve a sincronizar para terminar.`,
          });
        }
        onDocumentsSynced();
      } else {
        toast.error('No se pudieron sincronizar los documentos con Drive');
      }
    });
  };

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-foreground text-3xl font-bold">
          Gestión de Documentos
        </h1>
        <p className="text-muted-foreground">
          Administre documentos legales y sincronice plantillas desde Google
          Drive
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={handleSyncAll}
          disabled={!canGenerateDocuments || isPending}
        >
          {isPending ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Sincronizando...
            </>
          ) : (
            <>
              <Cloud className="mr-2 h-4 w-4" />
              Sincronizar con Drive
            </>
          )}
        </Button>
        <Button onClick={onShowPlaceholders} disabled={!canViewDocuments}>
          <Info className="mr-2 h-4 w-4" />
          Ver Placeholders
        </Button>
      </div>
    </div>
  );
}
