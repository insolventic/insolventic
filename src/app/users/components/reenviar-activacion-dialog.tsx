'use client';

import { Check, Copy, Loader2, MailWarning, Send } from 'lucide-react';
import { useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { reenviarEnlaceDeActivacion } from '@/features/user/actions';

import type { User } from '@/features/user/schemas';

interface ReenviarActivacionDialogProps
  extends React.ComponentProps<typeof Dialog> {
  user: User;
}

type Resultado = { enlace: string; correoEnviado: boolean; email: string };

/**
 * Genera un enlace de activación nuevo para una cuenta sin activar, lo envía
 * por correo y lo deja a la vista para copiarlo (`reenviarEnlaceDeActivacion`).
 * El enlace anterior deja de servir, por eso se confirma antes.
 */
export function ReenviarActivacionDialog({
  user,
  open,
  onOpenChange,
  ...props
}: Readonly<ReenviarActivacionDialogProps>) {
  const [isPending, startTransition] = useTransition();
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [copiado, setCopiado] = useState(false);

  // Cada apertura empieza limpia: el enlace de una vez anterior no se
  // vuelve a mostrar.
  useEffect(() => {
    if (open) {
      setResultado(null);
      setCopiado(false);
    }
  }, [open]);

  const generar = () => {
    startTransition(async () => {
      const { success, data, error } = await reenviarEnlaceDeActivacion(
        user.id,
      );
      if (success && data) {
        setResultado(data);
      } else {
        toast.error(error || 'No se pudo generar el enlace de activación');
      }
    });
  };

  const copiar = async () => {
    if (!resultado) return;
    try {
      await navigator.clipboard.writeText(resultado.enlace);
      setCopiado(true);
    } catch {
      toast.error(
        'No se pudo copiar. Seleccione el enlace y cópielo a mano (Ctrl+C).',
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} {...props}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Reenviar enlace de activación</DialogTitle>
          <DialogDescription>
            {user.name} todavía no activó su cuenta ({user.email}).
          </DialogDescription>
        </DialogHeader>

        {!resultado ? (
          <p className="text-sm">
            Se genera un enlace nuevo, válido por 48 horas, y se envía por
            correo. El enlace anterior deja de funcionar. También podrá copiarlo
            para hacérselo llegar por otro medio.
          </p>
        ) : (
          <div className="space-y-3">
            {resultado.correoEnviado ? (
              <p className="text-sm" role="status">
                Se envió el correo a {resultado.email}.
              </p>
            ) : (
              <p
                className="text-destructive flex items-start gap-2 text-sm"
                role="alert"
              >
                <MailWarning className="mt-0.5 h-4 w-4 shrink-0" />
                No se pudo enviar el correo. Copie el enlace y hágaselo llegar
                por otro medio.
              </p>
            )}
            <div className="space-y-1">
              <Label htmlFor="enlace-de-activacion">Enlace de activación</Label>
              <div className="flex gap-2">
                <Input
                  id="enlace-de-activacion"
                  readOnly
                  value={resultado.enlace}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={copiar}
                  aria-label="Copiar enlace de activación"
                >
                  {copiado ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">
                Quien tenga este enlace puede fijar la contraseña de la cuenta.
                Envíelo solo a {user.name}.
              </p>
            </div>
          </div>
        )}

        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              {resultado ? 'Cerrar' : 'Cancelar'}
            </Button>
          </DialogClose>
          {!resultado && (
            <Button type="button" onClick={generar} disabled={isPending}>
              {isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Send className="mr-2 h-4 w-4" />
              )}
              Generar y enviar
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
