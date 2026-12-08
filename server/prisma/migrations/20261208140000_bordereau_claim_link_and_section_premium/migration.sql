-- Store section-level premium inputs for treaty cession calculations.
ALTER TABLE "TraiteSection"
  ADD COLUMN "primePrevisionnelle" DECIMAL(20,3);

-- Link generated claim lines to the source payment. The nullable pair permits
-- ordinary lines; cancellation releases the link and replacement transfers it.
ALTER TABLE "BordereauLine"
  ADD COLUMN "sinistrePaymentId" TEXT,
  ADD CONSTRAINT "BordereauLine_sinistrePaymentId_fkey"
    FOREIGN KEY ("sinistrePaymentId") REFERENCES "SinistrePayment"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "BordereauLine_claim_payment_requires_reinsurer"
    CHECK ("sinistrePaymentId" IS NULL OR "reassureurId" IS NOT NULL);

CREATE UNIQUE INDEX "BordereauLine_sinistrePaymentId_reassureurId_key"
  ON "BordereauLine"("sinistrePaymentId", "reassureurId");
