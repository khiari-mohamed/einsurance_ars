-- ============================================================
-- sql/05_contract_v5_sinistres.sql
-- Rules of Module 4 (Sinistres) that Prisma cannot express.
--
-- RUN ORDER: after the Prisma v5 migration has applied the new columns and removed the old
-- @@unique indexes, and after sql/03 and sql/04.
-- ============================================================

BEGIN;

-- 1. UNIQUENESS
DROP INDEX IF EXISTS uq_sin_part_nolayer;
DROP INDEX IF EXISTS uq_sin_part_layer;
CREATE UNIQUE INDEX uq_sin_part_nolayer
  ON "SinistreParticipation" ("sinistreId", "reassureurId")
  WHERE "layerId" IS NULL;
CREATE UNIQUE INDEX uq_sin_part_layer
  ON "SinistreParticipation" ("sinistreId", "reassureurId", "layerId")
  WHERE "layerId" IS NOT NULL;

DROP INDEX IF EXISTS uq_sin_paypart_nolayer;
DROP INDEX IF EXISTS uq_sin_paypart_layer;
CREATE UNIQUE INDEX uq_sin_paypart_nolayer
  ON "SinistrePaymentParticipation" ("paymentId", "reassureurId")
  WHERE "layerId" IS NULL;
CREATE UNIQUE INDEX uq_sin_paypart_layer
  ON "SinistrePaymentParticipation" ("paymentId", "reassureurId", "layerId")
  WHERE "layerId" IS NOT NULL;

DROP INDEX IF EXISTS uq_bordline_pay_nolayer;
DROP INDEX IF EXISTS uq_bordline_pay_layer;
CREATE UNIQUE INDEX uq_bordline_pay_nolayer
  ON "BordereauLine" ("sinistrePaymentId", "reassureurId")
  WHERE "sinistrePaymentId" IS NOT NULL AND "reassureurId" IS NOT NULL AND "layerId" IS NULL;
CREATE UNIQUE INDEX uq_bordline_pay_layer
  ON "BordereauLine" ("sinistrePaymentId", "reassureurId", "layerId")
  WHERE "sinistrePaymentId" IS NOT NULL AND "reassureurId" IS NOT NULL AND "layerId" IS NOT NULL;

-- 2. XOL LAYER CONSISTENCY
CREATE OR REPLACE FUNCTION sinistre_layer_affaire(p_layer text)
RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(t."affaireId", f."affaireId")
  FROM "NonProportionalLine" l
  LEFT JOIN "TraiteAffaire"       t ON t."id" = l."traiteId"
  LEFT JOIN "FacultativeAffaire"  f ON f."id" = l."facultativeId"
  WHERE l."id" = p_layer
$$;

CREATE OR REPLACE FUNCTION trg_sinistre_layer_check()
RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  r       jsonb := to_jsonb(NEW);
  v_layer text  := r->>'layerId';
  v_reass text  := r->>'reassureurId';
  v_sin   text;
BEGIN
  IF v_layer IS NULL THEN
    RETURN NEW;
  END IF;

  v_sin := CASE TG_TABLE_NAME
    WHEN 'SinistrePaymentParticipation' THEN
      (SELECT "sinistreId" FROM "SinistrePayment" WHERE "id" = r->>'paymentId')
    WHEN 'BordereauLine' THEN
      COALESCE(r->>'sinistreId',
               (SELECT "sinistreId" FROM "SinistrePayment" WHERE "id" = r->>'sinistrePaymentId'))
    ELSE r->>'sinistreId'
  END;

  IF v_sin IS NOT NULL
     AND sinistre_layer_affaire(v_layer) IS DISTINCT FROM
         (SELECT "affaireId" FROM "Sinistre" WHERE "id" = v_sin) THEN
    RAISE EXCEPTION '%: layer % does not belong to the affaire of sinistre %',
      TG_TABLE_NAME, v_layer, v_sin USING ERRCODE = '23514';
  END IF;

  IF v_reass IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "NonProportionalPlacement"
       WHERE "lineId" = v_layer AND "reassureurId" = v_reass) THEN
    RAISE EXCEPTION '%: reinsurer % has no placement on layer %',
      TG_TABLE_NAME, v_reass, v_layer USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_layer_sin_part   ON "SinistreParticipation";
