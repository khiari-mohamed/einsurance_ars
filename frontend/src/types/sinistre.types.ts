// Rebuilt to match server/src/modules/sinistres exactly. The previous
// version described a fictional model (montantTotal, expertise workflow,
// per-reinsurer payment tracking, a different 7-state lowercase status
// enum) that was never implemented anywhere in the service layer.

export type SinistreStatut =
  | "DECLARE"
  | "REGLEMENT_VERIFIE"
  | "EN_COURS_VALIDATION"
  | "VALIDE"
  | "REJETE"
  | "DECLARE_REASSUREURS"
  | "COMPTABILISE"
  | "EN_RECUPERATION"
  | "RECUPERE"
  | "FLUX_COMPTABILISES"
  | "CLOS";

export type RecoveryMethod = "ENCAISSEMENT_DIRECT" | "COMPENSATION";
export type ReassuranceType = "PROPORTIONNEL" | "NON_PROPORTIONNEL";
export type SinistreRecoveryStatut = "ATTENDU" | "RECU" | "COMPENSE" | "ANNULE";

export interface SinistreRecovery {
  id: string;
  sinistreId: string;
  reassureurId: string;
  reassureur?: { id: string; code: string; raisonSociale: string };
  layerId?: string | null;
  methode: RecoveryMethod;
  statut: SinistreRecoveryStatut;
  montant: number;
  currency: string;
  dateRecovery?: string | null;
  encaissementId?: string | null;
  compensationDecaissementId?: string | null;
  annuleReason?: string | null;
}

export interface SinistreParticipation {
  id: string;
  sinistreId: string;
  reassureurId: string;
  layerId?: string | null;
  reassureurCode?: string;
  reassureur?: { id: string; code: string; raisonSociale: string };
  partPct: number;
  montantPart?: number | null;
  isNotified: boolean;
  notifiedAt?: string | null;
}
export interface SinistrePayment {
  id: string;
  sinistreId: string;
  montant100: number;
  datePaiement: string;
  exercice: number;
  notes?: string | null;
  reversalOfId?: string | null;
  reversalReason?: string | null;
  participations?: Array<{
    reassureurId: string;
    layerId?: string | null;
    reassureurCode?: string;
    reassureur?: { code: string };
    partPct: number;
    montantPart: number;
  }>;
}

export interface SinistreEvent {
  id: string;
  sinistreId: string;
  date: string;
  actorId?: string | null;
  actor?: { nom: string; prenom: string; role: string } | null;
  actorLabel: string;
  action: string;
  note?: string | null;
  createdAt: string;
}

export interface SinistreAudit {
  id: string;
  sinistreId: string;
  action: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  userId?: string | null;
  createdAt: string;
}

export interface SinistreAffaireRef {
  id: string;
  numero: string;
  type: "FACULTATIVE" | "TRAITE" | "FAC_OB";
  currency: string;
  cedante: { id: string; code: string; raisonSociale: string };
  reassureurs?: Array<{
    reassureurId: string;
    partPct: number;
    reassureur: { id: string; code: string; raisonSociale: string };
  }>;
  assure?: { id: string; code: string; raisonSociale: string } | null;
  facultativeData?: {
    reassuranceType?: ReassuranceType;
    numeroPoliceCedante?: string | null;
    dateEffet: string;
    dateEcheance: string;
    branche?: string;
    produit?: string;
    garantie?: string;
    assure?: { id: string; code: string; raisonSociale: string };
    nonProportionalLines?: SinistreLayerRef[];
  } | null;
  traiteData?: {
    reassuranceType?: ReassuranceType;
    dateEffet: string;
    dateEcheance: string;
    branche?: string;
    referenceTraite?: string;
    sections?: SinistreTreatySectionRef[];
    nonProportionalLines?: SinistreLayerRef[];
    parameterVersions?: Array<{
      id: string;
      version: number;
      seuilNotification?: number | null;
    }>;
  } | null;
}

export interface SinistreTreatySectionRef {
  id: string;
  libelle: string;
  formeCouverture: string;
  branche?: string | null;
  anneeSouscription: number;
  placements?: Array<{
    reassureurId: string;
    partPct: number;
    reassureur: { code: string; raisonSociale: string };
  }>;
}

export interface SinistreLayerRef {
  id: string;
  ordre: number;
  priorite: number;
  pmd: number;
  portee: number;
  placements?: Array<{
    reassureurId: string;
    partPct: number;
    reassureur: { code: string; raisonSociale: string };
  }>;
}

export interface Sinistre {
  id: string;
  numero: string;
  affaireId: string;
  affaire: SinistreAffaireRef;
  statut: SinistreStatut;
  section?: SinistreTreatySectionRef | null;

  numerPolice?: string | null;
  numeroSinistreCedante?: string | null;
  sectionId?: string | null;
  anneeSouscription?: number | null;
  periodeCouvertureDebut?: string | null;
  periodeCouvertureFin?: string | null;
  periodeCouverture?: string | null;
  dateDeclaration: string;
  dateSurvenance: string;

