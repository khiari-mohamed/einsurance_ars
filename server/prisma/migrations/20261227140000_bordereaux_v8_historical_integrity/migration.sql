-- V8: diagnostic view for historical LettrageItems without a payment projection.
-- This migration is forward-only, does not guess or rewrite historical allocations,
-- and does not backfill any BordereauPayment rows.

CREATE OR REPLACE VIEW "v_bordereaux_unprojected_lettrage_items" AS
SELECT
  li."id" AS "lettrageItemId",
  li."lettrageId",
  li."bordereauId",
  li."encaissementId",
  li."decaissementId",
  li."montant",
  li."isLettre",
  li."lettreAt",
  b."numero" AS "bordereauNumero",
  l."reference" AS "lettrageReference"
FROM "LettrageItem" li
JOIN "Bordereau" b ON b."id" = li."bordereauId"
JOIN "Lettrage" l ON l."id" = li."lettrageId"
WHERE li."isLettre" = TRUE
  AND NOT EXISTS (
    SELECT 1
    FROM "BordereauPayment" bp
    WHERE bp."lettrageItemId" = li."id"
  );

-- Direct payments cannot bypass a canonical historical LettrageItem.
-- Compensation remains exclusively routed through LettrageItem.
CREATE OR REPLACE FUNCTION ars_bordereau_direct_historical_item_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."lettrageItemId" IS NULL
     AND NEW."modePaiement" <> 'COMPENSATION'
     AND NEW."encaissementId" IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM "LettrageItem" li
       WHERE li."bordereauId" = NEW."bordereauId"
         AND li."encaissementId" = NEW."encaissementId"
         AND li."isLettre" = TRUE
         AND NOT EXISTS (
           SELECT 1 FROM "BordereauPayment" bp
           WHERE bp."lettrageItemId" = li."id"
         )
     ) THEN
    RAISE EXCEPTION 'Historical unprojected LettrageItem blocks direct Encaissement payment'
      USING ERRCODE = '23514';
  END IF;

  IF NEW."lettrageItemId" IS NULL
     AND NEW."modePaiement" <> 'COMPENSATION'
     AND NEW."decaissementId" IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM "LettrageItem" li
       WHERE li."bordereauId" = NEW."bordereauId"
         AND li."decaissementId" = NEW."decaissementId"
         AND li."isLettre" = TRUE
         AND NOT EXISTS (
           SELECT 1 FROM "BordereauPayment" bp
           WHERE bp."lettrageItemId" = li."id"
         )
     ) THEN
    RAISE EXCEPTION 'Historical unprojected LettrageItem blocks direct Decaissement payment'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_bordereau_direct_historical_item_guard ON "BordereauPayment";
CREATE TRIGGER ars_bordereau_direct_historical_item_guard
  BEFORE INSERT OR UPDATE OF
    "bordereauId", "modePaiement", "encaissementId", "decaissementId", "lettrageItemId"
  ON "BordereauPayment"
  FOR EACH ROW EXECUTE FUNCTION ars_bordereau_direct_historical_item_guard();