DROP TRIGGER IF EXISTS trg_layer_sin_paypart ON "SinistrePaymentParticipation";
DROP TRIGGER IF EXISTS trg_layer_sin_recov  ON "SinistreRecovery";
DROP TRIGGER IF EXISTS trg_layer_bord_line  ON "BordereauLine";

CREATE TRIGGER trg_layer_sin_part
  BEFORE INSERT OR UPDATE OF "layerId", "reassureurId", "sinistreId" ON "SinistreParticipation"
  FOR EACH ROW EXECUTE FUNCTION trg_sinistre_layer_check();
CREATE TRIGGER trg_layer_sin_paypart
  BEFORE INSERT OR UPDATE OF "layerId", "reassureurId", "paymentId" ON "SinistrePaymentParticipation"
  FOR EACH ROW EXECUTE FUNCTION trg_sinistre_layer_check();
CREATE TRIGGER trg_layer_sin_recov
  BEFORE INSERT OR UPDATE OF "layerId", "reassureurId", "sinistreId" ON "SinistreRecovery"
  FOR EACH ROW EXECUTE FUNCTION trg_sinistre_layer_check();
CREATE TRIGGER trg_layer_bord_line
  BEFORE INSERT OR UPDATE OF "layerId", "reassureurId", "sinistreId", "sinistrePaymentId" ON "BordereauLine"
  FOR EACH ROW EXECUTE FUNCTION trg_sinistre_layer_check();

-- 3. PAYMENT REVERSALS
ALTER TABLE "SinistrePayment" DROP CONSTRAINT IF EXISTS chk_sin_payment_reversal;
ALTER TABLE "SinistrePayment" ADD CONSTRAINT chk_sin_payment_reversal CHECK (
     ("reversalOfId" IS NULL     AND "montant100" > 0)
  OR ("reversalOfId" IS NOT NULL AND "montant100" < 0
      AND "reversalReason" IS NOT NULL AND length(btrim("reversalReason")) > 0)
) NOT VALID;

CREATE OR REPLACE FUNCTION trg_sin_payment_reversal()
RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  o          record;
  v_reversed numeric;
BEGIN
  IF NEW."reversalOfId" IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO o FROM "SinistrePayment" WHERE "id" = NEW."reversalOfId" FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'reversal: original payment % not found', NEW."reversalOfId" USING ERRCODE = '23503';
  END IF;
  IF o."reversalOfId" IS NOT NULL THEN
    RAISE EXCEPTION 'reversal: a reversal cannot itself be reversed' USING ERRCODE = '23514';
  END IF;
  IF o."sinistreId" <> NEW."sinistreId" THEN
    RAISE EXCEPTION 'reversal: original payment belongs to another sinistre' USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM(-"montant100"), 0) INTO v_reversed
  FROM "SinistrePayment"
  WHERE "reversalOfId" = NEW."reversalOfId" AND "id" <> NEW."id";

  IF v_reversed + (-NEW."montant100") > o."montant100" THEN
    RAISE EXCEPTION 'reversal: total reversed (%) would exceed the original payment (%)',
      v_reversed + (-NEW."montant100"), o."montant100" USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sin_payment_reversal ON "SinistrePayment";
CREATE TRIGGER trg_sin_payment_reversal
  BEFORE INSERT OR UPDATE OF "reversalOfId", "montant100", "sinistreId" ON "SinistrePayment"
  FOR EACH ROW EXECUTE FUNCTION trg_sin_payment_reversal();

CREATE OR REPLACE FUNCTION trg_sin_payment_immutable()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."montant100"   IS DISTINCT FROM OLD."montant100"
  OR NEW."sinistreId"   IS DISTINCT FROM OLD."sinistreId"
  OR NEW."exercice"     IS DISTINCT FROM OLD."exercice"
  OR NEW."datePaiement" IS DISTINCT FROM OLD."datePaiement"
  OR NEW."reversalOfId" IS DISTINCT FROM OLD."reversalOfId" THEN
    RAISE EXCEPTION 'SinistrePayment % is immutable: record a reversal row instead', OLD."id"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sin_payment_immutable ON "SinistrePayment";
CREATE TRIGGER trg_sin_payment_immutable
  BEFORE UPDATE ON "SinistrePayment"
  FOR EACH ROW EXECUTE FUNCTION trg_sin_payment_immutable();

