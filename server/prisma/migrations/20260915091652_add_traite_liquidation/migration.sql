-- CreateEnum
CREATE TYPE "TraiteLiquidationStatut" AS ENUM ('SIMULATION', 'VALIDEE');

-- CreateTable
CREATE TABLE "TraiteLiquidation" (
    "id" TEXT NOT NULL,
    "traiteId" TEXT NOT NULL,
    "statut" "TraiteLiquidationStatut" NOT NULL DEFAULT 'SIMULATION',
    "periodeDebut" TIMESTAMP(3) NOT NULL,
    "periodeFin" TIMESTAMP(3) NOT NULL,
    "primesCedees" DECIMAL(20,3) NOT NULL,
    "participationsBenefRecues" DECIMAL(20,3) NOT NULL,
    "interetsSurDepots" DECIMAL(20,3) NOT NULL,
    "sinistresPayes" DECIMAL(20,3) NOT NULL,
    "reservesConstituees" DECIMAL(20,3) NOT NULL,
    "reservesLibereesAnterieur" DECIMAL(20,3) NOT NULL,
    "commissionCedante" DECIMAL(20,3) NOT NULL,
    "commissionLiquidationArs" DECIMAL(20,3) NOT NULL,
    "courtage" DECIMAL(20,3) NOT NULL,
    "taxes" DECIMAL(20,3) NOT NULL,
    "pmdDeductible" DECIMAL(20,3) NOT NULL,
    "totalDebit" DECIMAL(20,3) NOT NULL,
    "totalCredit" DECIMAL(20,3) NOT NULL,
    "soldeNet" DECIMAL(20,3) NOT NULL,
    "soldeDirection" "SituationSoldeDirection" NOT NULL,
    "createdByUserId" TEXT,
    "validatedAt" TIMESTAMP(3),
    "validatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TraiteLiquidation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TraiteLiquidation_traiteId_statut_idx" ON "TraiteLiquidation"("traiteId", "statut");

-- AddForeignKey
ALTER TABLE "TraiteLiquidation" ADD CONSTRAINT "TraiteLiquidation_traiteId_fkey" FOREIGN KEY ("traiteId") REFERENCES "TraiteAffaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
