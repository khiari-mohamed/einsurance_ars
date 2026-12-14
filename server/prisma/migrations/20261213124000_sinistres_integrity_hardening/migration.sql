BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "SinistreParticipation"
    GROUP BY "sinistreId"
    HAVING bool_or("layerId" IS NULL) AND bool_or("layerId" IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'Sinistre participation data mixes layered and unlayered rows; resolve each claim before applying v6';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM "SinistreRecovery" r
    WHERE r."statut" <> 'ANNULE'
      AND r."montant" > COALESCE((
        SELECT SUM(pp."montantPart")
        FROM "SinistrePaymentParticipation" pp
        JOIN "SinistrePayment" p ON p."id" = pp."paymentId"
        WHERE p."sinistreId" = r."sinistreId"
          AND pp."reassureurId" = r."reassureurId"
          AND pp."layerId" IS NOT DISTINCT FROM r."layerId"
      ), 0)
  ) THEN
    RAISE EXCEPTION 'Existing recoveries exceed paid reinsurer/layer shares; resolve before applying v6';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM "Sinistre"
    WHERE "statut" IN ('DECLARE_REASSUREURS', 'COMPTABILISE', 'EN_RECUPERATION',
                       'RECUPERE', 'FLUX_COMPTABILISES', 'CLOS')
      AND "avisTransmisAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'Existing claims past notification lack avisTransmisAt; resolve before applying v6';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM "Sinistre"
    WHERE "statut" IN ('COMPTABILISE', 'EN_RECUPERATION', 'RECUPERE',
                       'FLUX_COMPTABILISES', 'CLOS')
      AND "comptabiliseAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'Existing claims past accounting lack comptabiliseAt; resolve before applying v6';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM "Sinistre" s
    JOIN "Affaire" a ON a."id" = s."affaireId"
    WHERE a."type" = 'FACULTATIVE'
      AND s."statut" IN ('REGLEMENT_VERIFIE', 'EN_COURS_VALIDATION', 'VALIDE',
                         'DECLARE_REASSUREURS', 'COMPTABILISE', 'EN_RECUPERATION',
                         'RECUPERE', 'FLUX_COMPTABILISES', 'CLOS')
      AND (s."reglementCedanteVerifieAt" IS NULL
        OR s."reglementCedanteVerifiePar" IS NULL)
  ) THEN
    RAISE EXCEPTION 'Existing FAC claims past settlement verification lack checkpoint metadata; resolve before applying v6';
  END IF;
END $$;

-- Keep the layer-aware uniqueness rules when this contract is installed through Prisma.
DROP INDEX IF EXISTS "SinistreParticipation_sinistreId_reassureurId_key";
DROP INDEX IF EXISTS "SinistrePaymentParticipation_paymentId_reassureurId_key";
DROP INDEX IF EXISTS "BordereauLine_sinistrePaymentId_reassureurId_key";
DROP INDEX IF EXISTS "CashCall_sinistreId_key";

CREATE UNIQUE INDEX IF NOT EXISTS uq_sin_part_nolayer
  ON "SinistreParticipation" ("sinistreId", "reassureurId")
  WHERE "layerId" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sin_part_layer
  ON "SinistreParticipation" ("sinistreId", "reassureurId", "layerId")
  WHERE "layerId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sin_paypart_nolayer
  ON "SinistrePaymentParticipation" ("paymentId", "reassureurId")
  WHERE "layerId" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sin_paypart_layer
  ON "SinistrePaymentParticipation" ("paymentId", "reassureurId", "layerId")
  WHERE "layerId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_bordline_pay_nolayer
  ON "BordereauLine" ("sinistrePaymentId", "reassureurId")
  WHERE "sinistrePaymentId" IS NOT NULL
    AND "reassureurId" IS NOT NULL
    AND "layerId" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_bordline_pay_layer
  ON "BordereauLine" ("sinistrePaymentId", "reassureurId", "layerId")
  WHERE "sinistrePaymentId" IS NOT NULL
    AND "reassureurId" IS NOT NULL
    AND "layerId" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "SinistreRecovery_sinistreId_reassureurId_layerId_statut_idx"
  ON "SinistreRecovery" ("sinistreId", "reassureurId", "layerId", "statut");

-- Checks cover new writes immediately; validation also fails safely if data changed after preflight.
ALTER TABLE "SinistrePayment"
  DROP CONSTRAINT IF EXISTS chk_sin_payment_reversal;
ALTER TABLE "SinistrePayment"
  ADD CONSTRAINT chk_sin_payment_reversal CHECK (
       ("reversalOfId" IS NULL AND "montant100" > 0)
    OR ("reversalOfId" IS NOT NULL AND "montant100" < 0
        AND "reversalReason" IS NOT NULL
        AND length(btrim("reversalReason")) > 0)
  ) NOT VALID;
