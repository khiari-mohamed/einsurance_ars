export enum JournalEntryStatut { BROUILLON = 'BROUILLON', VALIDE = 'VALIDE' }

export enum JournalEntryType {
  PASSATION_CA_FACULTATIVE = 'PASSATION_CA_FACULTATIVE',
  PASSATION_CA_TRAITE = 'PASSATION_CA_TRAITE',
  ENCAISSEMENT_PRIME_CEDEE = 'ENCAISSEMENT_PRIME_CEDEE',
  REGLEMENT_REASSUREUR = 'REGLEMENT_REASSUREUR',
  GAIN_DE_CHANGE = 'GAIN_DE_CHANGE',
  PERTE_DE_CHANGE = 'PERTE_DE_CHANGE',
  SAP_RECONSTITUTION = 'SAP_RECONSTITUTION',
  LIQUIDATION_TRAITE = 'LIQUIDATION_TRAITE',
}

export interface PlanComptable {
  id: string;
  compte: string;
  libelle: string;
  type: string;
  classe: string;
  isAuxiliary: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface AuxiliaryAccountRef { id: string; code: string; libelle: string }

export interface JournalLine {
  id: string;
  journalEntryId: string;
  journalEntry?: { numero: string; statut: JournalEntryStatut; type: JournalEntryType; description?: string; codeJournal?: string; pieceComptable?: string; createdAt: string; dateEcriture: string };
  planComptableId: string;
  planComptable?: PlanComptable;
  auxiliaryId?: string;
  auxiliary?: AuxiliaryAccountRef;
  cedanteId?: string;
  cedante?: { code: string; raisonSociale: string };
  reassureurId?: string;
  reassureur?: { code: string; raisonSociale: string };
  debit?: string | null;
  credit?: string | null;
  currency: string;
  montantDevise?: string | null;
  tauxChange?: string | null;
  libelle?: string;
  ordre: number;
}

export interface JournalEntry {
  id: string;
  numero: string;
  statut: JournalEntryStatut;
  type: JournalEntryType;
  affaireId?: string;
  affaire?: {
    numero: string;
    currency?: string;
    cedante?: { id: string; code: string; raisonSociale: string };
    reassureurs?: Array<{
      reassureurId: string;
      partPct: string;
      isLeader: boolean;
      reassureur: { id: string; code: string; raisonSociale: string };
    }>;
    coCourtiers?: Array<{
      coCourtier: { id: string; code: string; raisonSociale: string; compteComptable: string };
    }>;
    traiteData?: { referenceTraite: string };
  };
  traiteId?: string;
  traite?: { referenceTraite: string };
  sinistreId?: string;
  sinistre?: { numero: string };
  bordereauId?: string;
  bordereau?: { numero: string };
  situationId?: string;
  situation?: { reference: string };
  fiscalPeriodId?: string;
  fiscalPeriod?: { annee: number; mois: number | null; dateDebut: string; dateFin: string };
  codeJournal?: string;
  pieceComptable?: string;
  validatedAt?: string;
  validatedBy?: string;
  validatedByUser?: { nom: string; prenom: string };
  description?: string;
  dateEcriture: string;
  currency: string;
  lines: JournalLine[];
  documents?: Array<{ document: { id: string; nom: string; originalName?: string | null } }>;
  createdAt: string;
  updatedAt: string;
}

export interface TreatyStatementResponse {
  period: { dateFrom: string; dateTo: string };
  treaty: {
    affaireId: string;
    affaireNumero: string;
    referenceTraite: string;
    periodicite: 'TRIMESTRIELLE' | 'SEMESTRIELLE' | 'ANNUELLE';
    currency: string;
    cedante: { id: string; code: string; raisonSociale: string; compteComptable: string };
    commissionLiquidationArs: string | null;
    participations: Array<{
      source: 'AFFAIRE' | 'SECTION';
      section: string | null;
      reassureurId: string;
      code: string;
      raisonSociale: string;
      partPct: string;
      isLeader: boolean;
    }>;
  };
  rubriques: Array<{
    id: string;
    rubrique: string;
    compteReference: string;
    debit: string;
    credit: string;
    isResolved: boolean;
  }>;
  totalDebit: string;
  totalCredit: string;
  soldeCedante: string | null;
  balanceReason: string | null;
  complete: boolean;
  configurationIssues: string[];
  hasSectionPlacements: boolean;
  reinsurerTotals: Array<{
    id: string;
    code: string;
    raisonSociale: string;
    debit: string;
    credit: string;
  }>;
  lines: Array<{
    id: string;
    journalEntryId: string;
    numeroEcriture: string;
    dateEcriture: string;
    codeJournal: string | null;
    pieceComptable: string | null;
    rubriqueId: string | null;
    compte: string;
    compteLibelle: string;
    compteAuxiliaire: string | null;
    compteAuxiliaireLibelle: string | null;
    cedante: { id: string; code: string; raisonSociale: string } | null;
    reassureur: { id: string; code: string; raisonSociale: string } | null;
    libelle: string | null;
    devise: string;
    montantDevise: string | null;
    tauxChange: string | null;
    debit: string;
    credit: string;
  }>;
}

export type IntegrationExportFormat = 'SAGE' | 'CSV_GENERIC' | 'EXCEL';

export interface ExportBatchSummary {
  id: string;
  reference: string;
  format: IntegrationExportFormat;
  dateFrom: string | null;
  dateTo: string | null;
  codeJournal: string | null;
  entryCount: number;
  exportedByUserId: string | null;
  exportedByUser?: { prenom: string; nom: string } | null;
  createdAt: string;
}

export interface ExportBatchDownload extends ExportBatchSummary {
  content: string;
}

export interface LedgerResult {
  lines: JournalLine[];
  /** Exact decimal strings (3 decimals), in TND. */
  totalDebit: string;
  totalCredit: string;
  solde: string;
}

export interface TrialBalanceLine {
  compte: string;
  libelle: string;
  debit: string;
  credit: string;
  solde: string;
}

export interface PaginatedEntries {
  data: JournalEntry[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ProfitLossReport {
  year: number;
  charges: TrialBalanceLine[];
  produits: TrialBalanceLine[];
  totalCharges: string;
  totalProduits: string;
  resultatNet: string;
}

export interface FiscalPeriod {
  id: string;
  annee: number;
  /** null = whole fiscal year */
  mois: number | null;
  dateDebut: string;
  dateFin: string;
  isClosed: boolean;
  closedAt?: string;
  closedByUserId?: string;
}

export interface AuxiliaryAccount {
  id: string;
  planComptableId: string;
  planComptable?: PlanComptable;
  code: string;
  libelle: string;
  cedanteId?: string;
  cedante?: { code: string; raisonSociale: string };
  reassureurId?: string;
  reassureur?: { code: string; raisonSociale: string };
  isActive: boolean;
}

export interface ExportResult { format: string; content: string; count: number }