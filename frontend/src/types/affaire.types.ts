// Phase 1 (frontend ↔ V10 backend alignment):
//  - FAC_OB added (backend stores it as a treaty-style affair; same UI as TRAITE, no separate module — meeting 04/12/2026)
//  - chargeDossier supports either a selected user (chargeDossierId) or a manual name
//  - isTreatyType() so no screen tests `type === TRAITE` on its own any more
//  - section / non-proportional layer / FAC payer types added so Phase 2 screens can be typed against the DTOs

export enum AffaireStatut {
  EN_COTATION = 'EN_COTATION',
  PREVISION = 'PREVISION',
  PLACEMENT_REALISE = 'PLACEMENT_REALISE',
}

export enum AffaireType {
  FACULTATIVE = 'FACULTATIVE',
  TRAITE = 'TRAITE',
  FAC_OB = 'FAC_OB',
}

/** TRAITE and FAC_OB share the same detail (traiteData), screens and calculations. */
export const TREATY_TYPES: readonly AffaireType[] = [AffaireType.TRAITE, AffaireType.FAC_OB];
export const isTreatyType = (type?: AffaireType | string | null): boolean =>
  type === AffaireType.TRAITE || type === AffaireType.FAC_OB;

export enum AffaireOrigine {
  NOUVELLE = 'NOUVELLE',
  RENOUVELLEMENT = 'RENOUVELLEMENT',
}

export enum PayeurPrime {
  CEDANTE = 'CEDANTE',
  ASSURE = 'ASSURE',
}

export enum ModePaiement {
  PAR_AFFAIRE = 'PAR_AFFAIRE',
  PAR_SITUATION = 'PAR_SITUATION',
}

export enum ReassuranceType {
  PROPORTIONNEL = 'PROPORTIONNEL',
  NON_PROPORTIONNEL = 'NON_PROPORTIONNEL',
}

export enum FormeCouverture {
  QUOTA_PART = 'QUOTA_PART',
  EXCES_DE_PLEIN = 'EXCES_DE_PLEIN',
  EXCES_DE_SINISTRES = 'EXCES_DE_SINISTRES',
  STOP_LOSS = 'STOP_LOSS',
}

export enum ModeRenouvellement {
  TACITE = 'TACITE',
  RESILIATION = 'RESILIATION',
  NEGOCIATION = 'NEGOCIATION',
}

export enum Periodicite {
  TRIMESTRIELLE = 'TRIMESTRIELLE',
  SEMESTRIELLE = 'SEMESTRIELLE',
  ANNUELLE = 'ANNUELLE',
}

export enum CommissionMode {
  CALCULABLE = 'CALCULABLE',
  FORFAITAIRE = 'FORFAITAIRE',
}

// Compatibility exports used by older UI components.
export enum AffaireStatus {
  DRAFT = 'DRAFT',
  COTATION = 'COTATION',
  PREVISION = 'PREVISION',
  PLACEMENT_REALISE = 'PLACEMENT_REALISE',
  ACTIVE = 'ACTIVE',
  TERMINE = 'TERMINE',
  ANNULE = 'ANNULE',
}

export enum AffaireCategory {
  FACULTATIVE = 'FACULTATIVE',
  TRAITEE = 'TRAITEE',
}

// ============================================================
// Nested entities
// ============================================================

export interface PartnerRef {
  id: string;
  code: string;
  raisonSociale: string;
  compteComptable?: string;
}

/** Returned by GET /affaires/charge-dossier-options and nested in Affaire.chargeDossierUser. */
export interface ChargeDossierUser {
  id: string;
  nom: string;
  prenom: string;
}

export const chargeDossierName = (user?: Pick<ChargeDossierUser, 'nom' | 'prenom'> | null): string =>
  user ? `${user.prenom} ${user.nom}`.trim() : '';

export interface AffaireReassureur {
  id: string;
  affaireId: string;
  reassureurId: string;
  reassureur: PartnerRef;
  partPct: number;
  prime100Pct?: number;
  tauxCommissionCedante?: number;
  isLeader: boolean;
  commissionMode: CommissionMode;
  tauxCommissionArs?: number;
  commissionForfait?: number;
  primeBrute?: number;
  commissionArs?: number;
  commissionCedante?: number;
  primeNetteCedante?: number;
  primeNetteReassureur?: number;
}

export interface GuaranteeLine {
  id?: string;
  garantie: string;
  capitauxAssures100: number;
  ordre?: number;
}

