'use client';

import { useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { ChevronDown, ChevronUp, UserPlus } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { errorDeCampo, MensajeDeCampo } from './error-de-campo';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const TIPO_ID_OPTIONS = ['CC', 'CE', 'NIT', 'TI', 'PP', 'PEP'] as const;

export function ConciliationPartiesSection() {
  const form = useFormContext();
  const { register, setValue, watch } = form;
  // Obligatorios de conciliación (obligatorios-por-tipo.ts): el «*» lo exige
  // el esquema, aquí solo se muestra el error.
  const convocadoNombre = errorDeCampo(form, 'concConvocadoName');
  const convocadoId = errorDeCampo(form, 'concConvocadoId');
  const [showRepLegal, setShowRepLegal] = useState(false);
  const [showApoderadoConvocante, setShowApoderadoConvocante] = useState(false);
  const [showApoderadoConvocado, setShowApoderadoConvocado] = useState(false);

  return (
    <div className="space-y-6">
      {/* Solicitante — datos adicionales. C-2 (auditoría 2026-10-12):
          FECHA_NACIMIENTO_SOLICITANTE ya existía en schema.prisma y en Zod
          (concFechaNacimiento), y Solicitud de Audiencia de
          Conciliacion.html ya la imprime; faltaba el input. El resto de los
          datos del solicitante (nombre, id, dirección, correo, celular) no
          tiene fieldset propio a propósito: el convocante/solicitante ES el
          deudor por diseño y el mapper los deriva de ahí
          (`conciliacion.ts:163-171`) — agregar inputs duplicaría captura con
          el formulario del deudor. La fecha de nacimiento es la única
          excepción porque no hay una columna equivalente en Debtor. */}
      <fieldset className="rounded-lg border p-4">
        <legend className="px-2 text-sm font-semibold">
          Solicitante — Datos Adicionales
        </legend>
        <div className="max-w-xs">
          <Label htmlFor="concFechaNacimiento">Fecha de nacimiento</Label>
          {/* `type="text"`, no "date": la columna es `String?` y el mapper la
              imprime TAL CUAL (`conciliacion.ts`, sin `formatDate` ni
              parseo) — un `<input type="date">` guardaría "1990-03-15" y el
              documento saldría con esa fecha sin formato español. Mismo
              criterio que el resto de los campos `conc*` de texto libre. */}
          <Input
            id="concFechaNacimiento"
            {...register('concFechaNacimiento')}
            placeholder="Ej: 15 de marzo de 1990"
          />
        </div>
      </fieldset>

      {/* Convocado (contraparte) */}
      <fieldset className="rounded-lg border p-4">
        <legend className="px-2 text-sm font-semibold">
          Convocado (Contraparte)
        </legend>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <Label htmlFor="concConvocadoName">
              Nombre completo / Razón social *
            </Label>
            <Input
              id="concConvocadoName"
              {...register('concConvocadoName')}
              {...convocadoNombre.aria}
              aria-required="true"
              placeholder="Nombre del convocado"
            />
            <MensajeDeCampo
              error={convocadoNombre.error}
              id={convocadoNombre.idMensaje}
            />
          </div>
          <div>
            <Label>Tipo de identificación</Label>
            <Select
              value={watch('concConvocadoTipoId') || 'CC'}
              onValueChange={(v) => setValue('concConvocadoTipoId', v)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIPO_ID_OPTIONS.map((t) => (
                  <SelectItem key={t} value={t}>
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="concConvocadoId">Número de identificación *</Label>
            <Input
              id="concConvocadoId"
              {...register('concConvocadoId')}
              {...convocadoId.aria}
              aria-required="true"
              placeholder="Número"
            />
            <MensajeDeCampo
              error={convocadoId.error}
              id={convocadoId.idMensaje}
            />
          </div>
          <div>
            <Label>Dirección</Label>
            <Input
              {...register('concConvocadoDireccion')}
              placeholder="Dirección del convocado"
            />
          </div>
          <div>
            <Label>Ciudad</Label>
            <Input {...register('concConvocadoCiudad')} placeholder="Ciudad" />
          </div>
          <div>
            <Label>Correo electrónico</Label>
            <Input
              type="email"
              {...register('concConvocadoCorreo')}
              placeholder="correo@ejemplo.com"
            />
          </div>
          <div>
            <Label>Celular</Label>
            <Input {...register('concConvocadoCel')} placeholder="Teléfono" />
          </div>
        </div>
      </fieldset>

      {/* Representante Legal (optional) */}
      <button
        type="button"
        className="flex w-full items-center gap-2 text-sm font-medium text-blue-600 hover:text-blue-800"
        onClick={() => setShowRepLegal(!showRepLegal)}
      >
        <UserPlus className="h-4 w-4" />
        Representante Legal (opcional)
        {showRepLegal ? (
          <ChevronUp className="h-4 w-4" />
        ) : (
          <ChevronDown className="h-4 w-4" />
        )}
      </button>

      {showRepLegal && (
        <fieldset className="rounded-lg border border-blue-200 bg-blue-50/50 p-4">
          <legend className="px-2 text-sm font-semibold text-blue-700">
            Representante Legal
          </legend>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <Label>Nombre completo</Label>
              <Input
                {...register('concRepLegalName')}
                placeholder="Nombre del representante legal"
              />
            </div>
            <div>
              <Label>Tipo ID</Label>
              <Select
                value={watch('concRepLegalTipoId') || 'CC'}
                onValueChange={(v) => setValue('concRepLegalTipoId', v)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIPO_ID_OPTIONS.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Número ID</Label>
              <Input {...register('concRepLegalId')} placeholder="Número" />
            </div>
            <div>
              <Label>Dirección</Label>
              <Input {...register('concRepLegalDireccion')} />
            </div>
            <div>
              <Label>Ciudad</Label>
              <Input {...register('concRepLegalCiudad')} />
            </div>
            <div>
              <Label>Correo</Label>
              <Input type="email" {...register('concRepLegalCorreo')} />
            </div>
            <div>
              <Label>Celular</Label>
              <Input {...register('concRepLegalCel')} />
            </div>
          </div>
        </fieldset>
      )}

      {/* Apoderado Convocante (optional) */}
      <button
        type="button"
        className="flex w-full items-center gap-2 text-sm font-medium text-purple-600 hover:text-purple-800"
        onClick={() => setShowApoderadoConvocante(!showApoderadoConvocante)}
      >
        <UserPlus className="h-4 w-4" />
        Apoderado del Convocante (opcional)
        {showApoderadoConvocante ? (
          <ChevronUp className="h-4 w-4" />
        ) : (
          <ChevronDown className="h-4 w-4" />
        )}
      </button>

      {showApoderadoConvocante && (
        <fieldset className="rounded-lg border border-purple-200 bg-purple-50/50 p-4">
          <legend className="px-2 text-sm font-semibold text-purple-700">
            Apoderado del Convocante
          </legend>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <Label htmlFor="concApoderadoConvocanteName">
                Nombre completo
              </Label>
              <Input
                id="concApoderadoConvocanteName"
                {...register('concApoderadoConvocanteName')}
                placeholder="Dr(a). Nombre Completo"
              />
            </div>
            <div>
              <Label htmlFor="concApoderadoConvocanteTipoId">Tipo ID</Label>
              <Select
                value={watch('concApoderadoConvocanteTipoId') || 'CC'}
                onValueChange={(v) =>
                  setValue('concApoderadoConvocanteTipoId', v)
                }
              >
                <SelectTrigger id="concApoderadoConvocanteTipoId">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIPO_ID_OPTIONS.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="concApoderadoConvocanteId">Número ID</Label>
              <Input
                id="concApoderadoConvocanteId"
                {...register('concApoderadoConvocanteId')}
              />
            </div>
            <div>
              <Label htmlFor="concApoderadoConvocanteTP">
                Tarjeta Profesional
              </Label>
              <Input
                id="concApoderadoConvocanteTP"
                {...register('concApoderadoConvocanteTP')}
                placeholder="TP-XXXXXX"
              />
            </div>
            {/* C-2 (auditoría 2026-10-12): Dirección y Ciudad ya existían en
                schema.prisma y en Zod (createCaseFormSchema,
                updateCaseFormSchema), y Solicitud de Audiencia de
                Conciliacion.html ya las imprime
                (DIRECCION_APODERADO_CONVOCANTE, CIUDAD_APODERADO_CONVOCANTE).
                Faltaba el input, igual que los tres de Zoom. De paso se le
                agrega htmlFor/id al resto del fieldset: el sibling
                "Apoderado del Convocado" ya los tenía (`ConciliationPartiesSection`
                más abajo) y este se había quedado sin ellos — inconsistencia
                preexistente que tocaba arreglar para que los dos campos
                nuevos no fueran los únicos accesibles por su etiqueta. */}
            <div>
              <Label htmlFor="concApoderadoConvocanteDireccion">
                Dirección
              </Label>
              <Input
                id="concApoderadoConvocanteDireccion"
                {...register('concApoderadoConvocanteDireccion')}
                placeholder="Dirección del apoderado"
              />
            </div>
            <div>
              <Label htmlFor="concApoderadoConvocanteCiudad">Ciudad</Label>
              <Input
                id="concApoderadoConvocanteCiudad"
                {...register('concApoderadoConvocanteCiudad')}
                placeholder="Ciudad"
              />
            </div>
            <div>
              <Label htmlFor="concApoderadoConvocanteCorreo">Correo</Label>
              <Input
                id="concApoderadoConvocanteCorreo"
                type="email"
                {...register('concApoderadoConvocanteCorreo')}
              />
            </div>
            <div>
              <Label htmlFor="concApoderadoConvocanteCel">Celular</Label>
              <Input
                id="concApoderadoConvocanteCel"
                {...register('concApoderadoConvocanteCel')}
              />
            </div>
          </div>
        </fieldset>
      )}

      {/* Apoderado Convocado (optional) */}
      <button
        type="button"
        className="flex w-full items-center gap-2 text-sm font-medium text-purple-600 hover:text-purple-800"
        onClick={() => setShowApoderadoConvocado(!showApoderadoConvocado)}
      >
        <UserPlus className="h-4 w-4" />
        Apoderado del Convocado (opcional)
        {showApoderadoConvocado ? (
          <ChevronUp className="h-4 w-4" />
        ) : (
          <ChevronDown className="h-4 w-4" />
        )}
      </button>

      {showApoderadoConvocado && (
        <fieldset className="rounded-lg border border-purple-200 bg-purple-50/50 p-4">
          <legend className="px-2 text-sm font-semibold text-purple-700">
            Apoderado del Convocado
          </legend>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <Label htmlFor="concApoderadoConvocadoName">
                Nombre completo
              </Label>
              <Input
                id="concApoderadoConvocadoName"
                {...register('concApoderadoConvocadoName')}
                placeholder="Dr(a). Nombre Completo"
              />
            </div>
            <div>
              <Label htmlFor="concApoderadoConvocadoTipoId">Tipo ID</Label>
              <Select
                value={watch('concApoderadoConvocadoTipoId') || 'CC'}
                onValueChange={(v) =>
                  setValue('concApoderadoConvocadoTipoId', v)
                }
              >
                <SelectTrigger id="concApoderadoConvocadoTipoId">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIPO_ID_OPTIONS.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="concApoderadoConvocadoId">Número ID</Label>
              <Input
                id="concApoderadoConvocadoId"
                {...register('concApoderadoConvocadoId')}
              />
            </div>
            <div>
              <Label htmlFor="concApoderadoConvocadoTP">
                Tarjeta Profesional
              </Label>
              <Input
                id="concApoderadoConvocadoTP"
                {...register('concApoderadoConvocadoTP')}
                placeholder="TP-XXXXXX"
              />
            </div>
            <div>
              <Label htmlFor="concApoderadoConvocadoCorreo">Correo</Label>
              <Input
                id="concApoderadoConvocadoCorreo"
                type="email"
                {...register('concApoderadoConvocadoCorreo')}
              />
            </div>
            <div>
              <Label htmlFor="concApoderadoConvocadoCel">Celular</Label>
              <Input
                id="concApoderadoConvocadoCel"
                {...register('concApoderadoConvocadoCel')}
              />
            </div>
          </div>
        </fieldset>
      )}

      {/* Conciliadora asignada. Las tres columnas existían en la base y el
          mapper las lee (`conciliacion.ts`), pero no había campo: la cédula
          salía en blanco en 10 de las 12 plantillas de conciliación
          (revisión general 2026-12-05, 🟡-4). Nombre y tarjeta profesional
          vacíos toman los del operador asignado; la cédula no tiene de dónde
          salir (`User` no la guarda), por eso se escribe aquí. */}
      <fieldset className="rounded-lg border p-4">
        <legend className="px-2 text-sm font-semibold">
          Conciliadora asignada
        </legend>
        <p className="text-muted-foreground mb-3 text-xs">
          Si deja el nombre o la tarjeta profesional en blanco, los documentos
          usan los del operador asignado al caso.
        </p>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <Label htmlFor="concConciliadoraName">Nombre completo</Label>
            <Input
              id="concConciliadoraName"
              {...register('concConciliadoraName')}
              placeholder="El del operador asignado"
            />
          </div>
          <div>
            <Label htmlFor="concConciliadoraCC">Cédula</Label>
            <Input
              id="concConciliadoraCC"
              {...register('concConciliadoraCC')}
              placeholder="C.C."
            />
          </div>
          <div>
            <Label htmlFor="concConciliadoraTP">Tarjeta profesional</Label>
            <Input
              id="concConciliadoraTP"
              {...register('concConciliadoraTP')}
              placeholder="La del operador asignado"
            />
          </div>
        </div>
      </fieldset>
    </div>
  );
}
