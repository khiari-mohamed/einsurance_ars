-- CreateEnum
CREATE TYPE "SinistreSource" AS ENUM ('CEDANTE', 'CLIENT');

-- AlterEnum
ALTER TYPE "SinistreEventType" ADD VALUE 'REGLEMENT_EXTOURNE';
ALTER TYPE "SinistreEventType" ADD VALUE 'RECUPERATION_ANNULEE';
ALTER TYPE "SinistreEventType" ADD VALUE 'FONDS_RECUS_NOTIFIES';
ALTER TYPE "SinistreEventType" ADD VALUE 'TRANSFERT_FONDS_ORDONNE';
ALTER TYPE "SinistreEventType" ADD VALUE 'FONDS_TRANSFERES_CEDANTE';

-- AlterEnum
ALTER TYPE "WorkflowTaskType" ADD VALUE 'SINISTRE_TRANSFERT_FONDS';

-- DropIndex
DROP INDEX "BordereauLine_sinistrePaymentId_reassureurId_key";
DROP INDEX "CashCall_sinistreId_key";
DROP INDEX "SinistreParticipation_sinistreId_reassureurId_key";
DROP INDEX "SinistrePaymentParticipation_paymentId_reassureurId_key";

-- AlterTable
ALTER TABLE "Bordereau" ADD COLUMN "dateSurvenance" TIMESTAMP(3);
ALTER TABLE "BordereauLine" ADD COLUMN "layerId" TEXT;

-- AlterTable
ALTER TABLE "Sinistre"
  ADD COLUMN "avisEvaluatedAt" TIMESTAMP(3),
  ADD COLUMN "avisMontantEvalue" DECIMAL(20,3),
  ADD COLUMN "lossEventId" TEXT,
  ADD COLUMN "seuilNotificationApplique" DECIMAL(20,3),
  ADD COLUMN "seuilVersionId" TEXT,
  ADD COLUMN "sourceDeclaration" "SinistreSource" NOT NULL DEFAULT 'CEDANTE';

ALTER TABLE "SinistreParticipation" ADD COLUMN "layerId" TEXT;
ALTER TABLE "SinistrePayment"
  ADD COLUMN "createdByUserId" TEXT,
  ADD COLUMN "reversalOfId" TEXT,
  ADD COLUMN "reversalReason" TEXT;
ALTER TABLE "SinistrePaymentParticipation" ADD COLUMN "layerId" TEXT;
ALTER TABLE "SinistreRecovery"
  ADD COLUMN "annuleAt" TIMESTAMP(3),
  ADD COLUMN "annuleByUserId" TEXT,
  ADD COLUMN "annuleReason" TEXT,
  ADD COLUMN "layerId" TEXT;

-- CreateTable
CREATE TABLE "LossEvent" (
  "id" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "libelle" TEXT NOT NULL,
  "dateDebut" TIMESTAMP(3) NOT NULL,
  "dateFin" TIMESTAMP(3),
  "description" TEXT,
  "createdByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LossEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LossEvent_reference_key" ON "LossEvent"("reference");
CREATE INDEX "LossEvent_dateDebut_idx" ON "LossEvent"("dateDebut");
CREATE INDEX "LossEvent_createdByUserId_idx" ON "LossEvent"("createdByUserId");

CREATE INDEX "BordereauLine_sinistrePaymentId_idx" ON "BordereauLine"("sinistrePaymentId");
CREATE INDEX "BordereauLine_layerId_idx" ON "BordereauLine"("layerId");
CREATE INDEX "CashCall_sinistreId_statut_idx" ON "CashCall"("sinistreId", "statut");
CREATE INDEX "Sinistre_lossEventId_idx" ON "Sinistre"("lossEventId");
CREATE INDEX "Sinistre_seuilVersionId_idx" ON "Sinistre"("seuilVersionId");
CREATE INDEX "Sinistre_numeroSinistreCedante_idx" ON "Sinistre"("numeroSinistreCedante");
CREATE INDEX "SinistreParticipation_sinistreId_idx" ON "SinistreParticipation"("sinistreId");
CREATE INDEX "SinistreParticipation_layerId_idx" ON "SinistreParticipation"("layerId");
CREATE INDEX "SinistrePayment_reversalOfId_idx" ON "SinistrePayment"("reversalOfId");
CREATE INDEX "SinistrePayment_createdByUserId_idx" ON "SinistrePayment"("createdByUserId");
CREATE INDEX "SinistrePaymentParticipation_paymentId_idx" ON "SinistrePaymentParticipation"("paymentId");
CREATE INDEX "SinistrePaymentParticipation_layerId_idx" ON "SinistrePaymentParticipation"("layerId");
CREATE INDEX "SinistreRecovery_layerId_idx" ON "SinistreRecovery"("layerId");
CREATE INDEX "SinistreRecovery_annuleByUserId_idx" ON "SinistreRecovery"("annuleByUserId");

ALTER TABLE "LossEvent"
  ADD CONSTRAINT "LossEvent_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Sinistre"
  ADD CONSTRAINT "Sinistre_lossEventId_fkey"
  FOREIGN KEY ("lossEventId") REFERENCES "LossEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Sinistre"
  ADD CONSTRAINT "Sinistre_seuilVersionId_fkey"
  FOREIGN KEY ("seuilVersionId") REFERENCES "TreatyParameterVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SinistreParticipation"
  ADD CONSTRAINT "SinistreParticipation_layerId_fkey"
  FOREIGN KEY ("layerId") REFERENCES "NonProportionalLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SinistrePayment"
  ADD CONSTRAINT "SinistrePayment_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SinistrePayment"
  ADD CONSTRAINT "SinistrePayment_reversalOfId_fkey"
  FOREIGN KEY ("reversalOfId") REFERENCES "SinistrePayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SinistrePaymentParticipation"
  ADD CONSTRAINT "SinistrePaymentParticipation_layerId_fkey"
  FOREIGN KEY ("layerId") REFERENCES "NonProportionalLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SinistreRecovery"
  ADD CONSTRAINT "SinistreRecovery_layerId_fkey"
  FOREIGN KEY ("layerId") REFERENCES "NonProportionalLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SinistreRecovery"
  ADD CONSTRAINT "SinistreRecovery_annuleByUserId_fkey"
  FOREIGN KEY ("annuleByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BordereauLine"
  ADD CONSTRAINT "BordereauLine_layerId_fkey"
  FOREIGN KEY ("layerId") REFERENCES "NonProportionalLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
