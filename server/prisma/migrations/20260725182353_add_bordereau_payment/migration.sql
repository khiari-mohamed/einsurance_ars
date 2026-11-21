-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('VIREMENT', 'CHEQUE', 'TRAITE', 'COMPENSATION', 'AUTRE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "BordereauStatut" ADD VALUE 'EN_VALIDATION';
ALTER TYPE "BordereauStatut" ADD VALUE 'VALIDE';
ALTER TYPE "BordereauStatut" ADD VALUE 'ARCHIVE';

-- AlterTable
ALTER TABLE "Bordereau" ADD COLUMN     "createdByUserId" TEXT,
ADD COLUMN     "dateEnvoi" TIMESTAMP(3),
ADD COLUMN     "dateLimitePaiement" TIMESTAMP(3),
ADD COLUMN     "dateValidation" TIMESTAMP(3),
ADD COLUMN     "montantRegle" DECIMAL(20,3) NOT NULL DEFAULT 0,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "recipients" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "rejectionReason" TEXT,
ADD COLUMN     "validatedByUserId" TEXT;

-- CreateTable
CREATE TABLE "BordereauPayment" (
    "id" TEXT NOT NULL,
    "bordereauId" TEXT NOT NULL,
    "montant" DECIMAL(20,3) NOT NULL,
    "modePaiement" "PaymentMode" NOT NULL,
    "datePaiement" TIMESTAMP(3) NOT NULL,
    "referenceBancaire" TEXT,
    "notes" TEXT,
    "recordedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BordereauPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BordereauPayment_bordereauId_idx" ON "BordereauPayment"("bordereauId");

-- CreateIndex
CREATE INDEX "Bordereau_statut_dateLimitePaiement_idx" ON "Bordereau"("statut", "dateLimitePaiement");

-- CreateIndex
CREATE INDEX "Bordereau_cedanteId_idx" ON "Bordereau"("cedanteId");

-- CreateIndex
CREATE INDEX "Bordereau_reassureurCode_idx" ON "Bordereau"("reassureurCode");

-- AddForeignKey
ALTER TABLE "BordereauPayment" ADD CONSTRAINT "BordereauPayment_bordereauId_fkey" FOREIGN KEY ("bordereauId") REFERENCES "Bordereau"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