ALTER TABLE "SinistrePayment"
  DROP CONSTRAINT IF EXISTS chk_sin_payment_exercice;
ALTER TABLE "SinistrePayment"
  ADD CONSTRAINT chk_sin_payment_exercice CHECK (
    "exercice" = EXTRACT(YEAR FROM "datePaiement")::integer
  ) NOT VALID;

ALTER TABLE "SinistreParticipation"
  DROP CONSTRAINT IF EXISTS chk_sin_participation_pct;
ALTER TABLE "SinistreParticipation"
  ADD CONSTRAINT chk_sin_participation_pct CHECK ("partPct" > 0 AND "partPct" <= 100) NOT VALID;
ALTER TABLE "SinistrePaymentParticipation"
  DROP CONSTRAINT IF EXISTS chk_sin_payment_participation_pct;
ALTER TABLE "SinistrePaymentParticipation"
  ADD CONSTRAINT chk_sin_payment_participation_pct CHECK ("partPct" > 0 AND "partPct" <= 100) NOT VALID;

ALTER TABLE "SinistreRecovery"
  DROP CONSTRAINT IF EXISTS chk_sin_recovery_annule;
ALTER TABLE "SinistreRecovery"
  DROP CONSTRAINT IF EXISTS chk_sin_recovery_montant;
ALTER TABLE "SinistreRecovery"
  ADD CONSTRAINT chk_sin_recovery_montant CHECK ("montant" > 0) NOT VALID;
ALTER TABLE "SinistreRecovery"
  DROP CONSTRAINT IF EXISTS chk_sin_recovery_method_status;
ALTER TABLE "SinistreRecovery"
  ADD CONSTRAINT chk_sin_recovery_method_status CHECK (
       ("methode" = 'ENCAISSEMENT_DIRECT' AND "compensationDecaissementId" IS NULL)
    OR ("methode" = 'COMPENSATION' AND "encaissementId" IS NULL)
  ) NOT VALID;
ALTER TABLE "SinistreRecovery"
  DROP CONSTRAINT IF EXISTS chk_sin_recovery_settlement_status;
ALTER TABLE "SinistreRecovery"
  ADD CONSTRAINT chk_sin_recovery_settlement_status CHECK (
       ("statut" <> 'RECU'
        OR ("methode" = 'ENCAISSEMENT_DIRECT' AND "encaissementId" IS NOT NULL))
    AND ("statut" <> 'COMPENSE'
        OR ("methode" = 'COMPENSATION' AND "compensationDecaissementId" IS NOT NULL))
    AND ("statut" <> 'ANNULE'
        OR ("encaissementId" IS NULL AND "compensationDecaissementId" IS NULL
            AND "annuleAt" IS NOT NULL AND "annuleByUserId" IS NOT NULL
            AND "annuleReason" IS NOT NULL AND length(btrim("annuleReason")) > 0))
    AND ("statut" = 'ANNULE'
        OR ("annuleAt" IS NULL AND "annuleByUserId" IS NULL AND "annuleReason" IS NULL))
  ) NOT VALID;

ALTER TABLE "CashCall"
  DROP CONSTRAINT IF EXISTS chk_cashcall_amounts;
ALTER TABLE "CashCall"
  ADD CONSTRAINT chk_cashcall_amounts CHECK (
    "montantDemande" > 0 AND ("montantRecu" IS NULL OR "montantRecu" >= 0)
  ) NOT VALID;

ALTER TABLE "SinistreSap"
  DROP CONSTRAINT IF EXISTS chk_sinistre_sap_year_end;
ALTER TABLE "SinistreSap"
  ADD CONSTRAINT chk_sinistre_sap_year_end CHECK (
    "dateArrete"::date = make_date("exercice", 12, 31)
  ) NOT VALID;

ALTER TABLE "Sinistre"
  DROP CONSTRAINT IF EXISTS chk_sinistre_statut_fields;
ALTER TABLE "Sinistre"
  ADD CONSTRAINT chk_sinistre_statut_fields CHECK (
    ("statut" <> 'REJETE'
      OR ("rejectionReason" IS NOT NULL AND length(btrim("rejectionReason")) > 0))
    AND ("statut" NOT IN ('VALIDE', 'DECLARE_REASSUREURS', 'COMPTABILISE', 'EN_RECUPERATION',
                          'RECUPERE', 'FLUX_COMPTABILISES', 'CLOS')
      OR ("validatedAt" IS NOT NULL AND "validatedByUserId" IS NOT NULL))
    AND ("statut" NOT IN ('DECLARE_REASSUREURS', 'COMPTABILISE', 'EN_RECUPERATION',
                          'RECUPERE', 'FLUX_COMPTABILISES', 'CLOS')
      OR "avisTransmisAt" IS NOT NULL)
    AND ("statut" NOT IN ('COMPTABILISE', 'EN_RECUPERATION', 'RECUPERE',
                          'FLUX_COMPTABILISES', 'CLOS')
      OR "comptabiliseAt" IS NOT NULL)
  ) NOT VALID;

