'use client';

import { useState, useEffect, useRef, useTransition, useMemo } from 'react';
import { useForm, FormProvider } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, FlaskConical, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AlertTriangle } from 'lucide-react';
import {
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DialogBlindado,
  DialogContentBlindado,
  useCambiosSinGuardar,
  useIntentarCerrar,
} from '@/components/form-guard/dialogo-blindado';
import {
  AvisoBorrador,
  BotonDescartarBorrador,
} from '@/components/form-guard/aviso-borrador';
import { useBorradorFormulario } from '@/hooks/use-borrador-formulario';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { normalizeCausas } from '@/features/case/causas-insolvencia';

import { createCase } from '@/features/case/actions';
import { getAllCreditors } from '@/features/creditor/actions';
import { getAllDebtors, createDebtor } from '@/features/debtor/actions';
import { getAssignableOperators } from '@/features/user/actions';
import type { AssignableOperator } from '@/features/user/schemas';
import {
  createCaseFormSchema,
  type CreateCaseFormData,
  type DebtorOption,
} from '@/features/case/schemas';
import {
  validateIncomeExpenses,
  validatePaymentProposal,
  validateDocumentsComplete,
  caseHasAttorney,
  validateMinimaCuantia,
  smmlvYearForCase,
  type ValidationIssue,
} from '@/features/case/validation-rules';
import {
  EMPLOYER_FIELD,
  LIBRANZAS_FIELD,
  resolvePayerPrefill,
} from '@/features/case/libranza-prefill';

import { AssetsSection } from './create-case-dialog/assets-section';
import {
  CreateDebtorDialog,
  type QuickDebtorFormData,
  type ErrorAlCrearDeudor,
} from './create-case-dialog/create-debtor-dialog';
import { CreditorsDetailedSection } from './create-case-dialog/creditors-detailed-section';
import { DebtorSection } from './create-case-dialog/debtor-section';
import { DocumentsSection } from './create-case-dialog/documents-section';
import {
  avisarResultadoDeSubida,
  subirDocumentosDelCaso,
} from './create-case-dialog/subir-documentos';
import { CaseDetailsSection } from './create-case-dialog/case-details-section';
import { LegalProcessSection } from './create-case-dialog/legal-process-section';
import { ApplicantScopeSection } from './create-case-dialog/applicant-scope-section';
import { LibranzasSection } from './create-case-dialog/libranzas-section';
import { SuspendedServicesSection } from './create-case-dialog/suspended-services-section';
import { PaymentProposalSection } from './create-case-dialog/payment-proposal-section';
import { LegalFoundationsSection } from './create-case-dialog/legal-foundations-section';
import { NotificationsSection } from './create-case-dialog/notifications-section';
import { SignatureSection } from './create-case-dialog/signature-section';
// Formulario definitivo sections
import { ConyugeDefinitivoSection } from './create-case-dialog/conyuge-definitivo-section';
import { entradaGastosVacia } from '@/features/case/gastos-mensuales';
import { InfoLaboralSection } from './create-case-dialog/info-laboral-section';
import { CesacionPagosSection } from './create-case-dialog/cesacion-pagos-section';
import { DeclaracionesSection } from './create-case-dialog/declaraciones-section';
import { ApoderadoSection } from './create-case-dialog/apoderado-section';
// Conciliation sections
import { ConciliationPartiesSection } from './create-case-dialog/conciliation-parties-section';
import { ConciliationDetailsSection } from './create-case-dialog/conciliation-details-section';
// Support agreement sections
import { SupportAgreementPartiesSection } from './create-case-dialog/support-agreement-parties-section';
import { SupportAgreementDetailsSection } from './create-case-dialog/support-agreement-details-section';
import { parsearMonto } from '@/features/case/monto';
import { logger } from '@/lib/logger';

type CaseTypeChoice = 'INSOLVENCY' | 'CONCILIATION' | 'SUPPORT_AGREEMENT';

interface CreateCaseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCaseCreated?: () => void;
  /** Pre-selects the case type when the dialog opens. Defaults to INSOLVENCY. */
  initialType?: CaseTypeChoice;
}

const INSOLVENCY_TABS = [
  'debtor',
  'situation',
  'creditors',
  'assets',
  'proposal',
  'legal',
  'documents',
] as const;

const CONCILIATION_TABS = ['debtor', 'conc-parties', 'conc-details'] as const;

const SUPPORT_AGREEMENT_TABS = [
  'debtor',
  'apoyo-parties',
  'apoyo-details',
] as const;

const TAB_ORDER = INSOLVENCY_TABS; // backward compat for field mapping

// Mapping of field prefixes to their corresponding tab
const FIELD_TAB_MAP: Record<string, (typeof TAB_ORDER)[number]> = {
  debtorId: 'debtor',
  type: 'debtor',
  causes: 'debtor',
  applicantScope: 'debtor',
  monthlyIncome: 'debtor',
  monthlyExpenses: 'debtor',
  otherIncome: 'debtor',
  hasEmployerCertification: 'debtor',
  operatorId: 'debtor',
  phase: 'debtor',
  caseNumber: 'debtor',
  // Tab 2 – Situación
  conyuge: 'situation',
  sociedad: 'situation',
  deudor: 'situation',
  ingreso: 'situation',
  otrosIngresos: 'situation',
  totalIngresos: 'situation',
  ingresosVariables: 'situation',
  ingresosNo: 'situation',
  gastos: 'situation',
  totalGastos: 'situation',
  capacidadPago: 'situation',
  patrimonio: 'situation',
  pasivo: 'situation',
  cesacionPagos: 'situation',
  fechaCesacion: 'situation',
  numeroAcreedores: 'situation',
  porcentajePasivo: 'situation',
  obligacionesEnMora: 'situation',
  procesosEjecutivos: 'situation',
  legalProcesses: 'situation',
  hasLegalProcesses: 'situation',
  // Tab 3 – Acreedores
  debts: 'creditors',
  totalDebt: 'creditors',
  creditors: 'creditors',
  libranzas: 'creditors',
  suspendedServices: 'creditors',
  dependents: 'creditors',
  // Tab 4 – Bienes
  assets: 'assets',
  // Tab 5 – Propuesta
  gracePeriod: 'proposal',
  paymentInKind: 'proposal',
  assetSale: 'proposal',
  cashFlow: 'proposal',
  paymentTerm: 'proposal',
  monthlyPayment: 'proposal',
  variablePayment: 'proposal',
  extraordinaryPayment: 'proposal',
  capitalReduction: 'proposal',
  insurance: 'proposal',
  forgive: 'proposal',
  paymentOrder: 'proposal',
  hasClass: 'proposal',
  classPrivileges: 'proposal',
  thirdParty: 'proposal',
  guaranteeSubstitution: 'proposal',
  propuesta: 'proposal',
  // Tab 6 – Legal
  declaracion: 'legal',
  manifestacion: 'legal',
  autorizacion: 'legal',
  requestedFee: 'legal',
  legalFoundations: 'legal',
  notification: 'legal',
  applicantSignature: 'legal',
  apoderado: 'legal',
  existePoder: 'legal',
  spouse: 'legal',
  attorney: 'legal',
};