  reglementExerciceN?: number | null;
  cumulReglementAnterieurs?: number | null;
  reserves?: number | null;
  partReassureurs?: number | null;
  sap?: number | null;
  saps?: Array<{ exercice: number; sap: number; reserves: number; dateArrete: string; declaredAt: string }>;
  reserveSnapshots?: Array<{ exercice: number; reserves: number; dateArrete: string }>;

  appelAuComptant: boolean;
  cashCalls?: import("./cash-call.types").CashCall[];
  recoveries?: SinistreRecovery[];

  recoveryMethod?: RecoveryMethod | null;
  recoveredAt?: string | null;

  description?: string | null;
  cause?: string | null;
  lieu?: string | null;

  events?: SinistreEvent[];
  participations?: SinistreParticipation[];
  payments?: SinistrePayment[];
  auditRecords?: SinistreAudit[];
  journalEntries?: Array<{
    id: string;
    numero: string;
    type: string;
    statut: string;
    description?: string | null;
    createdAt: string;
  }>;
  documents?: unknown[];

  createdAt: string;
  updatedAt: string;
}

export interface CreateSinistreDto {
  affaireId: string;
  sectionId?: string;
  anneeSouscription?: number;
  numerPolice?: string;
  numeroSinistreCedante?: string;
  periodeCouvertureDebut?: string;
  periodeCouvertureFin?: string;
  dateSurvenance: string;
  reglementExerciceN?: number;
  cumulReglementAnterieurs?: number;
  reserves?: number;
  sap?: number;
  partReassureurs?: number;
  appelAuComptant?: boolean;
  description?: string;
  cause?: string;
  lieu?: string;
  sourceDeclaration?: "CEDANTE" | "CLIENT";
}
export interface CreateSinistrePaymentDto {
  montant100: number;
  datePaiement: string;
  exercice: number;
  notes?: string;
}
export interface UpdateSinistrePaymentDto {
  notes?: string | null;
}
export interface ReverseSinistrePaymentDto {
  montant100: number;
  reason: string;
}

export type UpdateSinistreDto = Partial<
  Omit<CreateSinistreDto, "affaireId" | "dateSurvenance">
> & {
  recoveryMethod?: RecoveryMethod;
};

export interface AdjustSapDto {
  sap: number;
  exercice?: number;
  note?: string;
}

// ── Analytics ────────────────────────────────────────────────────────

export interface SinistreKpis {
  totalSinistres: number;
  parStatut: Record<string, number>;
  reservesByCurrency: Record<
    string,
    { reserves: number; partReassureurs: number }
  >;
  sapByCurrency: Record<string, number>;
  year: number;
}

export interface LossRatio {
  primes: number;
  sinistres: number;
  lossRatioPct: number | null;
  primesByCurrency: Record<string, number>;
  sinistresByCurrency: Record<string, number>;
  currency: string | null;
  year: number;
}

export interface EvolutionPoint {
  period: string;
  currency: string;
  count: number;
  amount: number;
}
export interface ByCedantePoint {
  cedante: string;
  currency: string;
  count: number;
  amount: number;
}
export interface ByStatusPoint {
  status: string;
  currency: string;
  count: number;
  amount: number;
}
export interface AgingBucket {
  count: number;
  byCurrency: Record<string, number>;
}
export interface AgingReport {
  "0-30 jours": AgingBucket;
  "31-60 jours": AgingBucket;
  "61-90 jours": AgingBucket;
  "+90 jours": AgingBucket;
}

export const STATUT_LABELS: Record<SinistreStatut, string> = {
  DECLARE: "Déclaré",
  REGLEMENT_VERIFIE: "Règlement cédante vérifié",
  EN_COURS_VALIDATION: "En Validation",
  VALIDE: "Validé",
  REJETE: "Rejeté",
  DECLARE_REASSUREURS: "Déclaré Réassureurs",
  COMPTABILISE: "Comptabilisé",
  EN_RECUPERATION: "En Récupération",
  RECUPERE: "Récupéré",
  FLUX_COMPTABILISES: "Flux comptabilisés",
  CLOS: "Clos",
};

export const STATUT_COLORS: Record<SinistreStatut, string> = {
  DECLARE: "bg-blue-100 text-blue-800",
  REGLEMENT_VERIFIE: "bg-cyan-100 text-cyan-800",
  EN_COURS_VALIDATION: "bg-yellow-100 text-yellow-800",
  VALIDE: "bg-green-100 text-green-800",
  REJETE: "bg-red-100 text-red-800",
  DECLARE_REASSUREURS: "bg-purple-100 text-purple-800",
  COMPTABILISE: "bg-indigo-100 text-indigo-800",
  EN_RECUPERATION: "bg-orange-100 text-orange-800",
  RECUPERE: "bg-teal-100 text-teal-800",
  FLUX_COMPTABILISES: "bg-teal-200 text-teal-900",
  CLOS: "bg-gray-100 text-gray-800",
};
