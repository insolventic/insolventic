/**
 * Procedencia fija para los tests que mockean `prepareTemplate`: la Fase 1
 * real la devuelve siempre y las rutas de generación la registran con cada
 * documento (`emision.ts`).
 */
import type { ProcedenciaDeEmision } from '@/features/document/emision';

export const PROCEDENCIA_DE_PRUEBA: ProcedenciaDeEmision = {
  templateKey: 'solicitud-insolvencia',
  variantKey: '',
  templateVersion: '1.0.0',
  vigenciaFecha: '2026-01-15',
  templateContentSha256: 'a'.repeat(64),
  templatePresentationSha256: 'b'.repeat(64),
  datos: { json: '{"formato":1}', sha256: 'c'.repeat(64) },
};