ALTER TABLE "Sinistre"
  DROP CONSTRAINT IF EXISTS chk_sinistre_avis_snapshot;
ALTER TABLE "Sinistre"
  ADD CONSTRAINT chk_sinistre_avis_snapshot CHECK (
       ("seuilVersionId" IS NULL AND "seuilNotificationApplique" IS NULL
        AND "avisMontantEvalue" IS NULL AND "avisEvaluatedAt" IS NULL)
    OR ("seuilVersionId" IS NOT NULL AND "seuilNotificationApplique" IS NOT NULL
        AND "avisMontantEvalue" IS NOT NULL AND "avisEvaluatedAt" IS NOT NULL)
  ) NOT VALID;

ALTER TABLE "SinistrePayment" VALIDATE CONSTRAINT chk_sin_payment_reversal;
ALTER TABLE "SinistrePayment" VALIDATE CONSTRAINT chk_sin_payment_exercice;
ALTER TABLE "SinistreParticipation" VALIDATE CONSTRAINT chk_sin_participation_pct;
ALTER TABLE "SinistrePaymentParticipation" VALIDATE CONSTRAINT chk_sin_payment_participation_pct;
ALTER TABLE "SinistreRecovery" VALIDATE CONSTRAINT chk_sin_recovery_montant;
ALTER TABLE "SinistreRecovery" VALIDATE CONSTRAINT chk_sin_recovery_method_status;
ALTER TABLE "SinistreRecovery" VALIDATE CONSTRAINT chk_sin_recovery_settlement_status;
ALTER TABLE "CashCall" VALIDATE CONSTRAINT chk_cashcall_amounts;
ALTER TABLE "SinistreSap" VALIDATE CONSTRAINT chk_sinistre_sap_year_end;
ALTER TABLE "Sinistre" VALIDATE CONSTRAINT chk_sinistre_statut_fields;
ALTER TABLE "Sinistre" VALIDATE CONSTRAINT chk_sinistre_avis_snapshot;

-- Financial and audit rows must not disappear when a parent or linked movement is deleted.
ALTER TABLE "SinistrePayment" DROP CONSTRAINT IF EXISTS "SinistrePayment_sinistreId_fkey";
ALTER TABLE "SinistrePayment"
  ADD CONSTRAINT "SinistrePayment_sinistreId_fkey"
  FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SinistreSap" DROP CONSTRAINT IF EXISTS "SinistreSap_sinistreId_fkey";
ALTER TABLE "SinistreSap"
  ADD CONSTRAINT "SinistreSap_sinistreId_fkey"
  FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SinistreRecovery" DROP CONSTRAINT IF EXISTS "SinistreRecovery_cashCallId_fkey";
ALTER TABLE "SinistreRecovery"
  ADD CONSTRAINT "SinistreRecovery_cashCallId_fkey"
  FOREIGN KEY ("cashCallId") REFERENCES "CashCall"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SinistreRecovery" DROP CONSTRAINT IF EXISTS "SinistreRecovery_encaissementId_fkey";
ALTER TABLE "SinistreRecovery"
  ADD CONSTRAINT "SinistreRecovery_encaissementId_fkey"
  FOREIGN KEY ("encaissementId") REFERENCES "Encaissement"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SinistreRecovery" DROP CONSTRAINT IF EXISTS "SinistreRecovery_compensationDecaissementId_fkey";
ALTER TABLE "SinistreRecovery"
  ADD CONSTRAINT "SinistreRecovery_compensationDecaissementId_fkey"
  FOREIGN KEY ("compensationDecaissementId") REFERENCES "Decaissement"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CashCall" DROP CONSTRAINT IF EXISTS "CashCall_encaissementId_fkey";
ALTER TABLE "CashCall"
  ADD CONSTRAINT "CashCall_encaissementId_fkey"
  FOREIGN KEY ("encaissementId") REFERENCES "Encaissement"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION ars_sinistre_layer_affaire_v6(p_layer text)
RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(t."affaireId", f."affaireId")
  FROM "NonProportionalLine" l
  LEFT JOIN "TraiteAffaire" t ON t."id" = l."traiteId"
  LEFT JOIN "FacultativeAffaire" f ON f."id" = l."facultativeId"
  WHERE l."id" = p_layer
$$;