// Campos de conciliación y apoyo que pueden fallar la validación (las filas de
// los repetidores y las fechas reales). Sin esto `getTabForField` devolvía
// null: "Crear Caso" no llevaba a la pestaña ni marcaba su ícono, y el aviso
// no decía qué faltaba (revisión general 2026-12-05, 🟡-13).
const TYPE_FIELD_TAB_MAP: Record<string, string> = {
  concFechaSolicitud: 'conc-details',
  concFechaCitacion: 'conc-details',
  concFechaDesistimiento: 'conc-details',
  concMenoresAlimentos: 'conc-details',
  concMenoresUnion: 'conc-details',
  concClausulasAcuerdo: 'conc-details',
  concClausulasAdicionalesAlimentos: 'conc-details',
  concClausulasAdicionalesUnion: 'conc-details',
  concClausulasAdicionalesDisolucion: 'conc-details',
  apoyoClausulas: 'apoyo-details',
};

function getTabForField(fieldName: string): string | null {
  // Direct match
  if (fieldName in TYPE_FIELD_TAB_MAP) return TYPE_FIELD_TAB_MAP[fieldName];
  if (fieldName in FIELD_TAB_MAP) return FIELD_TAB_MAP[fieldName];
  // Prefix match (e.g. "debts.0.creditor" → "debts" → creditors)
  for (const prefix of Object.keys(FIELD_TAB_MAP)) {
    if (fieldName.startsWith(prefix)) return FIELD_TAB_MAP[prefix];
  }
  return null;
}

// Campos de primer nivel del formulario, para validar una pestaña con trigger().
const CASE_FORM_FIELDS = Object.keys(
  createCaseFormSchema.shape,
) as (keyof CreateCaseFormData)[];

// User-friendly error messages for common validation errors
const FRIENDLY_ERROR_MESSAGES: Record<string, string> = {
  debtorId: 'Debe seleccionar un deudor',
  type: 'Debe seleccionar el tipo de caso',
  operatorId: 'Debe asignar un operador',
  applicantScope: 'Debe seleccionar el ámbito de aplicación',
  debts: 'Revise la información de acreedores',
  assets: 'Revise la información de bienes',
  totalDebt: 'La deuda total es requerida',
  notificationAddress: 'Dirección de notificación requerida',
  notificationCity: 'Ciudad de notificación requerida',
  notificationEmail: 'Correo de notificación requerido',
  applicantSignatureName: 'Nombre del firmante requerido',
  applicantSignatureId: 'Identificación del firmante requerida',
  // Repetidores de conciliación y apoyo: el error llega por fila, sin mensaje
  // de primer nivel, así que sin estas entradas el aviso salía genérico.
  concMenoresAlimentos:
    'Menores (alimentos): cada registro agregado necesita el nombre',
  concMenoresUnion:
    'Menores (unión marital): cada registro agregado necesita el nombre',
  concClausulasAcuerdo:
    'Cláusulas del acuerdo: cada cláusula agregada necesita número y texto',
  concClausulasAdicionalesAlimentos:
    'Cláusulas adicionales de alimentos: cada una necesita número y texto',
  concClausulasAdicionalesUnion:
    'Cláusulas adicionales de unión marital: cada una necesita número y texto',
  concClausulasAdicionalesDisolucion:
    'Cláusulas adicionales de disolución: cada una necesita número y texto',
  apoyoClausulas:
    'Cláusulas del acuerdo: cada cláusula agregada necesita número y texto',
};

/**
 * Versión del borrador del alta de caso. Subirla cuando cambie la forma del
 * formulario de modo que un borrador viejo ya no se pueda restaurar.
 */
const VERSION_BORRADOR_CASO_NUEVO = 1;

/**
 * Diálogo de alta de caso: solo el contenedor (blindado contra cierres
 * accidentales). El formulario vive en `CreateCaseWizard`, que no depende del
 * diálogo y se puede montar en una página completa.
 */
export function CreateCaseDialog(props: Readonly<CreateCaseDialogProps>) {
  return (
    <DialogBlindado open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContentBlindado className="max-h-[90vh] overflow-y-auto sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>Crear Nuevo Caso</DialogTitle>
          <DialogDescription>
            Complete la información para crear un nuevo caso de insolvencia
          </DialogDescription>
        </DialogHeader>
        <CreateCaseWizard {...props} />
      </DialogContentBlindado>
    </DialogBlindado>
  );
}

/**
 * El asistente de alta de caso (las pestañas, el envío y las subidas), sin
 * contenedor. `onOpenChange(false)` es "terminé": el contenedor decide qué
 * significa (cerrar el diálogo, navegar…).
 */
