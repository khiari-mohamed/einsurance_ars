-- CreateTable
CREATE TABLE "TreatyParameterVersion" (
    "id" TEXT NOT NULL,
    "traiteId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "dateDebut" TIMESTAMP(3) NOT NULL,
    "dateFin" TIMESTAMP(3) NOT NULL,
    "tauxCommissionCedante" DECIMAL(7,4) NOT NULL,
    "tauxCommissionCourtage" DECIMAL(7,4) NOT NULL,
    "plafondGarantie" DECIMAL(20,3),
    "franchiseAbsolue" DECIMAL(20,3),
    "franchiseRelative" DECIMAL(7,4),
    "clauseParticuliere" TEXT,
    "motifModification" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TreatyParameterVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TreatyParameterVersion_traiteId_isActive_idx" ON "TreatyParameterVersion"("traiteId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "TreatyParameterVersion_traiteId_version_key" ON "TreatyParameterVersion"("traiteId", "version");

-- AddForeignKey
ALTER TABLE "TreatyParameterVersion" ADD CONSTRAINT "TreatyParameterVersion_traiteId_fkey" FOREIGN KEY ("traiteId") REFERENCES "TraiteAffaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
