'use client';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';

import type { CaseWithRelations } from '@/features/case/schemas';
import { tipoProcesoLabel } from '@/features/case/proceso-judicial-tipos';
import {
  audienciaVigente,
  formatearAudiencia,
  primeraAudiencia,
} from '@/features/calendar/audiencia';

interface LegalProcessSectionProps {
  caseData: CaseWithRelations;
}

export function LegalProcessSection({
  caseData,
}: Readonly<LegalProcessSectionProps>) {
  // Apoderado único (Sección XI): el primero de la lista es la fuente;
  // `attorney` (texto libre de la Página 1, ya sin input en el wizard)
  // queda como respaldo solo para expedientes anteriores a la Sección XI.
  const nombreApoderado =
    caseData?.apoderados?.[0]?.nombreCompleto || caseData?.attorney || 'N/A';

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Proceso Legal</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <p className="text-muted-foreground text-sm font-medium">
                Número de Juzgado
              </p>
              <p className="text-sm">{caseData?.courtNumber || 'N/A'}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-sm font-medium">
                Ciudad
              </p>
              <p className="text-sm">{caseData?.city || 'N/A'}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-sm font-medium">
                Tipo de Proceso
              </p>
              <p className="text-sm">{caseData?.processType || 'N/A'}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-sm font-medium">
                Demandante
              </p>
              <p className="text-sm">{caseData?.plaintiff || 'N/A'}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-sm font-medium">
                Número de Expediente
              </p>
              <p className="text-sm">{caseData?.judicialFileNumber || 'N/A'}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-sm font-medium">
                Abogado
              </p>
              <p className="text-sm">{nombreApoderado}</p>
            </div>
          </div>
          <Separator />
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <p className="text-muted-foreground text-sm font-medium">
                Fecha de Radicación
              </p>
              <p className="text-sm">
                {caseData?.filingDate
                  ? new Date(caseData.filingDate).toLocaleDateString('es-CO')
                  : 'N/A'}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground text-sm font-medium">
                Fecha de Admisión
              </p>
              <p className="text-sm">
                {caseData?.admissionDate
                  ? new Date(caseData.admissionDate).toLocaleDateString('es-CO')
                  : 'N/A'}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground text-sm font-medium">
                Audiencia Vigente
              </p>
              <p className="text-sm">
                {formatearAudiencia(audienciaVigente(caseData)) || 'N/A'}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground text-sm font-medium">
                Primera Audiencia
              </p>
              <p className="text-sm">
                {formatearAudiencia(
                  caseData?.firstHearingDate
                    ? primeraAudiencia(caseData)
                    : null,
                ) || 'N/A'}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground text-sm font-medium">
                Operador Designado
              </p>
              <p className="text-sm">{caseData?.designatedOperator || 'N/A'}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Procesos Judiciales */}
      {caseData?.legalProcesses && caseData.legalProcesses.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Procesos Judiciales en Contra</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {caseData.legalProcesses.map((process, index) => (
                <div key={index} className="rounded-lg border p-4">
                  <div className="mb-2">
                    <h4 className="font-medium">Proceso #{index + 1}</h4>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    {process.processType && (
                      <div>
                        <p className="text-muted-foreground text-xs font-medium">
                          Tipo de Proceso
                        </p>
                        {/* En "Otros" muestra el texto que escribió el usuario:
                            el valor crudo no dice nada. */}
                        <p>
                          {tipoProcesoLabel(
                            process.processType,
                            process.processTypeOther,
                          )}
                        </p>
                      </div>
                    )}
                    {process.plaintiff && (
                      <div>
                        <p className="text-muted-foreground text-xs font-medium">
                          Demandante
                        </p>
                        <p>{process.plaintiff}</p>
                      </div>
                    )}
                    {process.court && (
                      <div>
                        <p className="text-muted-foreground text-xs font-medium">
                          Juzgado actual
                        </p>
                        <p>{process.court}</p>
                      </div>
                    )}
                    {process.originCourt && (
                      <div>
                        <p className="text-muted-foreground text-xs font-medium">
                          Juzgado de origen
                        </p>
                        <p>{process.originCourt}</p>
                      </div>
                    )}
                    {process.courtEmail && (
                      <div>
                        <p className="text-muted-foreground text-xs font-medium">
                          Correo del Juzgado
                        </p>
                        <p className="break-all">{process.courtEmail}</p>
                      </div>
                    )}
                    {process.fileNumber && (
                      <div>
                        <p className="text-muted-foreground text-xs font-medium">
                          Expediente
                        </p>
                        <p>{process.fileNumber}</p>
                      </div>
                    )}
                    {process.precautionaryMeasure && (
                      <div className="col-span-2">
                        <p className="text-muted-foreground text-xs font-medium">
                          Medida Cautelar
                        </p>
                        <p>{process.precautionaryMeasure}</p>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
}
