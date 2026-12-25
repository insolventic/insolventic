/**
 * @jest-environment jsdom
 */
/**
 * Gestión de Casos → "Documentos Generados": regenerar no duplica la lista.
 *
 * Regenerar deja la fila anterior enlazada a la nueva (`supersededById`). La
 * lista muestra cada documento una vez, con su revisión vigente, y las
 * anteriores debajo con su enlace.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';

jest.mock('sonner', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock('@/features/document/actions-generation', () => ({
  generateInitialDocuments: jest.fn(),
  generateAdmissionDocuments: jest.fn(),
  generateAgreementDocuments: jest.fn(),
  generateFailureDocuments: jest.fn(),
}));
jest.mock(
  '@/app/cases/components/case-details-dialog/pre-generation-form',
  () => ({ PreGenerationForm: () => null }),
);

import { DocumentsSection } from '@/app/cases/components/case-details-dialog/documents-section';

const doc = (
  id: string,
  name: string,
  uploadDate: string,
  supersededById: string | null = null,
) => ({
  id,
  name,
  type: 'generated',
  uploadDate: new Date(uploadDate),
  url: `https://drive.example/${id}`,
  caseId: 'case-1',
  isGenerated: true,
  supersededById,
});

const CASO = {
  id: 'case-1',
  caseNumber: 'INSOL-000001',
  phase: 'Inicial',
  driveFolderId: 'folder-v1',
  documents: [
    doc('sol-2', 'Solicitud de Insolvencia', '2026-12-05T15:00:00Z'),
    doc('sol-1', 'Solicitud de Insolvencia', '2026-11-20T15:00:00Z', 'sol-2'),
    doc('edicto', 'Edicto Emplazatorio', '2026-11-20T15:00:00Z'),
  ],
} as never;

describe('DocumentsSection — revisiones de un documento regenerado', () => {
  it('cuenta y lista cada documento una vez', () => {
    render(<DocumentsSection caseData={CASO} />);
    expect(screen.getByText('Documentos Generados (2)')).toBeInTheDocument();
    expect(screen.getAllByText('Solicitud de Insolvencia')).toHaveLength(1);
    expect(screen.getByText('2 documento(s)')).toBeInTheDocument();
  });

  it('las versiones anteriores quedan accesibles debajo de la vigente', () => {
    render(<DocumentsSection caseData={CASO} />);
    const resumen = screen.getByText('1 versión anterior');
    const lista = resumen.closest('details')!;
    expect(within(lista).getByText(/Generada el/)).toBeInTheDocument();
    expect(
      within(lista).getByRole('button', { name: 'Ver' }),
    ).toBeInTheDocument();
    // El documento que nunca se regeneró no tiene versiones anteriores.
    expect(screen.queryAllByText(/versi(ó|o)n(es)? anterior/)).toHaveLength(1);
  });
});
