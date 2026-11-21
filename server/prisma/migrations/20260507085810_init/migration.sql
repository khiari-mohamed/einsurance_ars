-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('DIRECTION_COMMERCIALE', 'DIRECTION_REASSURANCE', 'DIRECTION_GENERALE', 'DAF', 'SERVICE_IRDS', 'SUPER_ADMIN');

-- CreateEnum
CREATE TYPE "AffaireStatut" AS ENUM ('EN_COTATION', 'PREVISION', 'PLACEMENT_REALISE');

-- CreateEnum
CREATE TYPE "AffaireType" AS ENUM ('FACULTATIVE', 'TRAITE');

-- CreateEnum
CREATE TYPE "ModePaiement" AS ENUM ('PAR_AFFAIRE', 'PAR_SITUATION');

-- CreateEnum
CREATE TYPE "ReassuranceType" AS ENUM ('PROPORTIONNEL', 'NON_PROPORTIONNEL');

-- CreateEnum
CREATE TYPE "FormeCouverture" AS ENUM ('QUOTA_PART', 'EXCES_DE_PLEIN', 'EXCES_DE_SINISTRES', 'STOP_LOSS');

-- CreateEnum
CREATE TYPE "Periodicite" AS ENUM ('TRIMESTRIELLE', 'SEMESTRIELLE', 'ANNUELLE');

-- CreateEnum
CREATE TYPE "ModeRenouvellement" AS ENUM ('TACITE', 'RESILIATION', 'NEGOCIATION');

-- CreateEnum
CREATE TYPE "SinistreStatut" AS ENUM ('DECLARE', 'EN_COURS_VALIDATION', 'VALIDE', 'REJETE', 'DECLARE_REASSUREURS', 'EN_RECUPERATION', 'RECUPERE', 'CLOS');

-- CreateEnum
CREATE TYPE "CashCallStatut" AS ENUM ('DECLENCHE', 'REINSUREUR_CONTACTE', 'EN_ATTENTE_PAIEMENT', 'PAIEMENT_RECU', 'LETTRE');

-- CreateEnum
CREATE TYPE "RecoveryMethod" AS ENUM ('ENCAISSEMENT_DIRECT', 'COMPENSATION');

-- CreateEnum
CREATE TYPE "FinancialPartyType" AS ENUM ('ASSURE', 'CEDANTE', 'REASSUREUR', 'CO_COURTIER', 'BANQUE_ARS');

-- CreateEnum
CREATE TYPE "FinancialMovementType" AS ENUM ('ENCAISSEMENT', 'DECAISSEMENT');

-- CreateEnum
CREATE TYPE "SettlementMode" AS ENUM ('PAR_AFFAIRE', 'PAR_SITUATION');

-- CreateEnum
CREATE TYPE "SituationSoldeDirection" AS ENUM ('CEDANTE_DOIT', 'ARS_DOIT', 'EQUILIBRE');

-- CreateEnum
CREATE TYPE "OrdreVirementStatut" AS ENUM ('BROUILLON', 'VALIDE', 'EXECUTE', 'SWIFT_RECU');

-- CreateEnum
CREATE TYPE "JournalEntryStatut" AS ENUM ('BROUILLON', 'VALIDE');

-- CreateEnum
CREATE TYPE "JournalEntryType" AS ENUM ('PASSATION_CA_FACULTATIVE', 'PASSATION_CA_TRAITE', 'ENCAISSEMENT_PRIME_CEDEE', 'REGLEMENT_REASSUREUR', 'GAIN_DE_CHANGE', 'PERTE_DE_CHANGE', 'SAP_RECONSTITUTION', 'LIQUIDATION_TRAITE');

-- CreateEnum
CREATE TYPE "BordereauType" AS ENUM ('CESSION_CEDANTE', 'CESSION_REASSUREUR', 'SINISTRE_FACULTATIVE', 'SITUATION_TRAITE', 'FACTURE_DEPOT_PRIME');

-- CreateEnum
CREATE TYPE "BordereauStatut" AS ENUM ('BROUILLON', 'EMIS', 'ACQUITTE');

-- CreateEnum
CREATE TYPE "DocumentStatut" AS ENUM ('MANQUANT', 'EN_ATTENTE', 'RECU', 'REJETE');

-- CreateEnum
CREATE TYPE "DocumentEntityType" AS ENUM ('ASSURE', 'CEDANTE', 'REASSUREUR', 'CO_COURTIER', 'AFFAIRE', 'SINISTRE', 'ENCAISSEMENT', 'DECAISSEMENT', 'ORDRE_PAIEMENT', 'BORDEREAU');

-- CreateEnum
CREATE TYPE "CommissionMode" AS ENUM ('CALCULABLE', 'FORFAITAIRE');

-- CreateEnum
CREATE TYPE "FxGainLossType" AS ENUM ('GAIN', 'PERTE');

