CREATE TABLE "NonProportionalPlacement" (
  "id" TEXT NOT NULL,
  "lineId" TEXT NOT NULL,
  "reassureurId" TEXT NOT NULL,
  "partPct" DECIMAL(7,4) NOT NULL,
  "tauxCommissionCedante" DECIMAL(7,4) NOT NULL DEFAULT 0,
  "tauxCommissionArs" DECIMAL(7,4) NOT NULL DEFAULT 0,
  "primePourOrdre" DECIMAL(20,3) NOT NULL,
  "commissionCedante" DECIMAL(20,3) NOT NULL,
  "commissionArs" DECIMAL(20,3) NOT NULL,
  "primeNette" DECIMAL(20,3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "NonProportionalPlacement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "NonProportionalPlacement_lineId_fkey" FOREIGN KEY ("lineId")
    REFERENCES "NonProportionalLine"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "NonProportionalPlacement_reassureurId_fkey" FOREIGN KEY ("reassureurId")
    REFERENCES "Reassureur"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "NonProportionalPlacement_lineId_reassureurId_key"
  ON "NonProportionalPlacement"("lineId", "reassureurId");

CREATE TABLE "NonProportionalInstallment" (
  "id" TEXT NOT NULL,
  "placementId" TEXT NOT NULL,
  "numeroTranche" INTEGER NOT NULL,
  "dateEcheance" TIMESTAMP(3) NOT NULL,
  "primeBrute" DECIMAL(20,3) NOT NULL,
  "commissionCedante" DECIMAL(20,3) NOT NULL,
  "commissionArs" DECIMAL(20,3) NOT NULL,
  "primeNette" DECIMAL(20,3) NOT NULL,
  CONSTRAINT "NonProportionalInstallment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "NonProportionalInstallment_placementId_fkey" FOREIGN KEY ("placementId")
    REFERENCES "NonProportionalPlacement"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "NonProportionalInstallment_placementId_numeroTranche_key"
  ON "NonProportionalInstallment"("placementId", "numeroTranche");
CREATE INDEX "NonProportionalInstallment_dateEcheance_idx"
  ON "NonProportionalInstallment"("dateEcheance");