CREATE OR REPLACE FUNCTION ars_sinistre_layer_check_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_row jsonb := to_jsonb(NEW);
  v_layer text := v_row->>'layerId';
  v_reassureur text := v_row->>'reassureurId';
  v_sinistre text;
BEGIN
  IF v_layer IS NULL THEN
    RETURN NEW;
  END IF;

  v_sinistre := CASE TG_TABLE_NAME
    WHEN 'SinistrePaymentParticipation' THEN
      (SELECT "sinistreId" FROM "SinistrePayment" WHERE "id" = v_row->>'paymentId')
    WHEN 'BordereauLine' THEN
      COALESCE(v_row->>'sinistreId',
        (SELECT "sinistreId" FROM "SinistrePayment" WHERE "id" = v_row->>'sinistrePaymentId'))
    ELSE v_row->>'sinistreId'
  END;

  IF v_sinistre IS NOT NULL
     AND ars_sinistre_layer_affaire_v6(v_layer) IS DISTINCT FROM
         (SELECT "affaireId" FROM "Sinistre" WHERE "id" = v_sinistre) THEN
    RAISE EXCEPTION '% layer % does not belong to claim % affaire',
      TG_TABLE_NAME, v_layer, v_sinistre USING ERRCODE = '23514';
  END IF;

  IF v_reassureur IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "NonProportionalPlacement"
    WHERE "lineId" = v_layer AND "reassureurId" = v_reassureur
  ) THEN
    RAISE EXCEPTION '% reinsurer % has no placement on layer %',
      TG_TABLE_NAME, v_reassureur, v_layer USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_layer_sin_part ON "SinistreParticipation";
CREATE TRIGGER trg_layer_sin_part
  BEFORE INSERT OR UPDATE OF "layerId", "reassureurId", "sinistreId" ON "SinistreParticipation"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_layer_check_v6();
DROP TRIGGER IF EXISTS trg_layer_sin_paypart ON "SinistrePaymentParticipation";
CREATE TRIGGER trg_layer_sin_paypart
  BEFORE INSERT OR UPDATE OF "layerId", "reassureurId", "paymentId" ON "SinistrePaymentParticipation"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_layer_check_v6();
DROP TRIGGER IF EXISTS trg_layer_sin_recov ON "SinistreRecovery";
CREATE TRIGGER trg_layer_sin_recov
  BEFORE INSERT OR UPDATE OF "layerId", "reassureurId", "sinistreId" ON "SinistreRecovery"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_layer_check_v6();
DROP TRIGGER IF EXISTS trg_layer_bord_line ON "BordereauLine";
CREATE TRIGGER trg_layer_bord_line
  BEFORE INSERT OR UPDATE OF "layerId", "reassureurId", "sinistreId", "sinistrePaymentId"
  ON "BordereauLine"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_layer_check_v6();

CREATE OR REPLACE FUNCTION ars_sinistre_threshold_owner_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."seuilVersionId" IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM "TreatyParameterVersion" v
    JOIN "TraiteAffaire" t ON t."id" = v."traiteId"
    WHERE v."id" = NEW."seuilVersionId"
      AND t."affaireId" = NEW."affaireId"
  ) THEN
    RAISE EXCEPTION 'Threshold version does not belong to the claim treaty'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sinistre_seuil ON "Sinistre";
CREATE TRIGGER trg_sinistre_seuil
  BEFORE INSERT OR UPDATE OF "seuilVersionId", "affaireId" ON "Sinistre"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_threshold_owner_v6();

CREATE OR REPLACE FUNCTION ars_sinistre_fac_settlement_checkpoint_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_affaire_type "AffaireType";
BEGIN
  SELECT "type" INTO v_affaire_type
  FROM "Affaire"
  WHERE "id" = NEW."affaireId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sinistre references missing affaire %', NEW."affaireId"
      USING ERRCODE = '23503';
  END IF;

  IF v_affaire_type = 'FACULTATIVE'
     AND NEW."statut" IN ('REGLEMENT_VERIFIE', 'EN_COURS_VALIDATION', 'VALIDE',
                          'DECLARE_REASSUREURS', 'COMPTABILISE', 'EN_RECUPERATION',
                          'RECUPERE', 'FLUX_COMPTABILISES', 'CLOS')
     AND (NEW."reglementCedanteVerifieAt" IS NULL
       OR NEW."reglementCedanteVerifiePar" IS NULL) THEN
    RAISE EXCEPTION 'FAC claim requires cédante settlement verification before this workflow stage'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_fac_settlement_checkpoint ON "Sinistre";
CREATE TRIGGER ars_sinistre_fac_settlement_checkpoint
  BEFORE INSERT OR UPDATE OF "affaireId", "statut",
    "reglementCedanteVerifieAt", "reglementCedanteVerifiePar"
  ON "Sinistre"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_fac_settlement_checkpoint_v6();

