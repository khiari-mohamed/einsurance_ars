ALTER TABLE "Encaissement" ADD CONSTRAINT chk_enc_rules CHECK (
  montant > 0
  AND num_nonnulls("assureId","cedanteId","reassureurId","coCourtId") = 1
  AND CASE "partyType"
        WHEN 'ASSURE' THEN "assureId" IS NOT NULL
        WHEN 'CEDANTE' THEN "cedanteId" IS NOT NULL
        WHEN 'REASSUREUR' THEN "reassureurId" IS NOT NULL
        WHEN 'CO_COURTIER' THEN "coCourtId" IS NOT NULL
      END) NOT VALID;

ALTER TABLE "Decaissement" ADD CONSTRAINT chk_dec_rules CHECK (
  montant > 0
  AND num_nonnulls("assureId","cedanteId","reassureurId","coCourtId") = 1
  AND CASE "partyType"
        WHEN 'ASSURE' THEN "assureId" IS NOT NULL
        WHEN 'CEDANTE' THEN "cedanteId" IS NOT NULL
        WHEN 'REASSUREUR' THEN "reassureurId" IS NOT NULL
        WHEN 'CO_COURTIER' THEN "coCourtId" IS NOT NULL
      END) NOT VALID;

ALTER TABLE "Lettrage" ADD CONSTRAINT chk_lettrage_party CHECK (
  num_nonnulls("cedanteId","reassureurId","assureId") = 1) NOT VALID;

ALTER TABLE "LettrageItem" ADD CONSTRAINT chk_lettrage_item CHECK (
  montant > 0 AND num_nonnulls("encaissementId","decaissementId") = 1) NOT VALID;

ALTER TABLE "Situation" ADD CONSTRAINT chk_situation_cote CHECK (
     (cote = 'CEDANTE' AND "cedanteId" IS NOT NULL AND "reassureurId" IS NULL)
  OR (cote = 'REASSUREUR' AND "reassureurId" IS NOT NULL AND "cedanteId" IS NULL)) NOT VALID;

ALTER TABLE "OrdrePaiement" ADD CONSTRAINT chk_ordre_rules CHECK (
  montant > 0 AND num_nonnulls("assureId","cedanteId","reassureurId","coCourtId") <= 1) NOT VALID;

ALTER TABLE "BankMovement" ADD CONSTRAINT chk_bank_movement CHECK (montant > 0) NOT VALID;

CREATE OR REPLACE FUNCTION ars_finance_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o jsonb := to_jsonb(OLD);
  n jsonb;
  k text;
BEGIN
  IF NOT coalesce(o->>'isValidated' = 'true' OR o->>'statut' = 'EXECUTE', false) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A confirmed % cannot be deleted', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  n := to_jsonb(NEW);
  FOREACH k IN ARRAY ARRAY['montant','currency','partyType','assureId','cedanteId',
                           'reassureurId','coCourtId','isValidated','statut'] LOOP
    IF (o->k) IS DISTINCT FROM (n->k) THEN
      RAISE EXCEPTION '%: % is frozen after confirmation', TG_TABLE_NAME, k USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS finance_freeze ON "Encaissement";
CREATE TRIGGER finance_freeze BEFORE UPDATE OR DELETE ON "Encaissement"
  FOR EACH ROW EXECUTE FUNCTION ars_finance_freeze();

DROP TRIGGER IF EXISTS finance_freeze ON "Decaissement";
CREATE TRIGGER finance_freeze BEFORE UPDATE OR DELETE ON "Decaissement"
  FOR EACH ROW EXECUTE FUNCTION ars_finance_freeze();
