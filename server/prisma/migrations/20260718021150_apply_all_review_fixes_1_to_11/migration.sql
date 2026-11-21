/*
  Warnings:

  - Made the column `rne` on table `CompanyProfile` required. This step will fail if there are existing NULL values in that column.

*/
-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "BordereauType" ADD VALUE 'NOTE_DE_CREDIT';
ALTER TYPE "BordereauType" ADD VALUE 'ETAT_DE_TRANSFERT';
ALTER TYPE "BordereauType" ADD VALUE 'SITUATION_FINANCIERE';
ALTER TYPE "BordereauType" ADD VALUE 'FACTURE_PRIME_REASSURANCE_DEPOT';
ALTER TYPE "BordereauType" ADD VALUE 'FACTURE_PRIME_REASSURANCE_AJUSTEMENT';

-- AlterTable
ALTER TABLE "Assure" ADD COLUMN     "deviseParDefaut" TEXT DEFAULT 'TND';

-- AlterTable
ALTER TABLE "Cedante" ADD COLUMN     "deviseParDefaut" TEXT DEFAULT 'TND';

-- AlterTable
ALTER TABLE "CoCourtier" ADD COLUMN     "deviseParDefaut" TEXT DEFAULT 'TND';

-- AlterTable
ALTER TABLE "CompanyProfile" ALTER COLUMN "rne" SET NOT NULL;

-- AlterTable
ALTER TABLE "Reassureur" ADD COLUMN     "deviseParDefaut" TEXT DEFAULT 'TND',
ADD COLUMN     "plafondParticipation" DECIMAL(20,3),
ADD COLUMN     "rating" TEXT;

-- CreateTable
CREATE TABLE "CodeRegistry" (
    "code" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CodeRegistry_pkey" PRIMARY KEY ("code")
);

-- CreateIndex
CREATE INDEX "CodeRegistry_entityType_idx" ON "CodeRegistry"("entityType");
