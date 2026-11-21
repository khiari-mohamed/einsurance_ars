CREATE TABLE "NonProportionalLine" (
    "id" TEXT NOT NULL,
    "traiteId" TEXT NOT NULL,
    "ordre" INTEGER NOT NULL DEFAULT 0,
    "priorite" DECIMAL(20,3) NOT NULL,
    "pmd" DECIMAL(20,3) NOT NULL,
    "portee" DECIMAL(20,3) NOT NULL,
    "epi" DECIMAL(20,3) NOT NULL,
    "tauxPrime" DECIMAL(7,4) NOT NULL,
    "tauxCommissionCedante" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "tauxCommissionArs" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "primeAnnuelle" DECIMAL(20,3) NOT NULL,
    "commissionCedante" DECIMAL(20,3) NOT NULL DEFAULT 0,
    "commissionArs" DECIMAL(20,3) NOT NULL DEFAULT 0,
    "primeNette" DECIMAL(20,3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NonProportionalLine_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "NonProportionalLine"
  ADD CONSTRAINT "NonProportionalLine_traiteId_fkey"
  FOREIGN KEY ("traiteId") REFERENCES "TraiteAffaire"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "NonProportionalLine_traiteId_ordre_idx" ON "NonProportionalLine"("traiteId", "ordre");