CREATE OR REPLACE FUNCTION ars_sinistre_v6_write_lock() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(2147418111, 20261206);
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_payment_write_lock ON "SinistrePayment";
CREATE TRIGGER ars_sinistre_payment_write_lock
  BEFORE INSERT OR UPDATE OR DELETE ON "SinistrePayment"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_v6_write_lock();
DROP TRIGGER IF EXISTS ars_sinistre_participation_write_lock ON "SinistreParticipation";
CREATE TRIGGER ars_sinistre_participation_write_lock
  BEFORE INSERT OR UPDATE OR DELETE ON "SinistreParticipation"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_v6_write_lock();
DROP TRIGGER IF EXISTS ars_sinistre_payment_participation_write_lock ON "SinistrePaymentParticipation";
CREATE TRIGGER ars_sinistre_payment_participation_write_lock
  BEFORE INSERT OR UPDATE OR DELETE ON "SinistrePaymentParticipation"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_v6_write_lock();
DROP TRIGGER IF EXISTS ars_sinistre_recovery_write_lock ON "SinistreRecovery";
CREATE TRIGGER ars_sinistre_recovery_write_lock
  BEFORE INSERT OR UPDATE OR DELETE ON "SinistreRecovery"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_v6_write_lock();

CREATE OR REPLACE FUNCTION ars_sinistre_payment_reversal_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_original "SinistrePayment"%ROWTYPE;
  v_reversed numeric;
BEGIN
  IF NEW."createdByUserId" IS NULL THEN
    RAISE EXCEPTION 'SinistrePayment requires the recording user'
      USING ERRCODE = '23514';
  END IF;
  IF NEW."reversalOfId" IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_original
  FROM "SinistrePayment"
  WHERE "id" = NEW."reversalOfId"
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment reversal refers to missing payment %', NEW."reversalOfId"
      USING ERRCODE = '23503';
  END IF;
  IF v_original."reversalOfId" IS NOT NULL THEN
    RAISE EXCEPTION 'A payment reversal cannot itself be reversed' USING ERRCODE = '23514';
  END IF;
  IF v_original."sinistreId" IS DISTINCT FROM NEW."sinistreId" THEN
    RAISE EXCEPTION 'Payment reversal must belong to the same claim as the original payment'
      USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM(-"montant100"), 0) INTO v_reversed
  FROM "SinistrePayment"
  WHERE "reversalOfId" = NEW."reversalOfId"
    AND "id" IS DISTINCT FROM NEW."id";
  IF v_reversed + (-NEW."montant100") > v_original."montant100" THEN
    RAISE EXCEPTION 'Total payment reversals would exceed the original payment'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sin_payment_reversal ON "SinistrePayment";
CREATE TRIGGER trg_sin_payment_reversal
  BEFORE INSERT OR UPDATE OF "reversalOfId", "montant100", "sinistreId", "exercice", "datePaiement"
  ON "SinistrePayment"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_payment_reversal_v6();

CREATE OR REPLACE FUNCTION ars_sinistre_payment_immutable_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'SinistrePayment % is immutable; record a reversal instead', OLD."id"
      USING ERRCODE = '23514';
  END IF;
  IF NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'SinistrePayment % is immutable; record a reversal instead', OLD."id"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sin_payment_immutable ON "SinistrePayment";
CREATE TRIGGER trg_sin_payment_immutable
  BEFORE UPDATE OR DELETE ON "SinistrePayment"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_payment_immutable_v6();

