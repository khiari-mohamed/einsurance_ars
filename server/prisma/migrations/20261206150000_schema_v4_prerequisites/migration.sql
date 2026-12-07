-- Prisma schema-v4 prerequisite objects absent from the pre-contract migration history.
-- This is additive: it creates only the nine missing tables and their new enum types.
BEGIN;

-- CreateEnum
CREATE TYPE "UserFonction" AS ENUM ('CHARGE_DOSSIER', 'DIRECTEUR_TECHNIQUE', 'SERVICE_FINANCIER', 'SERVICE_COMPTABLE', 'RESPONSABLE_FINANCIER');

-- CreateEnum
CREATE TYPE "AffaireOrigine" AS ENUM ('NOUVELLE', 'RENOUVELLEMENT');

-- CreateEnum
CREATE TYPE "PayeurPrime" AS ENUM ('ASSURE', 'CEDANTE');

-- CreateEnum
CREATE TYPE "CotationReponse" AS ENUM ('EN_ATTENTE', 'OFFRE', 'REFUS', 'SANS_REPONSE');

-- CreateEnum
CREATE TYPE "AffaireValidationGate" AS ENUM ('COTATION', 'BORDEREAUX');

-- CreateEnum
CREATE TYPE "ValidationDecision" AS ENUM ('VALIDE', 'REFUSE');

-- CreateEnum
CREATE TYPE "TiersCategorie" AS ENUM ('REASSUREUR', 'COMPAGNIE_ASSURANCE', 'COURTIER_REASSURANCE', 'CLIENT');

-- CreateEnum
CREATE TYPE "SinistreEventType" AS ENUM ('DECLARATION_RECUE', 'REGLEMENT_CEDANTE_VERIFIE', 'VALIDATION_DEMANDEE', 'VALIDE', 'REJETE', 'ENREGISTRE', 'DECLARE_REASSUREUR', 'RELANCE_REASSUREUR', 'REPONSE_REASSUREUR', 'BORDEREAU_SINISTRE_SIGNE_RECU', 'DEMANDE_REGLEMENT', 'COMPTABILISE', 'APPEL_COMPTANT_DECLENCHE', 'RECUPERATION_ENCAISSEE', 'RECUPERATION_COMPENSEE', 'SAP_DECLARE', 'MISE_A_JOUR', 'FLUX_COMPTABILISES', 'CLOS', 'AUTRE');

-- CreateEnum
CREATE TYPE "NotificationRelay" AS ENUM ('CEDANTE_VERS_ARS', 'ARS_VERS_REASSUREUR');

-- CreateEnum
CREATE TYPE "CashCallInitiateur" AS ENUM ('CEDANTE', 'ARS');

-- CreateEnum
CREATE TYPE "SinistreRecoveryStatut" AS ENUM ('ATTENDU', 'RECU', 'COMPENSE', 'ANNULE');

-- CreateEnum
CREATE TYPE "FluxFacStep" AS ENUM ('ENC_ASSURE', 'DEC_CEDANTE_100', 'ENC_CEDANTE_NET', 'DEC_REASSUREURS');

-- CreateEnum
CREATE TYPE "SituationCote" AS ENUM ('CEDANTE', 'REASSUREUR');

-- CreateEnum
CREATE TYPE "BordereauEmetteur" AS ENUM ('ARS', 'CEDANTE_LOCALE');

-- CreateEnum
CREATE TYPE "DocumentTypeCode" AS ENUM ('NOTE_SYNTHESE', 'SLIP_COTATION', 'ORDRE_ASSURANCE', 'SLIP_COUVERTURE', 'BORDEREAU_CESSION_CEDANTE', 'BORDEREAU_CESSION_REASSUREUR', 'CONVENTION_CEDANTE', 'CONVENTION_REASSUREUR', 'CONVENTION_CO_COURTIER', 'DECLARATION_SINISTRE', 'BORDEREAU_SINISTRE_SIGNE', 'SWIFT', 'CONTRAT', 'KYC', 'AUTRE');

-- CreateEnum
CREATE TYPE "FxSens" AS ENUM ('CREANCE', 'DETTE');

-- CreateEnum
CREATE TYPE "DataTransferDirection" AS ENUM ('IMPORT', 'EXPORT');

-- CreateEnum
CREATE TYPE "DataTransferFormat" AS ENUM ('TXT', 'EXCEL', 'PDF');

-- CreateEnum
CREATE TYPE "DataTransferStatut" AS ENUM ('EN_COURS', 'TERMINE', 'PARTIEL', 'ECHEC');

-- CreateEnum
CREATE TYPE "BackupType" AS ENUM ('MANUELLE', 'PROGRAMMEE');

-- CreateEnum
CREATE TYPE "BackupStatut" AS ENUM ('EN_COURS', 'REUSSI', 'ECHEC');

