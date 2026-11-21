/*
  Warnings:

  - A unique constraint covering the columns `[identifiantUnique]` on the table `Cedante` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[identifiantUnique]` on the table `Reassureur` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[sinistreId,reassureurCode]` on the table `SinistreParticipation` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "Assure" ADD COLUMN     "codeModifiedAt" TIMESTAMP(3),
ADD COLUMN     "codeModifiedBy" TEXT,
ADD COLUMN     "oldCode" TEXT;

-- AlterTable
ALTER TABLE "Cedante" ADD COLUMN     "codeModifiedAt" TIMESTAMP(3),
ADD COLUMN     "codeModifiedBy" TEXT,
ADD COLUMN     "identifiantUnique" TEXT,
ADD COLUMN     "oldCode" TEXT,
ADD COLUMN     "resident" BOOLEAN;

-- AlterTable
ALTER TABLE "CoCourtier" ADD COLUMN     "codeModifiedAt" TIMESTAMP(3),
ADD COLUMN     "codeModifiedBy" TEXT,
ADD COLUMN     "oldCode" TEXT;

-- AlterTable
ALTER TABLE "Reassureur" ADD COLUMN     "codeModifiedAt" TIMESTAMP(3),
ADD COLUMN     "codeModifiedBy" TEXT,
ADD COLUMN     "identifiantUnique" TEXT,
ADD COLUMN     "oldCode" TEXT,
ADD COLUMN     "resident" BOOLEAN;

-- CreateIndex
CREATE UNIQUE INDEX "Cedante_identifiantUnique_key" ON "Cedante"("identifiantUnique");

-- CreateIndex
CREATE INDEX "FiscalPeriod_annee_idx" ON "FiscalPeriod"("annee");

-- CreateIndex
CREATE UNIQUE INDEX "Reassureur_identifiantUnique_key" ON "Reassureur"("identifiantUnique");

-- CreateIndex
CREATE UNIQUE INDEX "SinistreParticipation_sinistreId_reassureurCode_key" ON "SinistreParticipation"("sinistreId", "reassureurCode");
