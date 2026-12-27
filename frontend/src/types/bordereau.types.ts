// Mirrors the real backend enums and response shapes (Prisma BordereauType / BordereauStatut / PaymentMode).
//
// MONEY: the API serialises Prisma Decimals as STRINGS ("11446.620"). Fields are still typed `number`
// for compatibility with the other modules that import this file, but at runtime they may be numeric
// strings — never do arithmetic on them. Use formatAmount()/toMillimes() from lib/bordereau-money.ts.

export type BordereauType =
  | 'CESSION_CEDANTE'
  | 'CESSION_REASSUREUR'
  | 'SINISTRE_FACULTATIVE'
  | 'SITUATION_TRAITE'
  | 'FACTURE_DEPOT_PRIME'
  | 'NOTE_DE_CREDIT'
  | 'ETAT_DE_TRANSFERT'
  | 'SITUATION_FINANCIERE'
  | 'FACTURE_PRIME_REASSURANCE_DEPOT'
  | 'FACTURE_PRIME_REASSURANCE_AJUSTEMENT';

export type BordereauStatus =
  | 'BROUILLON'
  | 'EN_VALIDATION'
  | 'VALIDE'
  | 'EMIS'
  | 'ACQUITTE'
  | 'ARCHIVE'
  | 'ANNULE';

export type PaymentMode = 'VIREMENT' | 'CHEQUE' | 'TRAITE' | 'COMPENSATION' | 'AUTRE';

// Curated subset of ged.types.ts DocumentType relevant to bordereau attachments
export type BordereauDocumentType =
  | 'swift_confirmation'
  | 'bank_statement'
  | 'payment_justification'
  | 'settlement_statement'
  | 'bordereau_signe'
  | 'correspondence'
  | 'other';

/** Document type that unlocks archiving (the server checks this exact, case-sensitive value). */
export const SIGNED_COPY_DOCUMENT_TYPE: BordereauDocumentType = 'bordereau_signe';
/** System-generated snapshot of the issued PDF — read-only, cannot be uploaded or deleted by users. */
export const ISSUED_DOCUMENT_TYPE = 'BORDEREAU_EMIS';

export interface BordereauInstallment {
  numeroTranche: number;
  dateEcheance: string;
  primeBrute: number;
  commissionCedante: number;
  commissionCourtage: number;
  primeNette: number;
}

export interface BordereauLine {
  id?: string;
  libelle: string;
  // facultative claim lines
  numeroSinistre?: string;
  assure?: string;
  branche?: string;
  dateSinistre?: string;
  montantPaye100?: number;
  partPct?: number;
  montantPart?: number;
  // cession / invoice lines
  priorite?: number;
  portee?: number;
  couverture?: string;
  periodeDebut?: string;
  periodeFin?: string;
  capitaux100?: number;
  prime100?: number;
  tauxCession?: number;
  primeBrute?: number;
  commissionCedante?: number;
  commissionCourtage?: number;
  primeNette?: number;
  sinistresPayes?: number;
  recConstitues?: number;
  sapConstitues?: number;
  participationsBenef?: number;
  taxes?: number;
  brokerage?: number;
  primesCedees?: number;
  recLiberes?: number;
  sapLiberes?: number;
  interets?: number;
  installments?: BordereauInstallment[] | null;
  /** Persisted per-reinsurer XOL summary line (client decision Q7): printed, but excluded from every total. */
  isGlobal?: boolean;
  ordre?: number;
}

/** Line as accepted by POST/PUT (whitelisted: the server rejects unknown properties). */
export type BordereauLineInput = Omit<BordereauLine, 'id'>;

export interface BordereauPayment {
  id: string;
  bordereauId: string;
  montant: number | string;
  modePaiement: PaymentMode;
  datePaiement: string;
  referenceBancaire?: string;
  notes?: string;
  createdAt: string;
}

export interface BordereauHistoryEntry {
  date: string;
  action: string;
  user: string;
  details?: string;
}

export interface BordereauDocumentLink {
  id: string; // DocumentLink id — used for delete
  document: {
    id: string;
    nom: string;
    originalName?: string;
    mimeType?: string;
    sizeBytes?: number;
    documentType?: string;
    createdAt: string;
  };
}

export interface Bordereau {
  id: string;
  numero: string;
  type: BordereauType;
  statut: BordereauStatus;
  versionNumber?: number;
  supersedesId?: string;
  supersedes?: { id: string; numero: string; versionNumber: number } | null;
  replacements?: Array<{ id: string; numero: string; statut: BordereauStatus; versionNumber: number }>;
  annulledAt?: string;

