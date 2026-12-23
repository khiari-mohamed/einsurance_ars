-- Preserve compensation history: a LettrageItem cannot be detached by deleting the payment.
ALTER TABLE "BordereauPayment"
  DROP CONSTRAINT IF EXISTS "BordereauPayment_lettrageItemId_fkey";

ALTER TABLE "BordereauPayment"
  ADD CONSTRAINT "BordereauPayment_lettrageItemId_fkey"
  FOREIGN KEY ("lettrageItemId") REFERENCES "LettrageItem"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- The lookup index is redundant when lettrageItemId is unique.
DROP INDEX IF EXISTS "BordereauPayment_lettrageItemId_idx";

-- Compensation item must belong to the payment's Bordereau and carry one movement.
CREATE OR REPLACE FUNCTION ars_bordereau_payment_lettrage_item_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_bordereau text;
  v_encaissement text;
  v_decaissement text;
BEGIN
  IF NEW."lettrageItemId" IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT "bordereauId", "encaissementId", "decaissementId"
    INTO v_bordereau, v_encaissement, v_decaissement
    FROM "LettrageItem"
   WHERE "id" = NEW."lettrageItemId";

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LettrageItem % does not exist', NEW."lettrageItemId" USING ERRCODE = '23503';
  END IF;
  IF v_bordereau IS DISTINCT FROM NEW."bordereauId" THEN
    RAISE EXCEPTION 'LettrageItem belongs to another Bordereau' USING ERRCODE = '23514';
  END IF;
  IF NEW."modePaiement" <> 'COMPENSATION'
     OR NEW."encaissementId" IS NOT NULL
     OR NEW."decaissementId" IS NOT NULL
     OR NEW."lettrageId" IS NULL THEN
    RAISE EXCEPTION 'Invalid compensation payment reference' USING ERRCODE = '23514';
  END IF;
  IF (v_encaissement IS NULL) = (v_decaissement IS NULL) THEN
    RAISE EXCEPTION 'LettrageItem must reference exactly one financial movement' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_bordereau_payment_lettrage_item_guard ON "BordereauPayment";
CREATE TRIGGER ars_bordereau_payment_lettrage_item_guard
  BEFORE INSERT OR UPDATE OF "bordereauId", "modePaiement", "encaissementId", "decaissementId",
                              "lettrageId", "lettrageItemId"
  ON "BordereauPayment"
  FOR EACH ROW EXECUTE FUNCTION ars_bordereau_payment_lettrage_item_guard();
