-- CreateEnum
CREATE TYPE "DecaissementStatut" AS ENUM ('BROUILLON', 'APPROUVE', 'EXECUTE', 'REJETE');

-- AlterTable
ALTER TABLE "AffaireReassureur" ADD COLUMN     "commissionDecaissementId" TEXT,
ADD COLUMN     "commissionPaidAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Decaissement" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedByUserId" TEXT,
ADD COLUMN     "executedAt" TIMESTAMP(3),
ADD COLUMN     "rejectionReason" TEXT,
ADD COLUMN     "statut" "DecaissementStatut" NOT NULL DEFAULT 'BROUILLON';

-- AlterTable
ALTER TABLE "Encaissement" ADD COLUMN     "isValidated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "validatedAt" TIMESTAMP(3),
ADD COLUMN     "validatedByUserId" TEXT;

-- AlterTable
ALTER TABLE "OrdrePaiement" ADD COLUMN     "dateValidation" TIMESTAMP(3),
ADD COLUMN     "validatedByUserId" TEXT;

-- AlterTable
ALTER TABLE "Settlement" ADD COLUMN     "validatedAt" TIMESTAMP(3),
ADD COLUMN     "validatedByUserId" TEXT;