CREATE OR REPLACE FUNCTION ars_sinistre_payment_participation_guard_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_sinistre text;
  v_reversal_of text;
  v_claim_pct numeric;
  v_original_pct numeric;
  v_original_part numeric;
  v_already_reversed numeric;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'SinistrePaymentParticipation is immutable after insertion'
      USING ERRCODE = '23514';
  END IF;

  SELECT "sinistreId", "reversalOfId"
    INTO v_sinistre, v_reversal_of
  FROM "SinistrePayment"
  WHERE "id" = NEW."paymentId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment allocation refers to missing payment %', NEW."paymentId"
      USING ERRCODE = '23503';
  END IF;

  SELECT "partPct" INTO v_claim_pct
  FROM "SinistreParticipation" sp
  WHERE sp."sinistreId" = v_sinistre
    AND sp."reassureurId" = NEW."reassureurId"
    AND sp."layerId" IS NOT DISTINCT FROM NEW."layerId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment allocation does not match a claim participation for the same reinsurer and layer'
      USING ERRCODE = '23514';
  END IF;
  IF NEW."partPct" IS DISTINCT FROM v_claim_pct THEN
    RAISE EXCEPTION 'Payment allocation percentage (%) must match claim participation percentage (%)',
      NEW."partPct", v_claim_pct USING ERRCODE = '23514';
  END IF;

  IF v_reversal_of IS NOT NULL THEN
    SELECT "partPct", "montantPart"
      INTO v_original_pct, v_original_part
    FROM "SinistrePaymentParticipation"
    WHERE "paymentId" = v_reversal_of
      AND "reassureurId" = NEW."reassureurId"
      AND "layerId" IS NOT DISTINCT FROM NEW."layerId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Reversal allocation has no matching original reinsurer/layer allocation'
        USING ERRCODE = '23514';
    END IF;
    IF NEW."partPct" IS DISTINCT FROM v_original_pct OR NEW."montantPart" >= 0 THEN
      RAISE EXCEPTION 'Reversal allocation must copy the original share and use a negative amount'
        USING ERRCODE = '23514';
    END IF;

    SELECT COALESCE(SUM(-pp."montantPart"), 0)
      INTO v_already_reversed
    FROM "SinistrePaymentParticipation" pp
    JOIN "SinistrePayment" reversal ON reversal."id" = pp."paymentId"
    WHERE reversal."reversalOfId" = v_reversal_of
      AND pp."reassureurId" = NEW."reassureurId"
      AND pp."layerId" IS NOT DISTINCT FROM NEW."layerId"
      AND pp."montantPart" < 0;
    IF v_already_reversed + (-NEW."montantPart") > v_original_part THEN
      RAISE EXCEPTION 'Reversal allocation exceeds the original reinsurer/layer share'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_payment_participation_guard ON "SinistrePaymentParticipation";
CREATE TRIGGER ars_sinistre_payment_participation_guard
  BEFORE INSERT OR UPDATE OR DELETE ON "SinistrePaymentParticipation"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_payment_participation_guard_v6();

CREATE OR REPLACE FUNCTION ars_sinistre_participation_history_guard_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "SinistrePaymentParticipation" pp
    JOIN "SinistrePayment" p ON p."id" = pp."paymentId"
    WHERE p."sinistreId" = OLD."sinistreId"
      AND pp."reassureurId" = OLD."reassureurId"
      AND pp."layerId" IS NOT DISTINCT FROM OLD."layerId"
  ) THEN
    RAISE EXCEPTION 'Claim participation has payment history and cannot be changed or deleted'
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_participation_history_guard ON "SinistreParticipation";
CREATE TRIGGER ars_sinistre_participation_history_guard
  BEFORE UPDATE OR DELETE ON "SinistreParticipation"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_participation_history_guard_v6();

CREATE OR REPLACE FUNCTION ars_sinistre_participation_layer_mode_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "SinistreParticipation" existing
    WHERE existing."sinistreId" = NEW."sinistreId"
      AND existing."id" IS DISTINCT FROM NEW."id"
      AND ((existing."layerId" IS NULL) <> (NEW."layerId" IS NULL))
  ) THEN
    RAISE EXCEPTION 'A claim cannot mix layered and unlayered participation rows'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_participation_layer_mode ON "SinistreParticipation";
CREATE TRIGGER ars_sinistre_participation_layer_mode
  BEFORE INSERT OR UPDATE OF "sinistreId", "layerId" ON "SinistreParticipation"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_participation_layer_mode_v6();