-- CreateTable
CREATE TABLE "DataTransferJob" (
    "id" TEXT NOT NULL,
    "direction" "DataTransferDirection" NOT NULL,
    "format" "DataTransferFormat" NOT NULL,
    "entite" TEXT NOT NULL,
    "fileName" TEXT,
    "filePath" TEXT,
    "statut" "DataTransferStatut" NOT NULL DEFAULT 'EN_COURS',
    "rowsTotal" INTEGER NOT NULL DEFAULT 0,
    "rowsOk" INTEGER NOT NULL DEFAULT 0,
    "rowsError" INTEGER NOT NULL DEFAULT 0,
    "errorReport" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "DataTransferJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BackupJob" (
    "id" TEXT NOT NULL,
    "type" "BackupType" NOT NULL,
    "statut" "BackupStatut" NOT NULL DEFAULT 'EN_COURS',
    "schedule" TEXT,
    "filePath" TEXT,
    "sizeBytes" BIGINT,
    "errorMessage" TEXT,
    "createdById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "BackupJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AffaireValidation" (
    "id" TEXT NOT NULL,
    "affaireId" TEXT NOT NULL,
    "gate" "AffaireValidationGate" NOT NULL,
    "decision" "ValidationDecision" NOT NULL,
    "decidedByUserId" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "motif" TEXT,

    CONSTRAINT "AffaireValidation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CotationRequest" (
    "id" TEXT NOT NULL,
    "affaireId" TEXT NOT NULL,
    "reassureurId" TEXT NOT NULL,
    "viaFilialeAon" BOOLEAN NOT NULL DEFAULT false,
    "dateEnvoi" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dateReponse" TIMESTAMP(3),
    "reponse" "CotationReponse" NOT NULL DEFAULT 'EN_ATTENTE',
    "partOfferte" DECIMAL(7,4),
    "tauxOffert" DECIMAL(7,4),
    "primeOfferte" DECIMAL(20,3),
    "conditions" TEXT,
    "slipDocumentId" TEXT,
    "retourAuMarcheAt" TIMESTAMP(3),
    "isRetained" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "CotationRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AffaireCoCourtier" (
    "id" TEXT NOT NULL,
    "affaireId" TEXT NOT NULL,
    "coCourtId" TEXT NOT NULL,
    "tauxPartage" DECIMAL(7,4),
    "notes" TEXT,

    CONSTRAINT "AffaireCoCourtier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TraiteSection" (
    "id" TEXT NOT NULL,
    "traiteId" TEXT NOT NULL,
    "libelle" TEXT NOT NULL,
    "formeCouverture" "FormeCouverture" NOT NULL,
    "branche" TEXT,
    "anneeSouscription" INTEGER NOT NULL,
    "retention" DECIMAL(20,3),
    "capacite" DECIMAL(20,3),
    "rubriqueId" TEXT,
    "ordre" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TraiteSection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TraiteSectionPlacement" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "reassureurId" TEXT NOT NULL,
    "partPct" DECIMAL(7,4) NOT NULL,
    "tauxCommissionCedante" DECIMAL(7,4),
    "tauxCommissionArs" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "isLeader" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "TraiteSectionPlacement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SinistreSap" (
    "id" TEXT NOT NULL,
    "sinistreId" TEXT NOT NULL,
    "exercice" INTEGER NOT NULL,
    "dateArrete" TIMESTAMP(3) NOT NULL,
    "reserves" DECIMAL(20,3) NOT NULL,
    "sap" DECIMAL(20,3) NOT NULL,
    "declaredAt" TIMESTAMP(3),

    CONSTRAINT "SinistreSap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SinistreRecovery" (
    "id" TEXT NOT NULL,
    "sinistreId" TEXT NOT NULL,
    "reassureurId" TEXT NOT NULL,
    "methode" "RecoveryMethod" NOT NULL,
    "statut" "SinistreRecoveryStatut" NOT NULL DEFAULT 'ATTENDU',
    "montant" DECIMAL(20,3) NOT NULL,
    "currency" TEXT NOT NULL,
    "dateRecovery" TIMESTAMP(3),
    "cashCallId" TEXT,
    "encaissementId" TEXT,
    "compensationDecaissementId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SinistreRecovery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DataTransferJob_direction_createdAt_idx" ON "DataTransferJob"("direction", "createdAt");

-- CreateIndex
CREATE INDEX "DataTransferJob_createdById_idx" ON "DataTransferJob"("createdById");

-- CreateIndex
CREATE INDEX "BackupJob_type_startedAt_idx" ON "BackupJob"("type", "startedAt");

-- CreateIndex
CREATE INDEX "BackupJob_createdById_idx" ON "BackupJob"("createdById");

-- CreateIndex
CREATE INDEX "AffaireValidation_affaireId_gate_idx" ON "AffaireValidation"("affaireId", "gate");

-- CreateIndex
CREATE INDEX "AffaireValidation_decidedByUserId_idx" ON "AffaireValidation"("decidedByUserId");

-- CreateIndex
CREATE INDEX "CotationRequest_affaireId_reponse_idx" ON "CotationRequest"("affaireId", "reponse");

-- CreateIndex
CREATE INDEX "CotationRequest_slipDocumentId_idx" ON "CotationRequest"("slipDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "CotationRequest_affaireId_reassureurId_key" ON "CotationRequest"("affaireId", "reassureurId");

-- CreateIndex
CREATE INDEX "AffaireCoCourtier_coCourtId_idx" ON "AffaireCoCourtier"("coCourtId");

-- CreateIndex
CREATE UNIQUE INDEX "AffaireCoCourtier_affaireId_coCourtId_key" ON "AffaireCoCourtier"("affaireId", "coCourtId");

-- CreateIndex
CREATE INDEX "TraiteSection_traiteId_ordre_idx" ON "TraiteSection"("traiteId", "ordre");

-- CreateIndex
CREATE INDEX "TraiteSection_rubriqueId_idx" ON "TraiteSection"("rubriqueId");

-- CreateIndex
CREATE INDEX "TraiteSectionPlacement_reassureurId_idx" ON "TraiteSectionPlacement"("reassureurId");

-- CreateIndex
CREATE UNIQUE INDEX "TraiteSectionPlacement_sectionId_reassureurId_key" ON "TraiteSectionPlacement"("sectionId", "reassureurId");

-- CreateIndex
CREATE UNIQUE INDEX "SinistreSap_sinistreId_exercice_key" ON "SinistreSap"("sinistreId", "exercice");

-- CreateIndex
CREATE INDEX "SinistreRecovery_sinistreId_idx" ON "SinistreRecovery"("sinistreId");

-- CreateIndex
CREATE INDEX "SinistreRecovery_reassureurId_idx" ON "SinistreRecovery"("reassureurId");

-- CreateIndex
CREATE INDEX "SinistreRecovery_cashCallId_idx" ON "SinistreRecovery"("cashCallId");

-- CreateIndex
CREATE INDEX "SinistreRecovery_encaissementId_idx" ON "SinistreRecovery"("encaissementId");

-- CreateIndex
CREATE INDEX "SinistreRecovery_compensationDecaissementId_idx" ON "SinistreRecovery"("compensationDecaissementId");

-- AddForeignKey
ALTER TABLE "DataTransferJob" ADD CONSTRAINT "DataTransferJob_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BackupJob" ADD CONSTRAINT "BackupJob_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AffaireValidation" ADD CONSTRAINT "AffaireValidation_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AffaireValidation" ADD CONSTRAINT "AffaireValidation_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotationRequest" ADD CONSTRAINT "CotationRequest_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotationRequest" ADD CONSTRAINT "CotationRequest_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CotationRequest" ADD CONSTRAINT "CotationRequest_slipDocumentId_fkey" FOREIGN KEY ("slipDocumentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AffaireCoCourtier" ADD CONSTRAINT "AffaireCoCourtier_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AffaireCoCourtier" ADD CONSTRAINT "AffaireCoCourtier_coCourtId_fkey" FOREIGN KEY ("coCourtId") REFERENCES "CoCourtier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TraiteSection" ADD CONSTRAINT "TraiteSection_traiteId_fkey" FOREIGN KEY ("traiteId") REFERENCES "TraiteAffaire"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TraiteSection" ADD CONSTRAINT "TraiteSection_rubriqueId_fkey" FOREIGN KEY ("rubriqueId") REFERENCES "TreatyAccountRubrique"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TraiteSectionPlacement" ADD CONSTRAINT "TraiteSectionPlacement_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "TraiteSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TraiteSectionPlacement" ADD CONSTRAINT "TraiteSectionPlacement_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreSap" ADD CONSTRAINT "SinistreSap_sinistreId_fkey" FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreRecovery" ADD CONSTRAINT "SinistreRecovery_sinistreId_fkey" FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreRecovery" ADD CONSTRAINT "SinistreRecovery_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreRecovery" ADD CONSTRAINT "SinistreRecovery_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreRecovery" ADD CONSTRAINT "SinistreRecovery_cashCallId_fkey" FOREIGN KEY ("cashCallId") REFERENCES "CashCall"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreRecovery" ADD CONSTRAINT "SinistreRecovery_encaissementId_fkey" FOREIGN KEY ("encaissementId") REFERENCES "Encaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreRecovery" ADD CONSTRAINT "SinistreRecovery_compensationDecaissementId_fkey" FOREIGN KEY ("compensationDecaissementId") REFERENCES "Decaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
