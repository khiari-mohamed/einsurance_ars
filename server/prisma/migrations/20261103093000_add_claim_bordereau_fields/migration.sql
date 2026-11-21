ALTER TABLE "Sinistre" ADD COLUMN IF NOT EXISTS "numeroSinistreCedante" TEXT;
ALTER TABLE "BordereauLine" ADD COLUMN IF NOT EXISTS "numeroSinistre" TEXT;
ALTER TABLE "BordereauLine" ADD COLUMN IF NOT EXISTS "assure" TEXT;
ALTER TABLE "BordereauLine" ADD COLUMN IF NOT EXISTS "branche" TEXT;
ALTER TABLE "BordereauLine" ADD COLUMN IF NOT EXISTS "dateSinistre" TIMESTAMP(3);
ALTER TABLE "BordereauLine" ADD COLUMN IF NOT EXISTS "montantPaye100" DECIMAL(20,3);
ALTER TABLE "BordereauLine" ADD COLUMN IF NOT EXISTS "partPct" DECIMAL(7,4);
ALTER TABLE "BordereauLine" ADD COLUMN IF NOT EXISTS "montantPart" DECIMAL(20,3);

CREATE TABLE IF NOT EXISTS "SinistrePayment" (
  "id" TEXT NOT NULL,
  "sinistreId" TEXT NOT NULL,
  "montant100" DECIMAL(20,3) NOT NULL,
  "datePaiement" TIMESTAMP(3) NOT NULL,
  "exercice" INTEGER NOT NULL,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SinistrePayment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SinistrePayment_sinistreId_fkey"
    FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "SinistrePayment_sinistreId_datePaiement_idx"
  ON "SinistrePayment"("sinistreId", "datePaiement");

ALTER TABLE "NonProportionalLine" ALTER COLUMN "traiteId" DROP NOT NULL;
ALTER TABLE "NonProportionalLine" ADD COLUMN IF NOT EXISTS "facultativeId" TEXT;
ALTER TABLE "NonProportionalLine"
  ADD CONSTRAINT "NonProportionalLine_facultativeId_fkey"
  FOREIGN KEY ("facultativeId") REFERENCES "FacultativeAffaire"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "NonProportionalLine_facultativeId_ordre_idx"
  ON "NonProportionalLine"("facultativeId", "ordre");