CREATE OR REPLACE FUNCTION trg_sin_paypart_sign()
RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_amount numeric;
BEGIN
  SELECT "montant100" INTO v_amount FROM "SinistrePayment" WHERE "id" = NEW."paymentId";
  IF (v_amount < 0 AND NEW."montantPart" > 0) OR (v_amount > 0 AND NEW."montantPart" < 0) THEN
    RAISE EXCEPTION 'SinistrePaymentParticipation: montantPart (%) must have the sign of the payment (%)',
      NEW."montantPart", v_amount USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sin_paypart_sign ON "SinistrePaymentParticipation";
CREATE TRIGGER trg_sin_paypart_sign
  BEFORE INSERT OR UPDATE OF "montantPart", "paymentId" ON "SinistrePaymentParticipation"
  FOR EACH ROW EXECUTE FUNCTION trg_sin_paypart_sign();

-- 4. RECOVERY
ALTER TABLE "SinistreRecovery" DROP CONSTRAINT IF EXISTS chk_sin_recovery_annule;
ALTER TABLE "SinistreRecovery" ADD CONSTRAINT chk_sin_recovery_annule CHECK (
  "statut" <> 'ANNULE'
  OR ("annuleAt" IS NOT NULL AND "annuleByUserId" IS NOT NULL
      AND "annuleReason" IS NOT NULL AND length(btrim("annuleReason")) > 0)
) NOT VALID;

ALTER TABLE "SinistreRecovery" DROP CONSTRAINT IF EXISTS chk_sin_recovery_montant;
ALTER TABLE "SinistreRecovery" ADD CONSTRAINT chk_sin_recovery_montant CHECK ("montant" > 0) NOT VALID;

-- 5. CASH CALLS
ALTER TABLE "CashCall" DROP CONSTRAINT IF EXISTS chk_cashcall_amounts;
ALTER TABLE "CashCall" ADD CONSTRAINT chk_cashcall_amounts CHECK (
  "montantDemande" > 0 AND ("montantRecu" IS NULL OR "montantRecu" >= 0)
) NOT VALID;

-- 6. SINISTRE STATUS AND THRESHOLD SNAPSHOT
ALTER TABLE "Sinistre" DROP CONSTRAINT IF EXISTS chk_sinistre_statut_fields;
ALTER TABLE "Sinistre" ADD CONSTRAINT chk_sinistre_statut_fields CHECK (
  ("statut" <> 'REJETE'
     OR ("rejectionReason" IS NOT NULL AND length(btrim("rejectionReason")) > 0))
  AND ("statut" NOT IN ('VALIDE','DECLARE_REASSUREURS','COMPTABILISE','EN_RECUPERATION',
                        'RECUPERE','FLUX_COMPTABILISES','CLOS')
     OR ("validatedAt" IS NOT NULL AND "validatedByUserId" IS NOT NULL))
) NOT VALID;

ALTER TABLE "Sinistre" DROP CONSTRAINT IF EXISTS chk_sinistre_avis_snapshot;
ALTER TABLE "Sinistre" ADD CONSTRAINT chk_sinistre_avis_snapshot CHECK (
     ("avisEvaluatedAt" IS NULL AND "avisMontantEvalue" IS NULL)
  OR ("avisEvaluatedAt" IS NOT NULL AND "avisMontantEvalue" IS NOT NULL
      AND "seuilNotificationApplique" IS NOT NULL)
) NOT VALID;

CREATE OR REPLACE FUNCTION trg_sinistre_seuil_check()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."seuilVersionId" IS NOT NULL AND NOT EXISTS (
       SELECT 1
       FROM "TreatyParameterVersion" v
       JOIN "TraiteAffaire" t ON t."id" = v."traiteId"
       WHERE v."id" = NEW."seuilVersionId" AND t."affaireId" = NEW."affaireId") THEN
    RAISE EXCEPTION 'Sinistre %: seuilVersionId does not belong to the traité of affaire %',
      NEW."id", NEW."affaireId" USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sinistre_seuil ON "Sinistre";
CREATE TRIGGER trg_sinistre_seuil
  BEFORE INSERT OR UPDATE OF "seuilVersionId", "affaireId" ON "Sinistre"
  FOR EACH ROW EXECUTE FUNCTION trg_sinistre_seuil_check();

COMMIT;