CREATE OR REPLACE FUNCTION ars_sinistre_recovery_integrity_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_currency text;
  v_movement_currency text;
  v_owed numeric;
  v_other_recoveries numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'SinistreRecovery rows are historical; cancel an unpaid recovery instead'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD."statut" IN ('RECU', 'COMPENSE')
       AND NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'Settled recovery is immutable; a reversal workflow is required'
        USING ERRCODE = '23514';
    END IF;
    IF OLD."statut" = 'ANNULE' AND NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'Cancelled recovery is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW."statut" = 'ANNULE' AND OLD."statut" <> 'ATTENDU' THEN
      RAISE EXCEPTION 'Only an unpaid recovery can be cancelled' USING ERRCODE = '23514';
    END IF;
    IF NEW."sinistreId" IS DISTINCT FROM OLD."sinistreId"
       OR NEW."reassureurId" IS DISTINCT FROM OLD."reassureurId"
       OR NEW."layerId" IS DISTINCT FROM OLD."layerId"
       OR NEW."methode" IS DISTINCT FROM OLD."methode"
       OR NEW."currency" IS DISTINCT FROM OLD."currency" THEN
      RAISE EXCEPTION 'Recovery identity fields are immutable' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."statut" = 'ANNULE' THEN
    RAISE EXCEPTION 'Create an unpaid recovery first, then cancel it with an audit trail'
      USING ERRCODE = '23514';
  END IF;

  SELECT a."currency" INTO v_currency
  FROM "Sinistre" s
  JOIN "Affaire" a ON a."id" = s."affaireId"
  WHERE s."id" = NEW."sinistreId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recovery refers to a missing claim %', NEW."sinistreId"
      USING ERRCODE = '23503';
  END IF;
  IF NEW."currency" IS DISTINCT FROM v_currency THEN
    RAISE EXCEPTION 'Recovery currency must match the claim currency'
      USING ERRCODE = '23514';
  END IF;

  IF NEW."encaissementId" IS NOT NULL THEN
    SELECT "currency" INTO v_movement_currency
    FROM "Encaissement" WHERE "id" = NEW."encaissementId";
    IF v_movement_currency IS DISTINCT FROM NEW."currency" THEN
      RAISE EXCEPTION 'Recovery receipt currency must match the recovery currency'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."compensationDecaissementId" IS NOT NULL THEN
    SELECT "currency" INTO v_movement_currency
    FROM "Decaissement" WHERE "id" = NEW."compensationDecaissementId";
    IF v_movement_currency IS DISTINCT FROM NEW."currency" THEN
      RAISE EXCEPTION 'Recovery compensation currency must match the recovery currency'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."statut" <> 'ANNULE' THEN
    SELECT COALESCE(SUM(pp."montantPart"), 0) INTO v_owed
    FROM "SinistrePaymentParticipation" pp
    JOIN "SinistrePayment" p ON p."id" = pp."paymentId"
    WHERE p."sinistreId" = NEW."sinistreId"
      AND pp."reassureurId" = NEW."reassureurId"
      AND pp."layerId" IS NOT DISTINCT FROM NEW."layerId";

    SELECT COALESCE(SUM(r."montant"), 0) INTO v_other_recoveries
    FROM "SinistreRecovery" r
    WHERE r."sinistreId" = NEW."sinistreId"
      AND r."reassureurId" = NEW."reassureurId"
      AND r."layerId" IS NOT DISTINCT FROM NEW."layerId"
      AND r."statut" <> 'ANNULE'
      AND r."id" IS DISTINCT FROM NEW."id";

    IF v_other_recoveries + NEW."montant" > v_owed THEN
      RAISE EXCEPTION 'Recovery total (%) exceeds the paid share owed (%) for this reinsurer and layer',
        v_other_recoveries + NEW."montant", v_owed USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_recovery_integrity ON "SinistreRecovery";
CREATE TRIGGER ars_sinistre_recovery_integrity
  BEFORE INSERT OR UPDATE OR DELETE ON "SinistreRecovery"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_recovery_integrity_v6();

CREATE OR REPLACE FUNCTION ars_cashcall_initiator_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."initiateur" = 'ARS' THEN
      RAISE EXCEPTION 'New cash calls must be initiated by the cédante'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."initiateur" = 'ARS'
        AND OLD."initiateur" IS DISTINCT FROM NEW."initiateur" THEN
    RAISE EXCEPTION 'New cash calls must be initiated by the cédante'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_cashcall_initiator ON "CashCall";
CREATE TRIGGER ars_cashcall_initiator
  BEFORE INSERT OR UPDATE OF "initiateur" ON "CashCall"
  FOR EACH ROW EXECUTE FUNCTION ars_cashcall_initiator_v6();

CREATE OR REPLACE FUNCTION ars_cashcall_receipt_guard_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_party "FinancialPartyType";
  v_reassureur text;
  v_sinistre text;
  v_movement_currency text;
  v_claim_currency text;
BEGIN
  IF NEW."encaissementId" IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT "partyType", "reassureurId", "sinistreId", "currency"
    INTO v_party, v_reassureur, v_sinistre, v_movement_currency
  FROM "Encaissement"
  WHERE "id" = NEW."encaissementId"
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cash call receipt % does not exist', NEW."encaissementId"
      USING ERRCODE = '23503';
  END IF;
  IF v_party IS DISTINCT FROM 'REASSUREUR' OR v_reassureur IS NULL THEN
    RAISE EXCEPTION 'Cash call receipt must be from a reinsurer'
      USING ERRCODE = '23514';
  END IF;
  IF v_sinistre IS DISTINCT FROM NEW."sinistreId" THEN
    RAISE EXCEPTION 'Cash call receipt must reference the same claim'
      USING ERRCODE = '23514';
  END IF;

  SELECT a."currency" INTO v_claim_currency
  FROM "Sinistre" s
  JOIN "Affaire" a ON a."id" = s."affaireId"
  WHERE s."id" = NEW."sinistreId";
  IF v_movement_currency IS DISTINCT FROM v_claim_currency THEN
    RAISE EXCEPTION 'Cash call receipt currency must match the claim currency'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_cashcall_receipt_guard ON "CashCall";
