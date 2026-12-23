-- Compensation allocations reference the exact LettrageItem.
-- The item is the economic allocation identity; BordereauPayment is the settlement projection.
ALTER TABLE "BordereauPayment" ADD COLUMN "lettrageItemId" TEXT;

CREATE UNIQUE INDEX "BordereauPayment_lettrageItemId_key"
  ON "BordereauPayment"("lettrageItemId");

CREATE INDEX "BordereauPayment_lettrageItemId_idx"
  ON "BordereauPayment"("lettrageItemId");

ALTER TABLE "BordereauPayment"
  ADD CONSTRAINT "BordereauPayment_lettrageItemId_fkey"
  FOREIGN KEY ("lettrageItemId") REFERENCES "LettrageItem"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Direct payments reference exactly one movement and compensation references exactly one item.
-- NOT VALID preserves historical rows while enforcing all subsequently inserted/updated rows.
ALTER TABLE "BordereauPayment"
  ADD CONSTRAINT "BordereauPayment_movement_reference_contract"
  CHECK (
    ("modePaiement" = 'COMPENSATION' AND "lettrageItemId" IS NOT NULL
      AND "encaissementId" IS NULL AND "decaissementId" IS NULL)
    OR
    ("modePaiement" <> 'COMPENSATION'
      AND ("lettrageItemId" IS NULL)
      AND (("encaissementId" IS NOT NULL)::int + ("decaissementId" IS NOT NULL)::int = 1))
  ) NOT VALID;

ALTER TABLE "LettrageItem"
  ADD CONSTRAINT "LettrageItem_movement_reference_contract"
  CHECK ((("encaissementId" IS NOT NULL)::int + ("decaissementId" IS NOT NULL)::int = 1))
  NOT VALID;