  affaireId?: string;
  anneeSurvenance?: number | null;
  anneeSouscription?: number | null;
  exercice?: number | null;
  periodeLibelle?: string | null;
  ordrePct?: number | string | null;
  referenceDossier?: string | null;
  numeroCompteExterne?: string | null;
  dateInception?: string | null;
  dateSurvenance?: string | null;
  businessLibelle?: string | null;
  classeLibelle?: string | null;
  affaire?: { numero: string; type: string };
  situationId?: string;

  cedanteId?: string;
  cedante?: { raisonSociale: string };
  reassureurCode?: string;
  reassureur?: { raisonSociale: string } | null;

  dateEmission: string;
  datePeriodeDebut?: string;
  datePeriodeFin?: string;
  dateLimitePaiement?: string;
  dateValidation?: string;
  dateEnvoi?: string;

  currency: string;
  montantTotal: number;
  montantEnLettres?: string;
  montantRegle: number;
  solde: number;         // derived server-side (number)
  soldeExact?: string;   // derived server-side, exact 3-decimal string — prefer this for display
  isOverdue: boolean;    // derived server-side

  // NEW — only populated for the 7 traité-family types, see backend for convention
  soldeDirection?: 'CEDANTE_DOIT' | 'ARS_DOIT' | 'EQUILIBRE' | null;

  rejectionReason?: string;
  recipients: string[];
  notes?: string;

  createdByUserId?: string;
  createdBy?: { id: string; nom: string; prenom: string; email: string } | null;
  validatedByUserId?: string;
  validatedBy?: { id: string; nom: string; prenom: string; email: string } | null;

  lines: BordereauLine[];
  payments?: BordereauPayment[];

  createdAt: string;
  updatedAt: string;
}

export interface CreateBordereauDto {
  type: BordereauType;
  affaireId?: string;
  situationId?: string;
  cedanteId?: string;
  reassureurCode?: string;
  anneeSurvenance?: number;
  anneeSouscription?: number;
  exercice?: number;
  periodeLibelle?: string;
  ordrePct?: number | string;
  referenceDossier?: string;
  numeroCompteExterne?: string;
  dateInception?: string;
  dateSurvenance?: string;
  businessLibelle?: string;
  classeLibelle?: string;
  datePeriodeDebut?: string;
  datePeriodeFin?: string;
  dateLimitePaiement?: string;
  currency?: string;
  notes?: string;
  lines?: BordereauLineInput[];
}

export type UpdateBordereauDto = Partial<CreateBordereauDto>;

export interface GenerateBordereauDto {
  affaireId?: string;
  cedanteId?: string;
  type: BordereauType;
  reassureurId?: string;
  datePeriodeDebut?: string;
  datePeriodeFin?: string;
  dateLimitePaiement?: string;
}

export interface RejectDto {
  reason: string; // 5–1000 characters
}

export interface ReasonDto {
  reason: string; // 5–1000 characters
}

export const REASON_MIN_LENGTH = 5;
export const REASON_MAX_LENGTH = 1000;
export const MAX_RECIPIENTS = 10;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export interface SendDto {
  recipients: string[];
}

export interface PayDto {
  montant: number | string; // decimal string preferred; 0.001 – 999 999 999 999.999
  modePaiement: PaymentMode;
  datePaiement: string;
  referenceBancaire?: string;
  notes?: string;
  encaissementId?: string;
  decaissementId?: string;
  lettrageItemId?: string;
}

export interface CurrencyTotals {
  currency: string;
  totalMontant: string;
  totalRegle: string;
  totalSolde: string;
}

/** Response of PATCH :id/send — the status change is committed even when `emailSent` is false. */
export type SendResult = Bordereau & { emailSent: boolean };

export interface BulkResult {
  success: string[];
  failed: Array<{ id: string; error: string }>;
}

export interface BordereauStatistics {
  byCurrency?: CurrencyTotals[]; // exact, one entry per currency (flat totals below are TND only)
  total: number;
  byType: Record<string, number>;
  byStatus: Record<string, number>;
  totalMontant: number;
  totalRegle: number;
  totalSolde: number;
  overdue: number;
}

export interface AgingBucket { count: number; amount: number }
export interface AgingReport {
  byCurrency?: Record<string, Omit<AgingReport, 'byCurrency'>>;
  current: AgingBucket;
  days_1_30: AgingBucket;
  days_31_60: AgingBucket;
  days_61_90: AgingBucket;
  over_90: AgingBucket;
}

export interface VolumeMetrics {
  total_generated: number;
  by_type: Record<string, number>;
  by_status: Record<string, number>;
  avg_processing_time: number;
  total_amount: number;
  by_currency?: Array<{ currency: string; total_amount: string }>;
}

export interface BordereauFilters {
  affaireId?: string;
  type?: BordereauType;
  statut?: BordereauStatus;
  cedanteId?: string;
  reassureurCode?: string;
  search?: string;
  minAmount?: number;
  maxAmount?: number;
  overdue?: string;
  currency?: string;
  createdByUserId?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}