CREATE TRIGGER ars_cashcall_receipt_guard
  BEFORE INSERT OR UPDATE OF "sinistreId", "encaissementId" ON "CashCall"
  FOR EACH ROW EXECUTE FUNCTION ars_cashcall_receipt_guard_v6();

CREATE OR REPLACE FUNCTION ars_cashcall_receipt_movement_guard_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_sinistre text;
  v_claim_currency text;
BEGIN
  SELECT "sinistreId" INTO v_sinistre
  FROM "CashCall"
  WHERE "encaissementId" = NEW."id";
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF NEW."partyType" IS DISTINCT FROM 'REASSUREUR' OR NEW."reassureurId" IS NULL THEN
    RAISE EXCEPTION 'A cash call receipt must remain a payment from a reinsurer'
      USING ERRCODE = '23514';
  END IF;
  IF NEW."sinistreId" IS DISTINCT FROM v_sinistre THEN
    RAISE EXCEPTION 'A cash call receipt must remain linked to the same claim'
      USING ERRCODE = '23514';
  END IF;

  SELECT a."currency" INTO v_claim_currency
  FROM "Sinistre" s
  JOIN "Affaire" a ON a."id" = s."affaireId"
  WHERE s."id" = v_sinistre;
  IF NEW."currency" IS DISTINCT FROM v_claim_currency THEN
    RAISE EXCEPTION 'Cash call receipt currency must match the claim currency'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_cashcall_receipt_movement_guard ON "Encaissement";
CREATE TRIGGER ars_cashcall_receipt_movement_guard
  BEFORE UPDATE OF "partyType", "reassureurId", "sinistreId", "currency"
  ON "Encaissement"
  FOR EACH ROW EXECUTE FUNCTION ars_cashcall_receipt_movement_guard_v6();

CREATE OR REPLACE FUNCTION ars_sinistre_sap_history_guard_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'SinistreSap snapshots are historical and cannot be deleted'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_sap_history_guard ON "SinistreSap";
CREATE TRIGGER ars_sinistre_sap_history_guard
  BEFORE DELETE ON "SinistreSap"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_sap_history_guard_v6();

CREATE OR REPLACE FUNCTION ars_sinistre_sap_audit_required_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_audit_exists boolean;
  v_old_sap numeric;
  v_old_reserves numeric;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."sinistreId" IS DISTINCT FROM OLD."sinistreId"
       OR NEW."exercice" IS DISTINCT FROM OLD."exercice" THEN
      RAISE EXCEPTION 'SinistreSap claim and exercise are immutable'
        USING ERRCODE = '23514';
    END IF;
    v_old_sap := OLD."sap";
    v_old_reserves := OLD."reserves";
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM "SinistreAudit" a
    WHERE a."sinistreId" = NEW."sinistreId"
      AND a."action" = 'SAP_ADJUSTED'
      AND a."userId" IS NOT NULL
      AND a."createdAt" >= transaction_timestamp()
      AND a."after"->>'exercice' = NEW."exercice"::text
      AND (a."after"->>'sap')::numeric = NEW."sap"
      AND (a."after"->>'reserves')::numeric = NEW."reserves"
      AND (
        (TG_OP = 'INSERT'
          AND a."before"->>'exercice' = NEW."exercice"::text
          AND a."before"->'sap' = 'null'::jsonb
          AND a."before"->'reserves' = 'null'::jsonb)
        OR
        (TG_OP = 'UPDATE'
          AND a."before"->>'exercice' = NEW."exercice"::text
          AND (a."before"->>'sap')::numeric = v_old_sap
          AND (a."before"->>'reserves')::numeric = v_old_reserves)
      )
  ) INTO v_audit_exists;

  IF NOT v_audit_exists THEN
    RAISE EXCEPTION 'SinistreSap insert/update requires a matching SAP_ADJUSTED audit row in the same transaction'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_sap_audit_required ON "SinistreSap";
CREATE CONSTRAINT TRIGGER ars_sinistre_sap_audit_required
  AFTER INSERT OR UPDATE ON "SinistreSap"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_sap_audit_required_v6();

CREATE OR REPLACE FUNCTION ars_sinistre_append_only_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are append-only', TG_TABLE_NAME USING ERRCODE = '23514';
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_event_append_only ON "SinistreEvent";
CREATE TRIGGER ars_sinistre_event_append_only
  BEFORE UPDATE OR DELETE ON "SinistreEvent"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_append_only_v6();
DROP TRIGGER IF EXISTS ars_sinistre_audit_append_only ON "SinistreAudit";
CREATE TRIGGER ars_sinistre_audit_append_only
  BEFORE UPDATE OR DELETE ON "SinistreAudit"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_append_only_v6();

COMMIT;
