-- V5: strengthen compensation payment/item consistency and reconcile parent Lettrage/amount.
CREATE OR REPLACE FUNCTION ars_bordereau_payment_lettrage_item_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_bordereau text;
  v_encaissement text;
  v_decaissement text;
  v_parent_lettrage text;
  v_item_amount decimal(20,3);
BEGIN
  IF NEW."lettrageItemId" IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT "bordereauId", "encaissementId", "decaissementId", "lettrageId", "montant"
    INTO v_bordereau, v_encaissement, v_decaissement, v_parent_lettrage, v_item_amount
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
     OR NEW."lettrageId" IS NULL
     OR NEW."lettrageId" IS DISTINCT FROM v_parent_lettrage THEN
    RAISE EXCEPTION 'Invalid compensation Lettrage/LettrageItem reference' USING ERRCODE = '23514';
  END IF;
  IF NEW."montant" IS DISTINCT FROM v_item_amount THEN
    RAISE EXCEPTION 'Compensation payment amount differs from LettrageItem amount' USING ERRCODE = '23514';
  END IF;
  IF (v_encaissement IS NULL) = (v_decaissement IS NULL) THEN
    RAISE EXCEPTION 'LettrageItem must reference exactly one financial movement' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_bordereau_payment_lettrage_item_guard ON "BordereauPayment";
CREATE TRIGGER ars_bordereau_payment_lettrage_item_guard
  BEFORE INSERT OR UPDATE OF "bordereauId", "modePaiement", "encaissementId", "decaissementId",
                              "lettrageId", "lettrageItemId", "montant"
  ON "BordereauPayment"
  FOR EACH ROW EXECUTE FUNCTION ars_bordereau_payment_lettrage_item_guard();

-- Item mutation is checked after the projection exists: parent/amount/bordereau changes are prohibited.
CREATE OR REPLACE FUNCTION ars_letrrage_item_payment_immutability_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "BordereauPayment" WHERE "lettrageItemId" = OLD."id")
     AND ROW(NEW."lettrageId", NEW."bordereauId", NEW."encaissementId", NEW."decaissementId", NEW."montant")
         IS DISTINCT FROM
         ROW(OLD."lettrageId", OLD."bordereauId", OLD."encaissementId", OLD."decaissementId", OLD."montant") THEN
    RAISE EXCEPTION 'LettrageItem with a payment projection cannot be changed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_letrrage_item_payment_immutability_guard ON "LettrageItem";
CREATE TRIGGER ars_letrrage_item_payment_immutability_guard
  BEFORE UPDATE OF "lettrageId", "bordereauId", "encaissementId", "decaissementId", "montant"
  ON "LettrageItem"
  FOR EACH ROW EXECUTE FUNCTION ars_letrrage_item_payment_immutability_guard();