export interface FacultativeAffaire {
  id: string;
  affaireId: string;
  reassuranceType: ReassuranceType;
  payeurPrime?: PayeurPrime;
  assureId: string;
  numeroPoliceCedante?: string | null;
  assure: PartnerRef;
  dateEffet: string;
  dateEcheance: string;
  modeRenouvellement?: ModeRenouvellement;
  paysAssure?: string;
  branche?: string;
  produit?: string;
  garantie?: string;
  prime100Pct: number;
  tauxPrime?: number | null;
  tauxCession: number;
  primeCedee?: number;
  tauxCommissionCedante?: number;
  commissionCedante?: number;
  guaranteeLines: GuaranteeLine[];
  nonProportionalLines?: NonProportionalLineView[];
}

export interface TreatyAccountRubrique {
  id?: string;
  rubrique: string;
  compteReference: string;
  ordre?: number;
}

export interface PmdInstalment {
  id?: string;
  numeroTranche: number;
  dateEcheance: string;
  montant: number;
  tauxDeduction?: number;
  isPaid?: boolean;
  paidAt?: string;
}

export interface TraiteAffaire {
  id: string;
  affaireId: string;
  affaireType?: AffaireType;
  referenceTraite?: string;
  reassuranceType: ReassuranceType;
  formeCouverture?: FormeCouverture;
  dateEffet: string;
  dateEcheance: string;
  modeRenouvellement?: ModeRenouvellement;
  dateAvisResiliation?: string | null;
  zoneGeographique?: string;
  branche?: string;
  produit?: string;
  garantie?: string;
  periodicite: Periodicite;
  accountRubriques: TreatyAccountRubrique[];
  primePrevisionnelle?: number;
  pmd?: number;
  tauxCommissionCedante?: number;
  commissionLiquidationArs?: number;
  pmdInstalments: PmdInstalment[];
  seuilNotification?: number;
  renewalReminderSent?: boolean;
  sections?: TraiteSection[];
  nonProportionalLines?: NonProportionalLineView[];
}

export interface TraiteSectionPlacement {
  id?: string;
  reassureurId: string;
  reassureur?: PartnerRef;
  partPct: number;
  tauxCommissionCedante?: number | null;
  tauxCommissionArs?: number | null;
  isLeader?: boolean;
}

/** One line of a PROPORTIONAL treaty (1st Surplus 2014, Engineering 2015…). */
export interface TraiteSection {
  id?: string;
  libelle: string;
  formeCouverture: FormeCouverture;
  branche?: string | null;
  anneeSouscription: number;
  primePrevisionnelle: number;
  retention?: number | null;
  capacite?: number | null;
  rubrique?: { id: string; rubrique: string } | null;
  ordre?: number;
  placements?: TraiteSectionPlacement[];
}

/** Read model of a non-proportional (XOL / stop-loss) layer, as returned by the API. */
export interface NonProportionalLineView {
  id: string;
  ordre: number;
  priorite: number;
  pmd: number;
  portee: number;
  epi?: number | null;
  tauxPrime?: number | null;
  primeAnnuelle?: number | null;
  tauxCommissionCedante?: number;
  tauxCommissionArs?: number;
  commissionCedante?: number;
  commissionArs?: number;
  primeNette?: number;
  placements?: Array<{
    id: string;
    reassureurId: string;
    reassureur?: PartnerRef;
    partPct: number;
    isLeader?: boolean;
    commissionMode?: CommissionMode | null;
    commissionForfait?: number | null;
    tauxCommissionCedante?: number;
    tauxCommissionArs?: number;
    primePourOrdre?: number;
    commissionCedante?: number;
    commissionArs?: number;
    primeNette?: number;
    installments?: Array<{
      numeroTranche: number;
      dateEcheance: string;
      primeBrute: number;
      commissionCedante: number;
      commissionArs: number;
      primeNette: number;
    }>;
  }>;
}