export function CreateCaseWizard({
  open,
  onOpenChange,
  onCaseCreated,
  initialType = 'INSOLVENCY',
}: Readonly<CreateCaseDialogProps>) {
  const [dataLoading, setDataLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<string>(TAB_ORDER[0]);
  const [debtors, setDebtors] = useState<DebtorOption[]>([]);
  const [operators, setOperators] = useState<AssignableOperator[]>([]);
  const [selectedDebtorId, setSelectedDebtorId] = useState<string>('');
  const [selectedDebtor, setSelectedDebtor] = useState<DebtorOption | null>(
    null,
  );
  const [showCreateDebtorDialog, setShowCreateDebtorDialog] = useState(false);
  const [creatingDebtor, setCreatingDebtor] = useState(false);
  const documentsToUploadRef = useRef<
    Array<{ docName: string; docKey: string; files: File[] }>
  >([]);
  const [validationWarnings, setValidationWarnings] = useState<
    ValidationIssue[]
  >([]);

  const form = useForm({
    resolver: zodResolver(createCaseFormSchema),
    // Regla de producto: los errores se muestran solo después de una acción
    // del usuario. 'onTouched' valida un campo la primera vez que el usuario
    // sale de él (y desde ahí en cada cambio); el resto lo destapan
    // "Siguiente" (goToNextTab) y "Crear Caso" (handleSubmit). Nada valida al
    // montar.
    mode: 'onTouched',
    // El foco del primer error lo maneja el wizard (ver enfocarPrimerError).
    shouldFocusError: false,
    defaultValues: {
      debtorId: '',
      type: initialType,
      // Conciliation/support-agreement cases don't track a debt amount.
      totalDebt:
        initialType === 'CONCILIATION' || initialType === 'SUPPORT_AGREEMENT'
          ? '0'
          : '',
      creditors: 1,
      operatorId: '',
      causes: [],
      debts: [],
      assets: [],
      legalProcesses: [],
      apoderados: [],
      phase: 'Inicial',
      hearingDate: null,
      caseNumber: '',
      gastosMensuales: entradaGastosVacia(),
    },
  });

  const [isPending, startTransition] = useTransition();

  // Raíz del asistente: para volver arriba al cambiar de pestaña y para buscar
  // el primer campo con error, sin depender del contenedor.
  const raizRef = useRef<HTMLDivElement>(null);

  // Persistencia del formulario: borrador en el navegador y blindaje del
  // cierre. Los adjuntos no entran al borrador (solo sus nombres) pero sí
  // cuentan como cambios sin guardar.
  const [hayAdjuntos, setHayAdjuntos] = useState(false);
  const borrador = useBorradorFormulario({
    form,
    formulario: `caso-nuevo:${initialType}`,
    version: VERSION_BORRADOR_CASO_NUEVO,
    activo: open,
    extra: () => ({
      adjuntos: documentsToUploadRef.current.flatMap((d) =>
        d.files.map((f) => `${d.docName}: ${f.name}`),
      ),
    }),
  });
  useCambiosSinGuardar(form.formState.isDirty || hayAdjuntos);
  const intentarCerrar = useIntentarCerrar();

  // Dynamic tabs based on case type
  const watchedType = form.watch('type');
  const currentTabs: readonly string[] = useMemo(() => {
    if (watchedType === 'CONCILIATION') return CONCILIATION_TABS;
    if (watchedType === 'SUPPORT_AGREEMENT') return SUPPORT_AGREEMENT_TABS;
    return INSOLVENCY_TABS;
  }, [watchedType]);
  const lastTab = currentTabs[currentTabs.length - 1];

  // Determine which tabs have validation errors. Sin useMemo a propósito:
  // trigger() y la revalidación por campo mutan formState.errors en el mismo
  // objeto, así que un memo con [errors] se quedaba con el ícono viejo.
  const tabsWithErrors = new Set<string>();
  for (const key of Object.keys(form.formState.errors)) {
    const tab = getTabForField(key);
    if (tab) tabsWithErrors.add(tab);
  }

  const goToNextTab = () => {
    // "Siguiente" cuenta como intento de avanzar: destapa los errores de la
    // pestaña que se deja (mensajes + ícono), sin bloquear el avance — el
    // wizard deja moverse libremente entre pestañas y el bloqueo real sigue
    // siendo "Crear Caso". Sin toast: ese es solo para el envío.
    const camposDeLaPestana = CASE_FORM_FIELDS.filter(
      (campo) => getTabForField(campo) === activeTab,
    );
    if (camposDeLaPestana.length > 0) {
      void form.trigger(camposDeLaPestana);
    }

    const currentIndex = currentTabs.indexOf(activeTab);
    if (currentIndex < currentTabs.length - 1) {
      setActiveTab(currentTabs[currentIndex + 1]);
    }
  };

  // Scroll to top when tab changes
  useEffect(() => {
    raizRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [activeTab]);

  // Los documentos obligatorios faltantes se pintan en rojo solo después de
  // una acción: intentar "Crear Caso" (onInvalid / handleSubmit) o salir de
  // la pestaña "7. Documentos". Al entrar llevan una etiqueta neutra.
  const [mostrarDocumentosFaltantes, setMostrarDocumentosFaltantes] =
    useState(false);
  const pestanaAnteriorRef = useRef(activeTab);
  useEffect(() => {
    if (pestanaAnteriorRef.current === 'documents' && activeTab !== 'documents')
      setMostrarDocumentosFaltantes(true);
    pestanaAnteriorRef.current = activeTab;
  }, [activeTab]);

  // Tras un "Crear Caso" con errores, enfoca el primer campo con error de la
  // pestaña a la que onInvalid llevó al usuario. No se usa el shouldFocusError
  // de react-hook-form (apagado en useForm): las pestañas inactivas están
  // desmontadas al enviar, y varios campos (Select del deudor y del operador)
  // no registran ref. Se busca en el DOM ya renderizado de la pestaña activa
  // el primer control focusable marcado aria-invalid (FormControl lo pone).
  const [enfocarPrimerError, setEnfocarPrimerError] = useState(0);
  useEffect(() => {
    if (!enfocarPrimerError) return;
    const frame = requestAnimationFrame(() => {
      raizRef.current
        ?.querySelector<HTMLElement>(
          '[role="tabpanel"][data-state="active"] :is(input, button, select, textarea)[aria-invalid="true"]:not(:disabled)',
        )
        ?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [enfocarPrimerError]);

  useEffect(() => {
    if (open) {
      // First tab is always 'debtor' for any case type — keep INSOLVENCY tab key.
      setActiveTab(TAB_ORDER[0]);
      setMostrarDocumentosFaltantes(false);
      documentsToUploadRef.current = [];
      setHayAdjuntos(false);
      form.reset({
        debtorId: '',
        type: initialType,
        // Igual que en defaultValues: ni conciliación ni apoyo tienen pestaña
        // de acreedores, así que la deuda total no se puede calcular. Con ''
        // el acuerdo de apoyo exigía "La deuda total es requerida" sin campo
        // donde llenarla.
        totalDebt:
          initialType === 'CONCILIATION' || initialType === 'SUPPORT_AGREEMENT'
            ? '0'
            : '',
        creditors: 1,
        operatorId: '',
        causes: [],
        debts: [],
        assets: [],
        phase: 'Inicial',
        hearingDate: null,
        caseNumber: '',
        attorney: '',
        hasLegalProcesses: false,
        riskCenterCommunication: false,
        // Applicant scope and income
        applicantScope: [],
        // Ingresos y gastos son campos del DEUDOR: createCase los escribe en
        // su ficha, no en el caso. El asistente de alta no los muestra (solo
        // la edición, en IncomeSection), así que un valor por defecto acá se
        // enviaba siempre y pisaba la ficha con 0, '' o false al crear
        // cualquier caso. undefined = "no capturado": la ficha queda como
        // estaba (F6, auditoría 2026-10-27).
        monthlyIncome: undefined,
        monthlyExpenses: undefined,
        otherIncomeDescription: undefined,
        otherIncomeAmount: undefined,
        hasEmployerCertification: undefined,
        // Gastos mensuales: un valor vacío por concepto y "Otros" sin filas.
        gastosMensuales: entradaGastosVacia(),
        libranzas: [],
        suspendedServices: [],
        dependents: [],
        legalProcesses: [],
        apoderados: [],
        // Payment proposal
        gracePeriodRequested: false,
        gracePeriodMonths: undefined,
        paymentInKind: false,
        paymentInKindDescription: '',
        assetSaleAuthorized: false,
        assetSaleDescription: '',
        cashFlowPayment: false,
        paymentTermMonths: undefined,
        monthlyPaymentAmount: undefined,
        variablePayment: undefined,
        extraordinaryPayment: false,
        extraordinaryPaymentDate: '',
        capitalReduction: false,
        capitalReductionPercent: undefined,
        insuranceOffering: '',
        forgiveAccruedInterest: false,
        forgiveFutureInterest: false,
        paymentOrder: undefined,
        hasClassPrivileges: false,
        classPrivilegesDescription: '',
        thirdPartyPaymentAuth: false,
        guaranteeSubstitution: false,
        // Spouse (synced from conyuge definitivo)
        spouseName: '',
        spouseIdNumber: '',
        spouseAddress: '',
        spousePhone: '',
        spouseEmail: '',
        // Legal
        requestedFee: '25 SMLMV',
        legalFoundations: '',
        notificationAddress: '',
        notificationCity: '',
        notificationPhone: '',
        notificationEmail: '',
        applicantSignatureName: '',
        applicantSignatureId: '',
        applicantSignature: '',
      });

      const loadData = async () => {
        setDataLoading(true);
        try {
          const [debtorsResult, , operatorsResult] = await Promise.all([
            getAllDebtors(),
            getAllCreditors(),
            getAssignableOperators(),
          ]);

          // No se corta la carga si falla: antes un `return` aca dejaba el
          // dialogo sin deudores ademas de sin usuarios. El selector avisa
          // por su cuenta cuando la lista viene vacia.
          if (operatorsResult.success) {
            setOperators(operatorsResult.data ?? []);
          } else {
            toast.error(
              operatorsResult.error ?? 'Error al cargar los usuarios',
            );
          }
          setDebtors(
            debtorsResult.data?.map((debtor) => ({
              id: debtor.id,
              name: debtor.name,
              idNumber: debtor.idNumber,
              email: debtor.email,
              phone: debtor.phone,
              address: debtor.address,
              city: debtor.city,
              department: debtor.department,
              monthlyIncome: Number(debtor.monthlyIncome),
              monthlyExpenses: Number(debtor.monthlyExpenses ?? 0),
            })) || [],
          );
        } catch {
          toast.error('Error al cargar los datos');
        } finally {
          setDataLoading(false);
        }
      };
      void loadData();
    }
  }, [open, form, initialType]);

  useEffect(() => {
    if (!showCreateDebtorDialog && open) {
      const reloadDebtors = async () => {
        try {
          const debtorsResult = await getAllDebtors();
          setDebtors(
            debtorsResult.data?.map((debtor) => ({
              id: debtor.id,
              name: debtor.name,
              idNumber: debtor.idNumber,
              email: debtor.email,
              phone: debtor.phone,
              address: debtor.address,
              city: debtor.city,
              department: debtor.department,
              monthlyIncome: Number(debtor.monthlyIncome),
              monthlyExpenses: Number(debtor.monthlyExpenses ?? 0),
            })) || [],
          );
        } catch {}
      };
      void reloadDebtors();
    }
  }, [showCreateDebtorDialog, open]);

  useEffect(() => {
    if (selectedDebtorId && debtors.length > 0) {
      const debtor = debtors.find((d) => d.id === selectedDebtorId);
      if (debtor) {
        setSelectedDebtor(debtor);
        form.setValue('debtorId', selectedDebtorId);
      }
    }
  }, [selectedDebtorId, debtors, form]);

  const handleCauseChange = (causa: string) => {
    // Se normaliza la lista entera, no solo la causa tocada: un expediente
    // guardado antes de la unificacion trae etiquetas, y tocar una casilla lo
    // deja con valores canonicos en vez de mezclar las dos formas.
    const actuales = normalizeCausas(form.getValues('causes') ?? []);
    const nuevas = actuales.includes(causa)
      ? actuales.filter((c) => c !== causa)
      : [...actuales, causa];
    form.setValue('causes', nuevas);
  };

  // Validate coherence and set warnings
  const validateCoherence = () => {
    const formData = form.getValues();
    const warnings: ValidationIssue[] = [];

    // Validate income vs expenses
    const incomeWarnings = validateIncomeExpenses(
      typeof formData.monthlyIncome === 'number'
        ? formData.monthlyIncome
        : undefined,
      typeof formData.monthlyExpenses === 'number'
        ? formData.monthlyExpenses
        : undefined,
    );
    warnings.push(...incomeWarnings.filter((w) => w.type === 'warning'));

    // Validate payment proposal
    const proposalWarnings = validatePaymentProposal(formData);
    warnings.push(...proposalWarnings.filter((w) => w.type === 'warning'));

    // Validate mínima cuantía → abogado obligatorio. Llama a la MISMA función
    // que corre en el servidor (`validateMinimaCuantia`, la que usa
    // `validateCaseBusinessRules`), para que cliente y servidor no puedan
    // divergir: antes el umbral estaba reimplementado acá sobre `SMMLV_2025`,
    // así que el wizard avisaba a partir de $56.940.000 y el servidor recién
    // cortaba en $70.036.200.
    //
    // El año sale de `smmlvYearForCase`, la misma regla que aplica el
    // servidor. Acá se la llama SIN fecha de radicación a propósito: el alta no
    // la pide —la radica el centro, no el deudor, y su lugar es la pantalla del
    // operador (ver `tests/unit/cases/filing-date-ownership.test.ts`)—, así que
    // la regla cae a la fecha de creación del expediente, que para un caso que
    // se está creando es hoy. Es exactamente lo que resolverá `createCase`.
    //
    // Las incidencias se muestran como advertencia aunque la función las emita
    // como error: en el wizard este panel es informativo y no bloquea, y quien
    // corta de verdad es el servidor. El texto, el umbral y la condición son
    // los mismos en los dos lados.
    const totalDebt = parsearMonto(formData.totalDebt) || 0;
    const hasAttorney = caseHasAttorney(formData);
    const smmlvYear = smmlvYearForCase({});
    warnings.push(
      ...validateMinimaCuantia(totalDebt, hasAttorney, smmlvYear).map(
        (issue) => ({ ...issue, type: 'warning' as const }),
      ),
    );

    setValidationWarnings(warnings);
  };

  // Cuántas libranzas había en la pasada anterior de la suscripción. Permite
  // distinguir "se agregó una fila" de "se editó una que ya estaba": el prefill
  // del pagador solo debe actuar en el primer caso (ver abajo).
  const libranzasCountRef = useRef(0);

  // Watch form changes to update warnings + auto-calculate totalDebt and credit fields
  useEffect(() => {
    const subscription = form.watch((value, { name }) => {
      validateCoherence();

      // Un campo que ya muestra error se revalida al cambiar, venga el cambio
      // de donde venga. 'onTouched' solo revalida los campos que el usuario
      // tocó (blur): el deudor (setValue), el operador (Select, sin blur) y la
      // deuda total (calculada) se quedaban con el error de "Siguiente"
      // aunque ya estuvieran bien.
      if (name && form.getFieldState(name).invalid) {
        void form.trigger(name);
      }

      // Prefill del pagador de libranza con el empleador de la Sección III.
      // La regla (cuándo actuar y sobre qué filas) vive en libranza-prefill.ts;
      // acá solo se aplica. shouldDirty:false → sigue siendo una sugerencia, no
      // un campo derivado: el usuario la sobrescribe y nada se la vuelve a pisar.
      if (name === EMPLOYER_FIELD || name?.startsWith(LIBRANZAS_FIELD)) {
        const { indices, value, nextCount } = resolvePayerPrefill({
          changedField: name,
          employerName: form.getValues(EMPLOYER_FIELD),
          libranzas: form.getValues('libranzas') ?? [],
          previousCount: libranzasCountRef.current,
        });
        libranzasCountRef.current = nextCount;

        for (const index of indices) {
          form.setValue(`libranzas.${index}.payerName`, value, {
            shouldDirty: false,
          });
        }
      }

      // Auto-calculate totalDebt and credit fields when debts change
      if (name?.startsWith('debts') || name === 'debts') {
        const debts = form.getValues('debts') || [];
        let totalCapital = 0;
        let totalInterest = 0;

        debts.forEach((debt: Record<string, unknown>, index: number) => {
          const capital = parsearMonto(debt?.capitalAmount) || 0;
          const interest = parsearMonto(debt?.interestAmount) || 0;
          totalCapital += capital;
          totalInterest += interest;

          // Auto-classify credit based on debt type
          const debtType = String(debt?.type || '');
          let classification = '';
          let creditorClass = '';
          if (debtType === 'HIPOTECARIA') {
            classification = 'Crédito Garantizado';
            creditorClass = 'Tercera';
          } else if (debtType === 'VEHICULAR') {
            classification = 'Crédito Garantizado';
            creditorClass = 'Tercera';
          } else if (
            debtType === 'TARJETA_CREDITO' ||
            debtType === 'PERSONAL' ||
            debtType === 'OTRA'
          ) {
            classification = 'Crédito Quirografario';
            creditorClass = 'Quinta';
          }
          if (classification && debt?.creditClassification !== classification) {
            form.setValue(
              `debts.${index}.creditClassification`,
              classification,
              { shouldDirty: false },
            );
          }
          if (creditorClass && debt?.creditorClass !== creditorClass) {
            form.setValue(`debts.${index}.creditorClass`, creditorClass, {
              shouldDirty: false,
            });
          }
        });

        // Auto-calculate percentageOfTotal for each debt
        const totalDebt = totalCapital + totalInterest;
        debts.forEach((debt: Record<string, unknown>, index: number) => {
          const capital = parsearMonto(debt?.capitalAmount) || 0;
          const interest = parsearMonto(debt?.interestAmount) || 0;
          const debtTotal = capital + interest;
          const percentage =
            totalDebt > 0 ? ((debtTotal / totalDebt) * 100).toFixed(2) : '0';
          if (debt?.percentageOfTotal !== percentage) {
            form.setValue(`debts.${index}.percentageOfTotal`, percentage, {
              shouldDirty: false,
            });
          }
        });

        // Update totalDebt
        const currentTotal = form.getValues('totalDebt');
        const newTotal = String(totalDebt);
        if (currentTotal !== newTotal) {
          form.setValue('totalDebt', newTotal, { shouldDirty: false });
        }
      }
    });
    return () => subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Handler called when react-hook-form validation FAILS (zodResolver errors)
  const onInvalid = (errors: Record<string, unknown>) => {
    // Que falten campos es lo esperado en un formulario largo, no un fallo:
    // va en `debug` (no llega a Sentry), y solo con los nombres de los campos.
    logger.debug('Create case validation failed', {
      action: 'create-case-validation',
      campos: Object.keys(errors),
    });

    // Collect user-friendly error messages
    const errorMessages: string[] = [];
    for (const [key, value] of Object.entries(errors)) {
      const friendly = FRIENDLY_ERROR_MESSAGES[key];
      if (friendly) {
        errorMessages.push(friendly);
      } else {
        const err = value as { message?: string };
        if (err?.message) {
          errorMessages.push(err.message);
        }
      }
    }

    // "Crear Caso" bloquea: lleva a la primera pestaña con error del wizard
    // actual (no de la lista de Insolvencia: conciliación y apoyo tienen
    // otras pestañas) y enfoca su primer campo con error (efecto de abajo).
    const errorKeys = Object.keys(errors);
    const primeraPestanaConError = currentTabs.find((tabId) =>
      errorKeys.some((key) => getTabForField(key) === tabId),
    );
    if (primeraPestanaConError) setActiveTab(primeraPestanaConError);
    setEnfocarPrimerError((n) => n + 1);
    setMostrarDocumentosFaltantes(true);

    if (errorMessages.length > 0) {
      toast.error('Campos incompletos', {
        description: errorMessages.slice(0, 4).join(' • '),
        duration: 8000,
      });
    } else {
      toast.error(
        'Por favor complete todos los campos requeridos antes de crear el caso.',
      );
    }
  };

  const handleSubmit = async (data: CreateCaseFormData) => {
    // Validate required documents before proceeding
    const uploadedDocKeys = documentsToUploadRef.current.map((d) => d.docKey);
    const docValidation = validateDocumentsComplete(uploadedDocKeys, data);
    if (!docValidation.isValid) {
      const missing = docValidation.missingDocuments
        .map((d) => d.name)
        .join(', ');
      toast.error('Documentos obligatorios faltantes', {
        description: missing,
        duration: 8000,
      });
      // Navigate to documents tab
      setActiveTab('documents');
      setMostrarDocumentosFaltantes(true);
      return;
    }

    // Count creditors from debts array
    const creditorsCount = data.debts?.length ?? 0;

    // --- SYNC: Cónyuge definitivo → legacy spouse fields ---
    const syncedSpouseName =
      [
        data.conyugePrimerNombre,
        data.conyugeSegundoNombre,
        data.conyugePrimerApellido,
        data.conyugeSegundoApellido,
      ]
        .filter(Boolean)
        .join(' ') ||
      data.spouseName ||
      '';

    // --- SYNC: Ingresos Tab 9 → legacy Tab 6 (si no fueron llenados en Tab 6) ---
    // `??` y no `||`: un 0 escrito a mano es un dato ("no tiene ingresos"),
    // y sin dato en ninguna de las dos pestañas se manda undefined, que deja
    // la ficha del deudor como estaba en vez de ponerle 0 (F6).
    const syncedIncome = data.ingresoPrincipalMensual ?? data.monthlyIncome;
    // El gasto del deudor lo fija el servidor con el total que él mismo
    // calcula a partir de `gastosMensuales`; esto es solo el respaldo para un
    // caso que no cargó ningún gasto, y sin dato no toca la ficha.
    const syncedExpenses = data.monthlyExpenses;

    // Send ALL form data to the server action, including arrays and formulario definitivo fields.
    // Spread validated data first, then override computed fields + synced values.
    const submitData = {
      ...data,
      creditors: creditorsCount,
      phase: data.phase ?? undefined,
      // Sync spouse legacy from definitivo
      spouseName: syncedSpouseName,
      spouseIdNumber: data.conyugeIdentificacion || data.spouseIdNumber || '',
      spouseAddress: data.spouseAddress || '',
      spousePhone: data.conyugeTelefono || data.spousePhone || '',
      spouseEmail: data.conyugeCorreo || data.spouseEmail || '',
      // Sync cónyuge nombre completo
      conyugeNombreCompleto:
        syncedSpouseName || data.conyugeNombreCompleto || '',
      // Sync income
      monthlyIncome: syncedIncome,
      monthlyExpenses: syncedExpenses,
    };

    startTransition(async () => {
      const { success, data: result, error } = await createCase(submitData);

      if (success && result) {
        // Upload files BEFORE closing dialog so File objects remain valid
        if (result.id && documentsToUploadRef.current.length > 0) {
          avisarResultadoDeSubida(
            'Caso creado',
            await subirDocumentosDelCaso(
              result.id,
              documentsToUploadRef.current,
            ),
          );
        } else {
          toast.success('Caso creado exitosamente');
        }

        // Clear ref, reset form, and close dialog AFTER upload completes
        documentsToUploadRef.current = [];
        borrador.limpiar();
        form.reset();
        onOpenChange(false);
        onCaseCreated?.();
      } else {
        // Map server errors to clear, user-friendly messages
        const errorMessage = error ?? 'Error al crear el caso';
        const errorMap: Array<{ match: string; msg: string }> = [
          {
            match: 'required',
            msg: 'Por favor complete todos los campos requeridos.',
          },
          {
            match: 'requerido',
            msg: 'Por favor complete todos los campos requeridos.',
          },
          {
            match: 'Deudor no encontrado',
            msg: 'El deudor seleccionado no existe. Seleccione otro.',
          },
          {
            match: 'Unknown argument',
            msg: 'Error en los datos enviados. Verifique todos los campos.',
          },
          {
            match: 'Unique constraint',
            msg: 'Ya existe un caso con estos datos. Verifique la cédula o radicado.',
          },
          {
            match: 'duplicate',
            msg: 'Ya existe un registro duplicado. Verifique los datos ingresados.',
          },
          {
            match: 'ECONNREFUSED',
            msg: 'No se pudo conectar con el servidor. Intente de nuevo en unos segundos.',
          },
          {
            match: 'timeout',
            msg: 'La operación tardó demasiado. Intente de nuevo.',
          },
          {
            match: 'Permission',
            msg: 'No tiene permisos para crear casos. Contacte al administrador.',
          },
        ];

        const mapped = errorMap.find((e) =>
          errorMessage.toLowerCase().includes(e.match.toLowerCase()),
        );
        toast.error(mapped?.msg ?? errorMessage, { duration: 8000 });
      }
    });
  };

  const handleCreateDebtor = async (
    data: QuickDebtorFormData,
  ): Promise<ErrorAlCrearDeudor | null> => {
    setCreatingDebtor(true);
    try {
      const {
        success,
        data: result,
        error,
        fieldErrors,
      } = await createDebtor({
        name: data.name,
        idNumber: data.idNumber,
        email: data.email,
        phone: data.phone,
        address: data.address ?? '',
        city: data.city ?? 'Bogotá',
        department: data.department ?? 'Cundinamarca',
        monthlyIncome: 0,
        monthlyExpenses: 0,
        idType: 'CC',
        occupation: 'Empleado',
        birthDate: undefined,
        dependents: 0,
        maritalStatus: 'SOLTERO',
        educationLevel: 'UNIVERSITARIO',
        emergencyContact: '',
        emergencyPhone: '',
        bankAccount: '',
        bankName: '',
        accountType: 'AHORROS',
        description: '',
      });

      if (!success || error) {
        return { error: error ?? 'Error al crear el deudor', fieldErrors };
      }

      toast.success('Deudor creado exitosamente');
      setShowCreateDebtorDialog(false);
      const debtorsResult = await getAllDebtors();
      setDebtors(
        debtorsResult.data?.map((debtor) => ({
          id: debtor.id,
          name: debtor.name,
          idNumber: debtor.idNumber,
          email: debtor.email,
          phone: debtor.phone,
          address: debtor.address,
          city: debtor.city,
          department: debtor.department,
          monthlyIncome: Number(debtor.monthlyIncome),
          monthlyExpenses: Number(debtor.monthlyExpenses ?? 0),
        })) || [],
      );
      if (result?.id) {
        setSelectedDebtorId(result.id);
      }
      return null;
    } catch {
      return {
        error: 'Error inesperado al crear el deudor. Intente de nuevo.',
      };
    } finally {
      setCreatingDebtor(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setSelectedDebtorId('');
      setSelectedDebtor(null);
    }
  }, [open]);

  // Function to fill form with test data (only in development)
  const fillTestData = () => {
    // Select first debtor if available
    if (debtors.length > 0) {
      const firstDebtor = debtors[0];
      setSelectedDebtorId(firstDebtor.id);
      setSelectedDebtor(firstDebtor);
      form.setValue('debtorId', firstDebtor.id);
    }

    // Fill all form fields with test data
    form.setValue('type', 'INSOLVENCY');
    // totalDebt se calcula automáticamente de los acreedores
    form.setValue('causes', [
      'SOBREENDEUDAMIENTO',
      'PERDIDA_EMPLEO',
      'DISMINUCION_INGRESOS',
    ]);
    form.setValue('phase', 'Inicial');
    form.setValue('attorney', 'Dr. Juan Pérez');
    form.setValue('hasLegalProcesses', true);

    // Applicant scope
    form.setValue('applicantScope', ['PERSONA_NATURAL_NO_COMERCIANTE']);

    // Income
    form.setValue('monthlyIncome', 3500000);
    form.setValue('monthlyExpenses', 2800000);
    form.setValue('otherIncomeDescription', 'Arriendos');
    form.setValue('otherIncomeAmount', 500000);
    form.setValue('hasEmployerCertification', true);

    // Debts
    form.setValue('debts', [
      {
        creditor: 'Banco ABC',
        type: 'CREDIT_CARD',
        interestRate: '28.5',
        creditorAddress: 'Calle 100 #15-20',
        creditorCity: 'Bogotá',
        creditorEmail: 'cobranzas@bancoabc.com',
        capitalAmount: '15000000',
        interestAmount: '3500000',
        isDeferred: false,
        documentType: 'Pagaré',
        grantDate: '2022-01-15',
        dueDate: '2024-01-15',
        creditClassification: 'Consumo',
        hasActiveLibranza: false,
        creditorClass: 'Quirografario',
        percentageOfTotal: '33',
        daysOverdue: 180,
        coDebtorName: '',
        coDebtorCity: '',
        coDebtorAddress: '',
        coDebtorPhone: '',
        coDebtorEmail: '',
      },
      {
        creditor: 'Financiera XYZ',
        type: 'PERSONAL_LOAN',
        interestRate: '24.0',
        creditorAddress: 'Av. El Dorado #68-51',
        creditorCity: 'Bogotá',
        creditorEmail: 'cartera@financieraxyz.com',
        capitalAmount: '20000000',
        interestAmount: '5000000',
        isDeferred: false,
        documentType: 'Contrato de mutuo',
        grantDate: '2021-06-01',
        dueDate: '2023-06-01',
        creditClassification: 'Consumo',
        hasActiveLibranza: true,
        creditorClass: 'Quirografario',
        percentageOfTotal: '44',
        daysOverdue: 240,
        coDebtorName: 'Pedro López',
        coDebtorCity: 'Medellín',
        coDebtorAddress: 'Cra 45 #30-12',
        coDebtorPhone: '3109876543',
        coDebtorEmail: 'pedro.lopez@ejemplo.com',
      },
    ]);

    // Assets
    form.setValue('assets', [
      {
        name: 'Apartamento',
        type: 'INMUEBLE',
        value: '180000000',
        description: 'Apartamento en conjunto residencial',
        propertyType: 'Apartamento',
        address: 'Calle 127 #20-45 Apto 302',
        registrationNumber: '50N-12345678',
        encumbrance: 'Hipoteca Banco Popular',
        affectation: 'Ninguna',
        precautionaryMeasure: 'Ninguna',
        proofDocument: 'Escritura pública',
        isFamilyHome: true,
        isInalienablePatrimony: false,
      },
      {
        name: 'Vehículo Mazda CX-5',
        type: 'VEHICULO',
        value: '35000000',
        description: 'Automóvil particular',
        brand: 'Mazda',
        model: 'CX-5 2020',
        condition: 'Bueno',
        licensePlate: 'ABC123',
        transitAuthority: 'Secretaría de Movilidad Bogotá',
        guaranteeInFavorOf: 'Banco de Occidente',
        guaranteeAmount: '25000000',
      },
    ]);

    // Libranzas
    form.setValue('libranzas', [
      {
        payerName: 'Empresa ABC S.A.S',
        payerAddress: 'Zona Industrial Calle 13 #65-10',
        payerEmail: 'nomina@empresaabc.com',
        payerPhone: '6012345678',
        deductedAmount: '800000',
        productAndCreditor: 'Crédito libre inversión - Financiera XYZ',
      },
    ]);

    // Suspended services
    form.setValue('suspendedServices', [
      {
        creditorName: 'ETB',
        address: 'Calle 72 #10-25',
        email: 'servicio@etb.com',
        phone: '6017777777',
        amountOwed: '450000',
        suspendedProduct: 'Internet y telefonía',
      },
    ]);

    // Dependents
    form.setValue('dependents', [
      { name: 'María Sofía Rodríguez', age: 12, relationship: 'Hija' },
      { name: 'Carlos Andrés Rodríguez', age: 8, relationship: 'Hijo' },
    ]);

    // Legal processes
    form.setValue('legalProcesses', [
      {
        processType: 'EJECUTIVO',
        processTypeOther: '',
        plaintiff: 'Banco XYZ',
        court: 'Juzgado 15 Civil del Circuito',
        originCourt: 'Juzgado 3 Civil Municipal de Bogotá',
        courtEmail: 'j15cctobogota@cendoj.ramajudicial.gov.co',
        fileNumber: '2024-00123-00',
        precautionaryMeasure: 'Embargo de salarios',
      },
    ]);

    // Payment proposal
    form.setValue('gracePeriodRequested', true);
    form.setValue('gracePeriodMonths', 6);
    form.setValue('paymentInKind', false);
    form.setValue('assetSaleAuthorized', false);
    form.setValue('cashFlowPayment', true);
    form.setValue('paymentTermMonths', 60);
    form.setValue('monthlyPaymentAmount', 850000);
    form.setValue('extraordinaryPayment', true);
    form.setValue('extraordinaryPaymentDate', 'Diciembre de cada año');
    form.setValue('capitalReduction', true);
    form.setValue('capitalReductionPercent', 15);
    form.setValue('forgiveAccruedInterest', true);
    form.setValue('forgiveFutureInterest', true);
    form.setValue('paymentOrder', {
      primera: 'Gastos de administración',
      segunda: 'Créditos laborales',
      tercera: 'Créditos con garantía real',
      cuarta: 'Créditos fiscales',
      quinta: 'Créditos quirografarios',
    });
    form.setValue('hasClassPrivileges', false);
    form.setValue('thirdPartyPaymentAuth', false);
    form.setValue('guaranteeSubstitution', false);

    // Legal foundations
    form.setValue('requestedFee', '2 SMLMV');
    form.setValue(
      'legalFoundations',
      'Ley 1564 de 2012, Código General del Proceso. Ley 1116 de 2006. Decreto 2677 de 2012.',
    );

    // Notifications
    form.setValue('notificationAddress', 'Calle 127 #20-45 Apto 302');
    form.setValue('notificationCity', 'Bogotá D.C.');
    form.setValue('notificationPhone', '3101234567');
    form.setValue('notificationEmail', 'juanrodriguez@email.com');

    // Signature
    form.setValue('applicantSignatureName', 'Juan Carlos Rodríguez');
    form.setValue('applicantSignatureId', '1234567890');

    // =======================================
    // Tab 2: Situación — Cónyuge + Info laboral + Cesación
    // =======================================

    // Cónyuge Definitivo
    form.setValue('conyugeTipoIdentificacion', 'CC');
    form.setValue('conyugeIdentificacion', '52987654');
    form.setValue('conyugePrimerNombre', 'Ana');
    form.setValue('conyugeSegundoNombre', 'María');
    form.setValue('conyugePrimerApellido', 'López');
    form.setValue('conyugeSegundoApellido', 'Martínez');
    form.setValue('conyugeTelefono', '3109876543');
    form.setValue('conyugeCorreo', 'analopez@email.com');
    form.setValue('sociedadConyugalDisuelta', false);

    // Información Laboral y Económica
    form.setValue('deudorOcupacion', 'Empleado');
    form.setValue('deudorProfesion', 'Administrador de Empresas');
    form.setValue('deudorActividadEconomica', 'Servicios administrativos');
    form.setValue('deudorTipoVinculacion', 'Contrato a término indefinido');
    form.setValue('deudorNombreEmpleador', 'Empresa ABC S.A.S');
    form.setValue('deudorNitEmpleador', '900123456-1');
    form.setValue('ingresoPrincipalMensual', 3500000);
    form.setValue('otrosIngresosMensuales', 500000);
    form.setValue('totalIngresosMensuales', 4000000);
    form.setValue('ingresosVariablesPromedio', 200000);
    form.setValue('ingresosNoOperacionales', 0);
    // Total: 2.800.000 (matrícula 1.200.000 ÷ 12 e impuestos 600.000 ÷ 12).
    const gastosDePrueba = entradaGastosVacia();
    gastosDePrueba.conceptos.ARRIENDO.valor = '800.000';
    gastosDePrueba.conceptos.AGUA.valor = '60.000';
    gastosDePrueba.conceptos.LUZ.valor = '90.000';
    gastosDePrueba.conceptos.INTERNET.valor = '50.000';
    gastosDePrueba.conceptos.ALIMENTOS.valor = '600.000';
    gastosDePrueba.conceptos.SALUD.valor = '150.000';
    gastosDePrueba.conceptos.PENSION_COLEGIO.valor = '300.000';
    gastosDePrueba.conceptos.MATRICULA.valor = '1.200.000';
    gastosDePrueba.conceptos.TRANSPORTE.valor = '300.000';
    gastosDePrueba.conceptos.IMPUESTOS.valor = '600.000';
    gastosDePrueba.otros = [{ concepto: 'Gas', valor: '300.000' }];
    form.setValue('gastosMensuales', gastosDePrueba);
    form.setValue('capacidadPagoEstimada', 1200000);
    form.setValue('patrimonioTotalEstimado', 215000000);
    form.setValue('pasivoTotalEstimado', 50000000);

    // Cesación de Pagos
    form.setValue('cesacionPagos', true);
    form.setValue('fechaCesacionPagos', '2024-06-15');
    form.setValue('numeroAcreedoresActual', 3);
    form.setValue('porcentajePasivoEnMora', 85);
    form.setValue('obligacionesEnMora90Dias', true);
    form.setValue('procesosEjecutivosVigentes', true);

    // Tab 7: Declaraciones y Legal
    form.setValue('declaracionVeracidadInformacion', true);
    form.setValue('manifestacionBuenaFe', true);
    form.setValue('manifestacionNoOcultamientoBienes', true);
    form.setValue('autorizacionNotificacionesCorreo', true);
    form.setValue('autorizacionConsultaCentralesRiesgo', true);
    form.setValue('autorizacionTratamientoDatos', true);

    // Propuesta Inicial de Pago (also in Tab 6)
    form.setValue('propuestaPlazoMeses', 60);
    form.setValue('propuestaPeriodicidadPago', 'Mensual');
    form.setValue('propuestaTasaInteres', 0);
    form.setValue('propuestaQuitaPromedio', 15);
    form.setValue(
      'propuestaFechaInicioPago',
      (() => {
        const d = new Date();
        d.setMonth(d.getMonth() + 2);
        return d.toISOString().split('T')[0];
      })(),
    );
    form.setValue(
      'propuestaObservaciones',
      'Se solicita condonación total de intereses causados y futuros. Pago mensual con recursos provenientes de salario y arriendos.',
    );

    // Tab 7: Apoderado
    form.setValue('apoderadoNombreCompleto', 'Dr. María Fernanda Torres Ruiz');
    form.setValue('apoderadoTipoIdentificacion', 'CC');
    form.setValue('apoderadoIdentificacion', '51876543');
    form.setValue('apoderadoTarjetaProfesional', 'TP-123456');
    form.setValue('apoderadoDireccion', 'Carrera 7 #45-67 Oficina 301, Bogotá');
    form.setValue('apoderadoTelefono', '3115678901');
    form.setValue('apoderadoCorreo', 'mftorres@abogados.com');
    form.setValue('existePoderOtorgado', true);

    toast.success('Datos de prueba cargados (Tabs 1-8)');
  };

  const isDevelopment = process.env.NODE_ENV === 'development';

  return (
    <>
      <div ref={raizRef} className="scroll-mt-24 space-y-4">
        <AvisoBorrador borrador={borrador} />
        <FormProvider {...form}>
          <form onSubmit={form.handleSubmit(handleSubmit, onInvalid)}>
            <Tabs
              value={activeTab}
              onValueChange={setActiveTab}
              className="space-y-4"
            >
              <TabsList className="flex w-full flex-wrap gap-1">
                {(watchedType === 'CONCILIATION'
                  ? [
                      { value: 'debtor', label: '1. Solicitante' },
                      { value: 'conc-parties', label: '2. Partes' },
                      { value: 'conc-details', label: '3. Solicitud' },
                    ]
                  : watchedType === 'SUPPORT_AGREEMENT'
                    ? [
                        { value: 'debtor', label: '1. Solicitante' },
                        { value: 'apoyo-parties', label: '2. Partes' },
                        { value: 'apoyo-details', label: '3. Acuerdo' },
                      ]
                    : [
                        { value: 'debtor', label: '1. Solicitante' },
                        { value: 'situation', label: '2. Situación' },
                        { value: 'creditors', label: '3. Acreedores' },
                        { value: 'assets', label: '4. Bienes' },
                        { value: 'proposal', label: '5. Propuesta' },
                        { value: 'legal', label: '6. Legal' },
                        { value: 'documents', label: '7. Documentos' },
                      ]
                ).map((tab) => (
                  <TabsTrigger
                    key={tab.value}
                    value={tab.value}
                    className={`relative text-xs ${tabsWithErrors.has(tab.value) ? 'text-red-600 dark:text-red-400' : ''}`}
                  >
                    {tab.label}
                    {tabsWithErrors.has(tab.value) && (
                      <AlertCircle className="ml-1 h-3 w-3 text-red-500" />
                    )}
                  </TabsTrigger>
                ))}
              </TabsList>

              {/* Tab 1: Solicitante — Deudor + Ámbito + Causas + Datos básicos */}
              <TabsContent value="debtor" className="space-y-6">
                <DebtorSection
                  debtors={debtors}
                  selectedDebtorId={selectedDebtorId}
                  selectedDebtor={selectedDebtor}
                  onDebtorSelect={setSelectedDebtorId}
                  onCreateDebtorClick={() => setShowCreateDebtorDialog(true)}
                  onCauseChange={handleCauseChange}
                  loading={dataLoading}
                />
                <ApplicantScopeSection />
                <CaseDetailsSection
                  operators={operators}
                  loadingOperators={dataLoading}
                />
              </TabsContent>

              {/* Tab 2: Situación — Cónyuge + Info laboral + Cesación + Procesos */}
              <TabsContent value="situation" className="space-y-6">
                <ConyugeDefinitivoSection />
                <InfoLaboralSection />
                <CesacionPagosSection />
                <LegalProcessSection />
              </TabsContent>

              {/* Tab 3: Acreedores + Libranzas + Servicios Suspendidos */}
              <TabsContent value="creditors" className="space-y-6">
                <CreditorsDetailedSection />
                <LibranzasSection />
                <SuspendedServicesSection />
              </TabsContent>

              {/* Tab 4: Bienes */}
              <TabsContent value="assets" className="space-y-6">
                <AssetsSection />
              </TabsContent>

              {/* Tab 5: Propuesta de Pago */}
              <TabsContent value="proposal" className="space-y-6">
                <PaymentProposalSection />
              </TabsContent>

              {/* Tab 6: Legal — Declaraciones + Notificaciones + Firma + Apoderado */}
              <TabsContent value="legal" className="space-y-6">
                <DeclaracionesSection />
                <LegalFoundationsSection />
                <NotificationsSection />
                <ApoderadoSection />
                <SignatureSection />
              </TabsContent>

              {/* Tab 7: Documentos — Carga de archivos */}
              <TabsContent value="documents" className="space-y-6">
                <DocumentsSection
                  applicantScope={form.watch('applicantScope') ?? []}
                  assets={form.watch('assets') ?? []}
                  apoderados={form.watch('apoderados') ?? []}
                  apoderadoNombreCompleto={
                    form.watch('apoderadoNombreCompleto') ?? undefined
                  }
                  existePoderOtorgado={
                    form.watch('existePoderOtorgado') ?? undefined
                  }
                  hasAttorney={
                    !!form.watch('apoderadoNombreCompleto') ||
                    !!form
                      .watch('apoderados')
                      ?.some((a) => a?.nombreCompleto?.trim())
                  }
                  mostrarFaltantes={mostrarDocumentosFaltantes}
                  seleccionActual={documentsToUploadRef.current}
                  onFilesSelected={(sel) => {
                    documentsToUploadRef.current = sel;
                    setHayAdjuntos(sel.some((d) => d.files.length > 0));
                  }}
                />
              </TabsContent>

              {/* Conciliation-specific tabs */}
              <TabsContent value="conc-parties" className="space-y-6">
                <ConciliationPartiesSection />
              </TabsContent>

              <TabsContent value="conc-details" className="space-y-6">
                <ConciliationDetailsSection />
              </TabsContent>

              {/* Support agreement-specific tabs */}
              <TabsContent value="apoyo-parties" className="space-y-6">
                <SupportAgreementPartiesSection />
              </TabsContent>

              <TabsContent value="apoyo-details" className="space-y-6">
                <SupportAgreementDetailsSection />
              </TabsContent>
            </Tabs>

            {/* Validation Warnings */}
            {validationWarnings.length > 0 && (
              <Alert variant="default" className="border-amber-200 bg-amber-50">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                <AlertTitle className="text-amber-800">
                  Advertencias de coherencia
                </AlertTitle>
                <AlertDescription className="text-amber-700">
                  <ul className="mt-2 list-disc pl-4">
                    {validationWarnings.map((warning, index) => (
                      <li key={index}>{warning.message}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <BotonDescartarBorrador borrador={borrador} />
              {isDevelopment && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={fillTestData}
                  className="bg-amber-100 text-amber-800 hover:bg-amber-200"
                >
                  <FlaskConical className="mr-2 h-4 w-4" />
                  Llenar datos de prueba
                </Button>
              )}
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    (intentarCerrar ?? (() => onOpenChange(false)))()
                  }
                >
                  Cancelar
                </Button>
                {/* Las `key` distintas no son decorativas. Sin ellas React
                      reutiliza el mismo <button> y solo le cambia el `type`:
                      el clic en "Siguiente" de la penúltima pestaña cambia de
                      pestaña, el re-render convierte ese botón en submit antes
                      de que el navegador ejecute la acción por defecto, y el
                      formulario se envía solo (errores, toast y vuelta a la
                      pestaña 1 sin que el usuario pulsara "Crear Caso"). */}
                {activeTab === lastTab ? (
                  <Button key="crear" type="submit" disabled={isPending}>
                    {isPending ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Creando...
                      </>
                    ) : (
                      'Crear Caso'
                    )}
                  </Button>
                ) : (
                  <Button key="siguiente" type="button" onClick={goToNextTab}>
                    Siguiente
                  </Button>
                )}
              </div>
            </div>
          </form>
        </FormProvider>
      </div>

      <CreateDebtorDialog
        open={showCreateDebtorDialog}
        onOpenChange={setShowCreateDebtorDialog}
        creatingDebtor={creatingDebtor}
        onSubmit={handleCreateDebtor}
      />
    </>
  );
}
