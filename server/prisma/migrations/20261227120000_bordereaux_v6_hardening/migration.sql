-- V6: enforce compensation reference and canonical item/payment consistency.
-- Existing historical rows are not guessed or rewritten. The trigger is fail-close
-- for every new or updated compensation record.

CREATE OR REPLACE FUNCTION ars_bordereau_payment_reference_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_bordereau text;
  v_lettrage text;
  v_encaissement text;
  v_decaissement text;
  v_amount decimal(20,3);
BEGIN
  IF NEW."modePaiement" = 'COMPENSATION' THEN
    IF NEW."lettrageItemId" IS NULL THEN
      RAISE EXCEPTION 'Compensation payment requires lettrageItemId' USING ERRCODE = '23514';
    END IF;
    IF NEW."encaissementId" IS NOT NULL OR NEW."decaissementId" IS NOT NULL THEN
      RAISE EXCEPTION 'Compensation payment cannot carry direct movement references' USING ERRCODE = '23514';
    END IF;

    SELECT "bordereauId", "lettrageId", "encaissementId", "decaissementId", "montant"
      INTO v_bordereau, v_lettrage, v_encaissement, v_decaissement, v_amount
      FROM "LettrageItem"
     WHERE "id" = NEW."lettrageItemId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'LettrageItem does not exist' USING ERRCODE = '23503';
    END IF;
    IF v_bordereau IS DISTINCT FROM NEW."bordereauId"
       OR v_lettrage IS DISTINCT FROM NEW."lettrageId"
       OR v_amount IS DISTINCT FROM NEW."montant" THEN
      RAISE EXCEPTION 'Compensation payment does not match LettrageItem' USING ERRCODE = '23514';
    END IF;
    IF (v_encaissement IS NULL) = (v_decaissement IS NULL) THEN
      RAISE EXCEPTION 'LettrageItem must reference exactly one movement' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF NEW."lettrageItemId" IS NOT NULL OR NEW."lettrageId" IS NOT NULL THEN
      RAISE EXCEPTION 'Direct payment cannot carry compensation references' USING ERRCODE = '23514';
    END IF;
    IF ((NEW."encaissementId" IS NOT NULL)::int + (NEW."decaissementId" IS NOT NULL)::int) <> 1 THEN
      RAISE EXCEPTION 'Direct payment requires exactly one Encaissement or Decaissement' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_bordereau_payment_reference_guard ON "BordereauPayment";
CREATE TRIGGER ars_bordereau_payment_reference_guard
  BEFORE INSERT OR UPDATE OF
    "modePaiement", "montant", "bordereauId", "encaissementId", "decaissementId",
    "lettrageId", "lettrageItemId"
  ON "BordereauPayment"
  FOR EACH ROW EXECUTE FUNCTION ars_bordereau_payment_reference_guard();

-- Direction/ownership guard for direct and compensation projections.
CREATE OR REPLACE FUNCTION ars_bordereau_payment_direction_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_type "BordereauType";
  v_cedante text;
  v_reassureur text;
  v_party text;
  v_enc_cedante text;
  v_dec_reassureur text;
  v_enc_currency text;
  v_dec_currency text;
  v_currency text;
  v_item_enc text;
  v_item_dec text;
BEGIN
  SELECT "type", "cedanteId", "reassureurId", "currency"
    INTO v_type, v_cedante, v_reassureur, v_currency
    FROM "Bordereau"
   WHERE "id" = NEW."bordereauId";

  IF NEW."encaissementId" IS NOT NULL THEN
    SELECT "partyType"::text, "cedanteId", "currency"
      INTO v_party, v_enc_cedante, v_enc_currency
      FROM "Encaissement"
     WHERE "id" = NEW."encaissementId";
    IF v_party IS DISTINCT FROM 'CEDANTE' THEN
      RAISE EXCEPTION 'Encaissement is not a cédante receipt' USING ERRCODE = '23514';
    END IF;
    IF v_enc_cedante IS NULL OR v_enc_cedante <> v_cedante THEN
      RAISE EXCEPTION 'Encaissement counterparty does not match Bordereau cédante' USING ERRCODE = '23514';
    END IF;
    IF v_enc_currency IS DISTINCT FROM v_currency THEN
      RAISE EXCEPTION 'Encaissement currency does not match Bordereau' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."decaissementId" IS NOT NULL THEN
    SELECT "partyType"::text, "reassureurId", "currency"
      INTO v_party, v_dec_reassureur, v_dec_currency
      FROM "Decaissement"
     WHERE "id" = NEW."decaissementId";
    IF v_party IS DISTINCT FROM 'REASSUREUR' THEN
      RAISE EXCEPTION 'Decaissement is not a reinsurer payment' USING ERRCODE = '23514';
    END IF;
    IF v_dec_reassureur IS NULL OR v_dec_reassureur <> v_reassureur THEN
      RAISE EXCEPTION 'Decaissement counterparty does not match Bordereau reassurer' USING ERRCODE = '23514';
    END IF;
    IF v_dec_currency IS DISTINCT FROM v_currency THEN
      RAISE EXCEPTION 'Decaissement currency does not match Bordereau' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."lettrageItemId" IS NOT NULL THEN
    SELECT "encaissementId", "decaissementId"
      INTO v_item_enc, v_item_dec
      FROM "LettrageItem"
     WHERE "id" = NEW."lettrageItemId";
    IF v_item_enc IS NOT NULL THEN
      SELECT "partyType"::text, "cedanteId", "currency"
        INTO v_party, v_enc_cedante, v_enc_currency
        FROM "Encaissement"
       WHERE "id" = v_item_enc;
      IF v_party IS DISTINCT FROM 'CEDANTE'
         OR v_enc_cedante IS DISTINCT FROM v_cedante
         OR v_enc_currency IS DISTINCT FROM v_currency THEN
        RAISE EXCEPTION 'LettrageItem Encaissement is incompatible with Bordereau' USING ERRCODE = '23514';
      END IF;
    ELSIF v_item_dec IS NOT NULL THEN
      SELECT "partyType"::text, "reassureurId", "currency"
        INTO v_party, v_dec_reassureur, v_dec_currency
        FROM "Decaissement"
       WHERE "id" = v_item_dec;
      IF v_party IS DISTINCT FROM 'REASSUREUR'
         OR v_dec_reassureur IS DISTINCT FROM v_reassureur
         OR v_dec_currency IS DISTINCT FROM v_currency THEN
        RAISE EXCEPTION 'LettrageItem Decaissement is incompatible with Bordereau' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_bordereau_payment_direction_guard ON "BordereauPayment";
CREATE TRIGGER ars_bordereau_payment_direction_guard
  BEFORE INSERT OR UPDATE OF "bordereauId", "encaissementId", "decaissementId", "lettrageItemId"
  ON "BordereauPayment"
  FOR EACH ROW EXECUTE FUNCTION ars_bordereau_payment_direction_guard();