-- CreateEnum
CREATE TYPE "WorkflowTaskType" AS ENUM ('VALIDATION_SINISTRE', 'CASH_CALL_FOLLOW_UP', 'RENOUVELLEMENT_TRAITE', 'SAP_ANNUEL_31_DEC', 'AVIS_SINISTRE_REASSUREUR', 'SITUATION_A_COMPILER', 'INTER_DEPARTEMENT_HANDOFF');

-- CreateEnum
CREATE TYPE "WorkflowTaskStatut" AS ENUM ('EN_ATTENTE', 'EN_COURS', 'COMPLETE', 'ANNULE');

-- CreateEnum
CREATE TYPE "IntegrationExportFormat" AS ENUM ('TXT', 'EXCEL');

-- CreateTable
CREATE TABLE "CompanyProfile" (
    "id" TEXT NOT NULL,
    "raisonSociale" TEXT NOT NULL,
    "adresse" TEXT,
    "ville" TEXT,
    "codePostal" TEXT,
    "pays" TEXT DEFAULT 'Tunisie',
    "formeJuridique" TEXT,
    "capitalSocial" DECIMAL(20,3),
    "rne" TEXT,
    "objetSocial" TEXT,
    "representantsLegaux" TEXT[],
    "matriculeFiscal" TEXT,
    "regimeFiscal" TEXT,
    "assujettieATVA" BOOLEAN NOT NULL DEFAULT false,
    "tauxTVA" DECIMAL(5,2),
    "autresTaxes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyBankAccount" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "banque" TEXT NOT NULL,
    "agence" TEXT,
    "rib" TEXT NOT NULL,
    "swift" TEXT,
    "currency" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyBankAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyContact" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "poste" TEXT,
    "telephone" TEXT,
    "email" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyFreeField" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "valeur" TEXT,
    "ordre" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CompanyFreeField_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PasswordPolicy" (
    "id" TEXT NOT NULL,
    "longueurMin" INTEGER NOT NULL DEFAULT 8,
    "requireUppercase" BOOLEAN NOT NULL DEFAULT true,
    "requireNumber" BOOLEAN NOT NULL DEFAULT true,
    "requireSymbol" BOOLEAN NOT NULL DEFAULT true,
    "expirationJours" INTEGER NOT NULL DEFAULT 90,
    "maxTentatives" INTEGER NOT NULL DEFAULT 5,
    "dureeLockoutMinutes" INTEGER NOT NULL DEFAULT 30,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PasswordPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrinterConfig" (
    "id" TEXT NOT NULL,
    "reportType" TEXT NOT NULL,
    "printerName" TEXT,
    "paperFormat" TEXT DEFAULT 'A4',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrinterConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Currency" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Currency_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExchangeRate" (
    "id" TEXT NOT NULL,
    "currencyId" TEXT NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "tauxRealisation" DECIMAL(15,6) NOT NULL,
    "tauxReglement" DECIMAL(15,6),
    "dateEffet" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'BCT',
    "isMonthly" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExchangeRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "prenom" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isLocked" BOOLEAN NOT NULL DEFAULT false,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "passwordExpiresAt" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "modulePermissions" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefreshToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Sequence" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "lastValue" INTEGER NOT NULL DEFAULT 0,
    "prefix" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Sequence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Contact" (
    "id" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "prenom" TEXT,
    "poste" TEXT,
    "telephone" TEXT,
    "email" TEXT,
    "assureId" TEXT,
    "cedanteId" TEXT,
    "reassureurId" TEXT,
    "coCourtId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankAccount" (
    "id" TEXT NOT NULL,
    "banque" TEXT NOT NULL,
    "agence" TEXT,
    "rib" TEXT NOT NULL,
    "swift" TEXT,
    "currency" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "cedanteId" TEXT,
    "reassureurId" TEXT,
    "coCourtId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Assure" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "raisonSociale" TEXT NOT NULL,
    "rne" TEXT,
    "formeJuridique" TEXT,
    "adresse" TEXT,
    "pays" TEXT,
    "capital" DECIMAL(20,3),
    "freeFields" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Assure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Cedante" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "compteComptable" TEXT NOT NULL,
    "isAccountLocked" BOOLEAN NOT NULL DEFAULT false,
    "raisonSociale" TEXT NOT NULL,
    "rne" TEXT,
    "formeJuridique" TEXT,
    "adresse" TEXT,
    "pays" TEXT,
    "capital" DECIMAL(20,3),
    "freeFields" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Cedante_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Reassureur" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "compteComptable" TEXT NOT NULL,
    "isAccountLocked" BOOLEAN NOT NULL DEFAULT false,
    "raisonSociale" TEXT NOT NULL,
    "rne" TEXT,
    "formeJuridique" TEXT,
    "adresse" TEXT,
    "pays" TEXT,
    "capital" DECIMAL(20,3),
    "freeFields" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Reassureur_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoCourtier" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "compteComptable" TEXT NOT NULL,
    "isAccountLocked" BOOLEAN NOT NULL DEFAULT false,
    "raisonSociale" TEXT NOT NULL,
    "rne" TEXT,
    "formeJuridique" TEXT,
    "adresse" TEXT,
    "pays" TEXT,
    "capital" DECIMAL(20,3),
    "freeFields" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoCourtier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Affaire" (
    "id" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "statut" "AffaireStatut" NOT NULL DEFAULT 'EN_COTATION',
    "type" "AffaireType" NOT NULL,
    "modePaiement" "ModePaiement" NOT NULL DEFAULT 'PAR_AFFAIRE',
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "cedanteId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Affaire_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AffaireReassureur" (
    "id" TEXT NOT NULL,
    "affaireId" TEXT NOT NULL,
    "reassureurId" TEXT NOT NULL,
    "partPct" DECIMAL(7,4) NOT NULL,
    "isLeader" BOOLEAN NOT NULL DEFAULT false,
    "commissionMode" "CommissionMode" NOT NULL DEFAULT 'CALCULABLE',
    "tauxCommissionArs" DECIMAL(7,4),
    "commissionForfait" DECIMAL(20,3),
    "primeBrute" DECIMAL(20,3),
    "commissionArs" DECIMAL(20,3),
    "commissionCedante" DECIMAL(20,3),
    "primeNetteCedante" DECIMAL(20,3),
    "primeNetteReassureur" DECIMAL(20,3),

    CONSTRAINT "AffaireReassureur_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FacultativeAffaire" (
    "id" TEXT NOT NULL,
    "affaireId" TEXT NOT NULL,
    "reassuranceType" "ReassuranceType" NOT NULL,
    "assureId" TEXT NOT NULL,
    "numeroPoliceCedante" TEXT,
    "dateEffet" TIMESTAMP(3) NOT NULL,
    "dateEcheance" TIMESTAMP(3) NOT NULL,
    "modeRenouvellement" "ModeRenouvellement",
    "paysAssure" TEXT,
    "branche" TEXT,
    "produit" TEXT,
    "garantie" TEXT,
    "prime100Pct" DECIMAL(20,3) NOT NULL,
    "tauxPrime" DECIMAL(7,4),
    "tauxCession" DECIMAL(7,4) NOT NULL,
    "primeCedee" DECIMAL(20,3),
    "tauxCommissionCedante" DECIMAL(7,4),
    "commissionCedante" DECIMAL(20,3),

    CONSTRAINT "FacultativeAffaire_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GuaranteeLine" (
    "id" TEXT NOT NULL,
    "facultativeId" TEXT NOT NULL,
    "garantie" TEXT NOT NULL,
    "capitauxAssures100" DECIMAL(20,3) NOT NULL,
    "ordre" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "GuaranteeLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TraiteAffaire" (
    "id" TEXT NOT NULL,
    "affaireId" TEXT NOT NULL,
    "referenceTraite" TEXT,
    "reassuranceType" "ReassuranceType" NOT NULL,
    "formeCouverture" "FormeCouverture",
    "dateEffet" TIMESTAMP(3) NOT NULL,
    "dateEcheance" TIMESTAMP(3) NOT NULL,
    "modeRenouvellement" "ModeRenouvellement",
    "dateAvisResiliation" TIMESTAMP(3),
    "zoneGeographique" TEXT,
    "branche" TEXT,
    "produit" TEXT,
    "garantie" TEXT,
    "periodicite" "Periodicite" NOT NULL DEFAULT 'TRIMESTRIELLE',
    "primePrevisionnelle" DECIMAL(20,3),
    "pmd" DECIMAL(20,3),
    "tauxCommissionCedante" DECIMAL(7,4),
    "commissionLiquidationArs" DECIMAL(20,3),
    "seuilNotification" DECIMAL(20,3),
    "renewalReminderSent" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "TraiteAffaire_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TreatyAccountRubrique" (
    "id" TEXT NOT NULL,
    "traiteId" TEXT NOT NULL,
    "rubrique" TEXT NOT NULL,
    "compteReference" TEXT NOT NULL,
    "ordre" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TreatyAccountRubrique_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PmdInstalment" (
    "id" TEXT NOT NULL,
    "traiteId" TEXT NOT NULL,
    "numeroTranche" INTEGER NOT NULL,
    "dateEcheance" TIMESTAMP(3) NOT NULL,
    "montant" DECIMAL(20,3) NOT NULL,
    "tauxDeduction" DECIMAL(7,4),
    "isPaid" BOOLEAN NOT NULL DEFAULT false,
    "paidAt" TIMESTAMP(3),

    CONSTRAINT "PmdInstalment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Sinistre" (
    "id" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "affaireId" TEXT NOT NULL,
    "statut" "SinistreStatut" NOT NULL DEFAULT 'DECLARE',
    "numerPolice" TEXT,
    "periodeCouverture" TEXT,
    "dateDeclaration" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dateSurvenance" TIMESTAMP(3) NOT NULL,
    "reglementExerciceN" DECIMAL(20,3),
    "cumulReglementAnterieurs" DECIMAL(20,3),
    "reserves" DECIMAL(20,3),
    "partReassureurs" DECIMAL(20,3),
    "sap" DECIMAL(20,3),
    "appelAuComptant" BOOLEAN NOT NULL DEFAULT false,
    "recoveryMethod" "RecoveryMethod",
    "recoveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Sinistre_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SinistreEvent" (
    "id" TEXT NOT NULL,
    "sinistreId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" TEXT,
    "actorLabel" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SinistreEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SinistreParticipation" (
    "id" TEXT NOT NULL,
    "sinistreId" TEXT NOT NULL,
    "reassureurCode" TEXT NOT NULL,
    "partPct" DECIMAL(7,4) NOT NULL,
    "montantPart" DECIMAL(20,3),
    "isNotified" BOOLEAN NOT NULL DEFAULT false,
    "notifiedAt" TIMESTAMP(3),

    CONSTRAINT "SinistreParticipation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashCall" (
    "id" TEXT NOT NULL,
    "sinistreId" TEXT NOT NULL,
    "statut" "CashCallStatut" NOT NULL DEFAULT 'DECLENCHE',
    "montantDemande" DECIMAL(20,3) NOT NULL,
    "montantRecu" DECIMAL(20,3),
    "dateDeclenche" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "datePaiement" TIMESTAMP(3),
    "notes" TEXT,
    "encaissementId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CashCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SinistreAudit" (
    "id" TEXT NOT NULL,
    "sinistreId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SinistreAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Encaissement" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "affaireId" TEXT,
    "partyType" "FinancialPartyType" NOT NULL,
    "cedanteId" TEXT,
    "assureLabel" TEXT,
    "montant" DECIMAL(20,3) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "tauxRealisation" DECIMAL(15,6),
    "montantTnd" DECIMAL(20,3),
    "stepNumber" INTEGER,
    "dateEncaissement" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "description" TEXT,
    "settlementId" TEXT,
    "bankMovementId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Encaissement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Decaissement" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "affaireId" TEXT,
    "partyType" "FinancialPartyType" NOT NULL,
    "reassureurCode" TEXT,
    "coCourtId" TEXT,
    "montant" DECIMAL(20,3) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "tauxReglement" DECIMAL(15,6),
    "montantTnd" DECIMAL(20,3),
    "stepNumber" INTEGER,
    "dateDecaissement" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "description" TEXT,
    "ordrePaiementId" TEXT,
    "settlementId" TEXT,
    "bankMovementId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Decaissement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Settlement" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "mode" "SettlementMode" NOT NULL,
    "affaireId" TEXT,
    "situationId" TEXT,
    "montant" DECIMAL(20,3) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "tauxRealisation" DECIMAL(15,6),
    "tauxReglement" DECIMAL(15,6),
    "montantTnd" DECIMAL(20,3),
    "dateSettlement" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Settlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Situation" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "cedanteId" TEXT NOT NULL,
    "traiteId" TEXT,
    "dateDebut" TIMESTAMP(3) NOT NULL,
    "dateFin" TIMESTAMP(3) NOT NULL,
    "periodicite" "Periodicite",
    "totalDebit" DECIMAL(20,3),
    "totalCredit" DECIMAL(20,3),
    "soldeNet" DECIMAL(20,3),
    "soldeDirection" "SituationSoldeDirection",
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Situation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SituationLine" (
    "id" TEXT NOT NULL,
    "situationId" TEXT NOT NULL,
    "affaireId" TEXT NOT NULL,
    "debit" DECIMAL(20,3),
    "credit" DECIMAL(20,3),
    "solde" DECIMAL(20,3),
    "description" TEXT,

    CONSTRAINT "SituationLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrdrePaiement" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "statut" "OrdreVirementStatut" NOT NULL DEFAULT 'BROUILLON',
    "beneficiaire" TEXT NOT NULL,
    "bankAccountId" TEXT,
    "montant" DECIMAL(20,3) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "referenceAffaire" TEXT,
    "referenceBordereau" TEXT,
    "dateExecution" TIMESTAMP(3),
    "signataires" TEXT[],
    "swiftReceived" BOOLEAN NOT NULL DEFAULT false,
    "swiftDocumentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrdrePaiement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lettrage" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "cedanteId" TEXT,
    "reassureurCode" TEXT,
    "montantEncaisse" DECIMAL(20,3) NOT NULL,
    "montantLettre" DECIMAL(20,3),
    "residuel" DECIMAL(20,3),
    "dateLettre" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isComplete" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Lettrage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LettrageItem" (
    "id" TEXT NOT NULL,
    "lettrageId" TEXT NOT NULL,
    "bordereauId" TEXT,
    "encaissementId" TEXT,
    "montant" DECIMAL(20,3) NOT NULL,
    "isLettre" BOOLEAN NOT NULL DEFAULT false,
    "lettreAt" TIMESTAMP(3),

    CONSTRAINT "LettrageItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankMovement" (
    "id" TEXT NOT NULL,
    "movement_type" "FinancialMovementType" NOT NULL,
    "montant" DECIMAL(20,3) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "dateValeur" TIMESTAMP(3) NOT NULL,
    "reference" TEXT,
    "description" TEXT,
    "isReconciled" BOOLEAN NOT NULL DEFAULT false,
    "reconciledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FxGainLoss" (
    "id" TEXT NOT NULL,
    "type" "FxGainLossType" NOT NULL,
    "encaissementId" TEXT,
    "decaissementId" TEXT,
    "settlementId" TEXT,
    "tauxRealisation" DECIMAL(15,6) NOT NULL,
    "tauxReglement" DECIMAL(15,6) NOT NULL,
    "montantDevise" DECIMAL(20,3) NOT NULL,
    "differenceRate" DECIMAL(15,6) NOT NULL,
    "montantDiff" DECIMAL(20,3) NOT NULL,
    "exchangeRateId" TEXT,
    "journalEntryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FxGainLoss_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanComptable" (
    "id" TEXT NOT NULL,
    "compte" TEXT NOT NULL,
    "libelle" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "classe" TEXT NOT NULL,
    "isAuxiliary" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanComptable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuxiliaryAccount" (
    "id" TEXT NOT NULL,
    "planComptableId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "libelle" TEXT NOT NULL,
    "cedanteId" TEXT,
    "reassureurId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuxiliaryAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FiscalPeriod" (
    "id" TEXT NOT NULL,
    "annee" INTEGER NOT NULL,
    "mois" INTEGER,
    "dateDebut" TIMESTAMP(3) NOT NULL,
    "dateFin" TIMESTAMP(3) NOT NULL,
    "isClosed" BOOLEAN NOT NULL DEFAULT false,
    "closedAt" TIMESTAMP(3),
    "closedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FiscalPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalEntry" (
    "id" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "statut" "JournalEntryStatut" NOT NULL DEFAULT 'BROUILLON',
    "type" "JournalEntryType" NOT NULL,
    "affaireId" TEXT,
    "sinistreId" TEXT,
    "bordereauId" TEXT,
    "fiscalPeriodId" TEXT,
    "validatedAt" TIMESTAMP(3),
    "validatedBy" TEXT,
    "description" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "integrationExportId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalLine" (
    "id" TEXT NOT NULL,
    "journalEntryId" TEXT NOT NULL,
    "planComptableId" TEXT NOT NULL,
    "auxiliaryId" TEXT,
    "cedanteId" TEXT,
    "reassureurId" TEXT,
    "debit" DECIMAL(20,3),
    "credit" DECIMAL(20,3),
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "montantDevise" DECIMAL(20,3),
    "tauxChange" DECIMAL(15,6),
    "libelle" TEXT,
    "ordre" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "JournalLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegrationExport" (
    "id" TEXT NOT NULL,
    "format" "IntegrationExportFormat" NOT NULL,
    "fileName" TEXT,
    "filePath" TEXT,
    "dateExport" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nombreEntrees" INTEGER NOT NULL DEFAULT 0,
    "exportedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntegrationExport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Bordereau" (
    "id" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "type" "BordereauType" NOT NULL,
    "statut" "BordereauStatut" NOT NULL DEFAULT 'BROUILLON',
    "affaireId" TEXT,
    "situationId" TEXT,
    "cedanteId" TEXT,
    "reassureurCode" TEXT,
    "dateEmission" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "datePeriodeDebut" TIMESTAMP(3),
    "datePeriodeFin" TIMESTAMP(3),
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "montantTotal" DECIMAL(20,3),
    "montantEnLettres" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Bordereau_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BordereauLine" (
    "id" TEXT NOT NULL,
    "bordereauId" TEXT NOT NULL,
    "libelle" TEXT NOT NULL,
    "couverture" TEXT,
    "periodeDebut" TIMESTAMP(3),
    "periodeFin" TIMESTAMP(3),
    "capitaux100" DECIMAL(20,3),
    "prime100" DECIMAL(20,3),
    "tauxCession" DECIMAL(7,4),
    "primeBrute" DECIMAL(20,3),
    "commissionCedante" DECIMAL(20,3),
    "commissionCourtage" DECIMAL(20,3),
    "primeNette" DECIMAL(20,3),
    "sinistresPayes" DECIMAL(20,3),
    "recConstitues" DECIMAL(20,3),
    "sapConstitues" DECIMAL(20,3),
    "participationsBenef" DECIMAL(20,3),
    "taxes" DECIMAL(20,3),
    "brokerage" DECIMAL(20,3),
    "primesCedees" DECIMAL(20,3),
    "recLiberes" DECIMAL(20,3),
    "sapLiberes" DECIMAL(20,3),
    "interets" DECIMAL(20,3),
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "ordre" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BordereauLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "originalName" TEXT,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "filePath" TEXT NOT NULL,
    "documentType" TEXT,
    "statut" "DocumentStatut" NOT NULL DEFAULT 'EN_ATTENTE',
    "isLatestVersion" BOOLEAN NOT NULL DEFAULT true,
    "versionNumber" INTEGER NOT NULL DEFAULT 1,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentVersion" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "filePath" TEXT NOT NULL,
    "uploadedById" TEXT,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentLink" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "entityType" "DocumentEntityType" NOT NULL,
    "assureId" TEXT,
    "cedanteId" TEXT,
    "reassureurId" TEXT,
    "coCourtId" TEXT,
    "affaireId" TEXT,
    "sinistreId" TEXT,
    "encaissementId" TEXT,
    "decaissementId" TEXT,
    "ordrePaiementId" TEXT,
    "bordereauId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentChecklist" (
    "id" TEXT NOT NULL,
    "affaireId" TEXT NOT NULL,
    "completionPct" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentChecklist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentChecklistItem" (
    "id" TEXT NOT NULL,
    "checklistId" TEXT NOT NULL,
    "documentType" TEXT NOT NULL,
    "libelle" TEXT NOT NULL,
    "isMandatory" BOOLEAN NOT NULL DEFAULT true,
    "statut" "DocumentStatut" NOT NULL DEFAULT 'MANQUANT',
    "documentId" TEXT,
    "receivedAt" TIMESTAMP(3),
    "ordre" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "DocumentChecklistItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentShare" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "sharedWithUserId" TEXT,
    "sharedWithEmail" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentShare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentAccessLog" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentAccessLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowTask" (
    "id" TEXT NOT NULL,
    "type" "WorkflowTaskType" NOT NULL,
    "statut" "WorkflowTaskStatut" NOT NULL DEFAULT 'EN_ATTENTE',
    "affaireId" TEXT,
    "situationId" TEXT,
    "assignedToId" TEXT,
    "createdById" TEXT,
    "description" TEXT,
    "dueDate" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BudgetTarget" (
    "id" TEXT NOT NULL,
    "annee" INTEGER NOT NULL,
    "mois" INTEGER,
    "cedanteId" TEXT,
    "reassureurCode" TEXT,
    "targetCA" DECIMAL(20,3) NOT NULL,
    "actualCA" DECIMAL(20,3),
    "variancePct" DECIMAL(7,4),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BudgetTarget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "before" JSONB,
    "after" JSONB,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CompanyProfile_rne_key" ON "CompanyProfile"("rne");

-- CreateIndex
CREATE UNIQUE INDEX "Currency_code_key" ON "Currency"("code");

-- CreateIndex
CREATE INDEX "ExchangeRate_currencyCode_dateEffet_idx" ON "ExchangeRate"("currencyCode", "dateEffet");

-- CreateIndex
CREATE UNIQUE INDEX "ExchangeRate_currencyCode_dateEffet_key" ON "ExchangeRate"("currencyCode", "dateEffet");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshToken_token_key" ON "RefreshToken"("token");

-- CreateIndex
CREATE UNIQUE INDEX "Sequence_entityType_key" ON "Sequence"("entityType");

-- CreateIndex
CREATE UNIQUE INDEX "Assure_code_key" ON "Assure"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Assure_rne_key" ON "Assure"("rne");

-- CreateIndex
CREATE UNIQUE INDEX "Cedante_code_key" ON "Cedante"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Cedante_compteComptable_key" ON "Cedante"("compteComptable");

-- CreateIndex
CREATE UNIQUE INDEX "Cedante_rne_key" ON "Cedante"("rne");

-- CreateIndex
CREATE UNIQUE INDEX "Reassureur_code_key" ON "Reassureur"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Reassureur_compteComptable_key" ON "Reassureur"("compteComptable");

-- CreateIndex
CREATE UNIQUE INDEX "CoCourtier_code_key" ON "CoCourtier"("code");

-- CreateIndex
CREATE UNIQUE INDEX "CoCourtier_compteComptable_key" ON "CoCourtier"("compteComptable");

-- CreateIndex
CREATE UNIQUE INDEX "Affaire_numero_key" ON "Affaire"("numero");

-- CreateIndex
CREATE INDEX "Affaire_cedanteId_statut_idx" ON "Affaire"("cedanteId", "statut");

-- CreateIndex
CREATE INDEX "Affaire_type_statut_idx" ON "Affaire"("type", "statut");

-- CreateIndex
CREATE INDEX "AffaireReassureur_affaireId_idx" ON "AffaireReassureur"("affaireId");

-- CreateIndex
CREATE UNIQUE INDEX "AffaireReassureur_affaireId_reassureurId_key" ON "AffaireReassureur"("affaireId", "reassureurId");

-- CreateIndex
CREATE UNIQUE INDEX "FacultativeAffaire_affaireId_key" ON "FacultativeAffaire"("affaireId");

-- CreateIndex
CREATE UNIQUE INDEX "TraiteAffaire_affaireId_key" ON "TraiteAffaire"("affaireId");

-- CreateIndex
CREATE UNIQUE INDEX "Sinistre_numero_key" ON "Sinistre"("numero");

-- CreateIndex
CREATE INDEX "Sinistre_affaireId_statut_idx" ON "Sinistre"("affaireId", "statut");

-- CreateIndex
CREATE INDEX "SinistreEvent_sinistreId_date_idx" ON "SinistreEvent"("sinistreId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "CashCall_sinistreId_key" ON "CashCall"("sinistreId");

-- CreateIndex
CREATE UNIQUE INDEX "Encaissement_reference_key" ON "Encaissement"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "Decaissement_reference_key" ON "Decaissement"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "Settlement_reference_key" ON "Settlement"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "Situation_reference_key" ON "Situation"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "OrdrePaiement_reference_key" ON "OrdrePaiement"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "Lettrage_reference_key" ON "Lettrage"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "FxGainLoss_encaissementId_key" ON "FxGainLoss"("encaissementId");

-- CreateIndex
CREATE UNIQUE INDEX "FxGainLoss_decaissementId_key" ON "FxGainLoss"("decaissementId");

-- CreateIndex
CREATE UNIQUE INDEX "FxGainLoss_settlementId_key" ON "FxGainLoss"("settlementId");

-- CreateIndex
CREATE UNIQUE INDEX "PlanComptable_compte_key" ON "PlanComptable"("compte");

-- CreateIndex
CREATE UNIQUE INDEX "AuxiliaryAccount_planComptableId_code_key" ON "AuxiliaryAccount"("planComptableId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "FiscalPeriod_annee_mois_key" ON "FiscalPeriod"("annee", "mois");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_numero_key" ON "JournalEntry"("numero");

-- CreateIndex
CREATE INDEX "JournalEntry_statut_type_idx" ON "JournalEntry"("statut", "type");

-- CreateIndex
CREATE INDEX "JournalEntry_affaireId_idx" ON "JournalEntry"("affaireId");

-- CreateIndex
CREATE INDEX "JournalEntry_fiscalPeriodId_idx" ON "JournalEntry"("fiscalPeriodId");

-- CreateIndex
CREATE UNIQUE INDEX "Bordereau_numero_key" ON "Bordereau"("numero");

-- CreateIndex
CREATE INDEX "Bordereau_affaireId_type_idx" ON "Bordereau"("affaireId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentChecklist_affaireId_key" ON "DocumentChecklist"("affaireId");

-- CreateIndex
CREATE INDEX "WorkflowTask_assignedToId_statut_idx" ON "WorkflowTask"("assignedToId", "statut");

-- CreateIndex
CREATE UNIQUE INDEX "BudgetTarget_annee_mois_cedanteId_reassureurCode_key" ON "BudgetTarget"("annee", "mois", "cedanteId", "reassureurCode");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "AuditLog_userId_createdAt_idx" ON "AuditLog"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "CompanyBankAccount" ADD CONSTRAINT "CompanyBankAccount_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "CompanyProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyContact" ADD CONSTRAINT "CompanyContact_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "CompanyProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyFreeField" ADD CONSTRAINT "CompanyFreeField_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "CompanyProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExchangeRate" ADD CONSTRAINT "ExchangeRate_currencyId_fkey" FOREIGN KEY ("currencyId") REFERENCES "Currency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_assureId_fkey" FOREIGN KEY ("assureId") REFERENCES "Assure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_coCourtId_fkey" FOREIGN KEY ("coCourtId") REFERENCES "CoCourtier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_coCourtId_fkey" FOREIGN KEY ("coCourtId") REFERENCES "CoCourtier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Affaire" ADD CONSTRAINT "Affaire_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AffaireReassureur" ADD CONSTRAINT "AffaireReassureur_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AffaireReassureur" ADD CONSTRAINT "AffaireReassureur_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultativeAffaire" ADD CONSTRAINT "FacultativeAffaire_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultativeAffaire" ADD CONSTRAINT "FacultativeAffaire_assureId_fkey" FOREIGN KEY ("assureId") REFERENCES "Assure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuaranteeLine" ADD CONSTRAINT "GuaranteeLine_facultativeId_fkey" FOREIGN KEY ("facultativeId") REFERENCES "FacultativeAffaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TraiteAffaire" ADD CONSTRAINT "TraiteAffaire_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatyAccountRubrique" ADD CONSTRAINT "TreatyAccountRubrique_traiteId_fkey" FOREIGN KEY ("traiteId") REFERENCES "TraiteAffaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PmdInstalment" ADD CONSTRAINT "PmdInstalment_traiteId_fkey" FOREIGN KEY ("traiteId") REFERENCES "TraiteAffaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sinistre" ADD CONSTRAINT "Sinistre_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreEvent" ADD CONSTRAINT "SinistreEvent_sinistreId_fkey" FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreEvent" ADD CONSTRAINT "SinistreEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreParticipation" ADD CONSTRAINT "SinistreParticipation_sinistreId_fkey" FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashCall" ADD CONSTRAINT "CashCall_sinistreId_fkey" FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreAudit" ADD CONSTRAINT "SinistreAudit_sinistreId_fkey" FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Encaissement" ADD CONSTRAINT "Encaissement_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Encaissement" ADD CONSTRAINT "Encaissement_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Encaissement" ADD CONSTRAINT "Encaissement_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "Settlement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Encaissement" ADD CONSTRAINT "Encaissement_bankMovementId_fkey" FOREIGN KEY ("bankMovementId") REFERENCES "BankMovement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decaissement" ADD CONSTRAINT "Decaissement_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decaissement" ADD CONSTRAINT "Decaissement_ordrePaiementId_fkey" FOREIGN KEY ("ordrePaiementId") REFERENCES "OrdrePaiement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decaissement" ADD CONSTRAINT "Decaissement_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "Settlement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decaissement" ADD CONSTRAINT "Decaissement_bankMovementId_fkey" FOREIGN KEY ("bankMovementId") REFERENCES "BankMovement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Settlement" ADD CONSTRAINT "Settlement_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Settlement" ADD CONSTRAINT "Settlement_situationId_fkey" FOREIGN KEY ("situationId") REFERENCES "Situation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Situation" ADD CONSTRAINT "Situation_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Situation" ADD CONSTRAINT "Situation_traiteId_fkey" FOREIGN KEY ("traiteId") REFERENCES "TraiteAffaire"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SituationLine" ADD CONSTRAINT "SituationLine_situationId_fkey" FOREIGN KEY ("situationId") REFERENCES "Situation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SituationLine" ADD CONSTRAINT "SituationLine_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdrePaiement" ADD CONSTRAINT "OrdrePaiement_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LettrageItem" ADD CONSTRAINT "LettrageItem_lettrageId_fkey" FOREIGN KEY ("lettrageId") REFERENCES "Lettrage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LettrageItem" ADD CONSTRAINT "LettrageItem_bordereauId_fkey" FOREIGN KEY ("bordereauId") REFERENCES "Bordereau"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LettrageItem" ADD CONSTRAINT "LettrageItem_encaissementId_fkey" FOREIGN KEY ("encaissementId") REFERENCES "Encaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FxGainLoss" ADD CONSTRAINT "FxGainLoss_encaissementId_fkey" FOREIGN KEY ("encaissementId") REFERENCES "Encaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FxGainLoss" ADD CONSTRAINT "FxGainLoss_decaissementId_fkey" FOREIGN KEY ("decaissementId") REFERENCES "Decaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FxGainLoss" ADD CONSTRAINT "FxGainLoss_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "Settlement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FxGainLoss" ADD CONSTRAINT "FxGainLoss_exchangeRateId_fkey" FOREIGN KEY ("exchangeRateId") REFERENCES "ExchangeRate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FxGainLoss" ADD CONSTRAINT "FxGainLoss_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuxiliaryAccount" ADD CONSTRAINT "AuxiliaryAccount_planComptableId_fkey" FOREIGN KEY ("planComptableId") REFERENCES "PlanComptable"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuxiliaryAccount" ADD CONSTRAINT "AuxiliaryAccount_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuxiliaryAccount" ADD CONSTRAINT "AuxiliaryAccount_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_sinistreId_fkey" FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_bordereauId_fkey" FOREIGN KEY ("bordereauId") REFERENCES "Bordereau"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_fiscalPeriodId_fkey" FOREIGN KEY ("fiscalPeriodId") REFERENCES "FiscalPeriod"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_integrationExportId_fkey" FOREIGN KEY ("integrationExportId") REFERENCES "IntegrationExport"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_planComptableId_fkey" FOREIGN KEY ("planComptableId") REFERENCES "PlanComptable"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_auxiliaryId_fkey" FOREIGN KEY ("auxiliaryId") REFERENCES "AuxiliaryAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bordereau" ADD CONSTRAINT "Bordereau_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bordereau" ADD CONSTRAINT "Bordereau_situationId_fkey" FOREIGN KEY ("situationId") REFERENCES "Situation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BordereauLine" ADD CONSTRAINT "BordereauLine_bordereauId_fkey" FOREIGN KEY ("bordereauId") REFERENCES "Bordereau"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_assureId_fkey" FOREIGN KEY ("assureId") REFERENCES "Assure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_coCourtId_fkey" FOREIGN KEY ("coCourtId") REFERENCES "CoCourtier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_sinistreId_fkey" FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_encaissementId_fkey" FOREIGN KEY ("encaissementId") REFERENCES "Encaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_decaissementId_fkey" FOREIGN KEY ("decaissementId") REFERENCES "Decaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_ordrePaiementId_fkey" FOREIGN KEY ("ordrePaiementId") REFERENCES "OrdrePaiement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_bordereauId_fkey" FOREIGN KEY ("bordereauId") REFERENCES "Bordereau"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentChecklistItem" ADD CONSTRAINT "DocumentChecklistItem_checklistId_fkey" FOREIGN KEY ("checklistId") REFERENCES "DocumentChecklist"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentShare" ADD CONSTRAINT "DocumentShare_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentAccessLog" ADD CONSTRAINT "DocumentAccessLog_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowTask" ADD CONSTRAINT "WorkflowTask_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowTask" ADD CONSTRAINT "WorkflowTask_situationId_fkey" FOREIGN KEY ("situationId") REFERENCES "Situation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowTask" ADD CONSTRAINT "WorkflowTask_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowTask" ADD CONSTRAINT "WorkflowTask_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