export interface Affaire {
  id: string;
  numero: string;
  statut: AffaireStatut;
  type: AffaireType;
  origine?: AffaireOrigine;
  cedanteId: string;
  cedante: PartnerRef;
  modePaiement: ModePaiement;
  currency: string;
  roe?: number | string | null;   // Prisma Decimal arrives as a string
  chargeDossierId?: string | null;
  chargeDossierUser?: ChargeDossierUser | null;
  chargeDossier?: string | null;
  nom?: string | null;
  renouvellementDetails?: string | null;
  negotiations?: AffaireNegotiation[];
  reassureurs: AffaireReassureur[];
  facultativeData?: FacultativeAffaire;
  traiteData?: TraiteAffaire;
  sinistres?: any[];
  bordereaux?: any[];
  workflowTasks?: any[];
  documents?: any[];
  _count?: { sinistres: number; bordereaux: number };
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AffairesListResponse {
  data: Affaire[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// ============================================================
// DTOs (Create / Update) — mirror server/src/modules/affaires/dto
// ============================================================

export interface AffaireReassureurInput {
  reassureurId: string;
  partPct: number;
  tauxCommissionCedante?: number;
  isLeader?: boolean;
  commissionMode?: CommissionMode;
  tauxCommissionArs?: number;
  commissionForfait?: number | null;
}

export interface GuaranteeLineInput {
  garantie: string;
  capitauxAssures100: number;
  ordre?: number;
}

export interface NonProportionalInstallmentInput {
  numeroTranche?: number;
  dateEcheance: string;
  tauxTranche?: number;
}

/** A reinsurer on ONE layer (each XOL line has its own reinsurers — meeting 04/12/2026). */
export interface NonProportionalPlacementInput {
  reassureurId: string;
  partPct: number;
  isLeader?: boolean;
  tauxCommissionCedante?: number;
  tauxCommissionArs?: number;
  commissionMode?: CommissionMode;
  commissionForfait?: number | null;
}

export interface NonProportionalLineInput {
  ordre?: number;
  priorite: number;
  pmd: number;        // > 0 — "pas de XOL sans PMD"
  portee: number;     // > 0
  epi?: number | null;
  tauxPrime?: number | null;
  primeAnnuelle?: number | null;   // agreed premium when EPI × rate is not given
  tauxCommissionCedante?: number;
  tauxCommissionArs?: number;
  installments?: NonProportionalInstallmentInput[];
  placements?: NonProportionalPlacementInput[];
}

export interface FacultativeDataInput {
  reassuranceType: ReassuranceType;
  payeurPrime?: PayeurPrime;
  assureId: string;
  numeroPoliceCedante?: string | null;
  dateEffet: string;       // AAAA-MM-JJ
  dateEcheance: string;    // AAAA-MM-JJ, last covered day (inclusive)
  modeRenouvellement?: ModeRenouvellement;
  paysAssure?: string;
  branche?: string;
  produit?: string;
  garantie?: string;
  prime100Pct?: number;
  tauxPrime?: number | null;
  tauxCession?: number;
  tauxCommissionCedante?: number;
  guaranteeLines?: GuaranteeLineInput[];
  nonProportionalLines?: NonProportionalLineInput[];
}

export interface TreatyAccountRubriqueInput {
  rubrique: string;
  compteReference: string;
  ordre?: number;
}

export interface PmdInstalmentInput {
  numeroTranche: number;
  dateEcheance: string;
  montant: number;
  tauxDeduction?: number;
}

export interface TraiteSectionPlacementInput {
  reassureurId: string;
  partPct: number;
  tauxCommissionCedante?: number;
  tauxCommissionArs?: number;
  isLeader?: boolean;
}

export interface TraiteSectionInput {
  libelle: string;
  formeCouverture: FormeCouverture;
  branche?: string | null;
  anneeSouscription: number;
  primePrevisionnelle: number;
  retention?: number;
  capacite?: number;
  rubrique?: string | null;   // label of an accountRubriques entry
  ordre?: number;
  placements?: TraiteSectionPlacementInput[];
}

export interface TraiteDataInput {
  referenceTraite: string;   // mandatory on the backend (CDC p.10/15/20)
  reassuranceType: ReassuranceType;
  formeCouverture?: FormeCouverture;
  dateEffet: string;
  dateEcheance: string;
  modeRenouvellement?: ModeRenouvellement;
  dateAvisResiliation?: string | null;
  zoneGeographique?: string;
  branche?: string;
  produit?: string;
  garantie?: string;
  periodicite?: Periodicite;
  primePrevisionnelle?: number;
  pmd?: number;
  tauxCommissionCedante?: number;
  commissionLiquidationArs?: number;
  seuilNotification?: number;
  accountRubriques?: TreatyAccountRubriqueInput[];
  pmdInstalments?: PmdInstalmentInput[];
  sections?: TraiteSectionInput[];
  nonProportionalLines?: NonProportionalLineInput[];
}

export interface CreateAffaireDto {
  type: AffaireType;
  origine?: AffaireOrigine;
  renouvelleDeId?: string | null;
  cedanteId: string;
  modePaiement?: ModePaiement;
  currency?: string;
  roe?: number;
  chargeDossierId?: string | null;
  chargeDossier?: string | null;
  nom?: string;
  renouvellementDetails?: string;
  /** Forbidden for NON_PROPORTIONNEL (placements live on each layer). */
  reassureurs?: AffaireReassureurInput[];
  facultativeData?: FacultativeDataInput;
  traiteData?: TraiteDataInput;
}

/** Backend UpdateAffaireDto: no `type`, no `cedanteId`; nested details are partial and WITHOUT `reassuranceType`. */
export type UpdateFacultativeDataInput = Partial<Omit<FacultativeDataInput, 'reassuranceType'>>;
export type UpdateTraiteDataInput = Partial<Omit<TraiteDataInput, 'reassuranceType'>>;
export interface UpdateAffaireDto extends Partial<Omit<CreateAffaireDto, 'type' | 'cedanteId' | 'facultativeData' | 'traiteData'>> {
  facultativeData?: UpdateFacultativeDataInput;
  traiteData?: UpdateTraiteDataInput;
}

export type NegotiationSubject =
  | 'PRIME_TAUX' | 'RETENTION' | 'CAPACITE'
  | 'COMMISSION_COURTAGE' | 'PARTICIPATION_BENEFICIAIRE' | 'AUTRE';
export type NegotiationStatus = 'EN_COURS' | 'ACCEPTEE' | 'REFUSEE';
export interface AffaireNegotiation {
  id: string;
  round: number;
  date: string;
  counterparty: string;
  subject: NegotiationSubject;
  currentValue?: string | null;
  proposedValue?: string | null;
  status: NegotiationStatus;
  deadline?: string | null;
  notes?: string | null;
}

// ============================================================
// Helpers
// ============================================================

/** The API returns dates as ISO datetimes; the DTOs only accept AAAA-MM-JJ. Always normalise before sending. */
export const toCalendarDate = (value?: string | null): string => (value ? value.slice(0, 10) : '');

// ============================================================
// UI labels
// ============================================================

export const statutLabels: Record<AffaireStatut, string> = {
  [AffaireStatut.EN_COTATION]: 'En Cotation',
  [AffaireStatut.PREVISION]: 'Prévision',
  [AffaireStatut.PLACEMENT_REALISE]: 'Placement Réalisé',
};

export const statutColors: Record<AffaireStatut, string> = {
  [AffaireStatut.EN_COTATION]: 'bg-blue-100 text-blue-800',
  [AffaireStatut.PREVISION]: 'bg-yellow-100 text-yellow-800',
  [AffaireStatut.PLACEMENT_REALISE]: 'bg-green-100 text-green-800',
};

export const typeLabels: Record<AffaireType, string> = {
  [AffaireType.FACULTATIVE]: 'Facultative',
  [AffaireType.TRAITE]: 'Traité',
  [AffaireType.FAC_OB]: 'Fac-Ob',
};

export const reassuranceTypeLabels: Record<ReassuranceType, string> = {
  [ReassuranceType.PROPORTIONNEL]: 'Proportionnel',
  [ReassuranceType.NON_PROPORTIONNEL]: 'Non Proportionnel',
};

export const formeCouvertureLabels: Record<FormeCouverture, string> = {
  [FormeCouverture.QUOTA_PART]: 'Quota-Part',
  [FormeCouverture.EXCES_DE_PLEIN]: 'Excédent de Plein',
  [FormeCouverture.EXCES_DE_SINISTRES]: 'Excédent de Sinistres (XOL)',
  [FormeCouverture.STOP_LOSS]: 'Stop Loss',
};

export const periodiciteLabels: Record<Periodicite, string> = {
  [Periodicite.TRIMESTRIELLE]: 'Trimestrielle',
  [Periodicite.SEMESTRIELLE]: 'Semestrielle',
  [Periodicite.ANNUELLE]: 'Annuelle',
};

export const modeRenouvellementLabels: Record<ModeRenouvellement, string> = {
  [ModeRenouvellement.TACITE]: 'Tacite',
  [ModeRenouvellement.RESILIATION]: 'Résiliation',
  [ModeRenouvellement.NEGOCIATION]: 'Négociation',
};