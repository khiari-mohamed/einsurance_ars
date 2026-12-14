-- Serialize recovery writes by the claim row. This prevents concurrent
-- recovery inserts from observing the same remaining ceiling.
CREATE OR REPLACE FUNCTION ars_sinistre_recovery_integrity_v6()
RETURNS trigger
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

  PERFORM 1
  FROM "Sinistre"
  WHERE "id" = NEW."sinistreId"
  FOR UPDATE;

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
      RAISE EXCEPTION 'Only an unpaid recovery can be cancelled'
        USING ERRCODE = '23514';
    END IF;
    IF NEW."sinistreId" IS DISTINCT FROM OLD."sinistreId"
       OR NEW."reassureurId" IS DISTINCT FROM OLD."reassureurId"
       OR NEW."layerId" IS DISTINCT FROM OLD."layerId"
       OR NEW."methode" IS DISTINCT FROM OLD."methode"
       OR NEW."currency" IS DISTINCT FROM OLD."currency" THEN
      RAISE EXCEPTION 'Recovery identity fields are immutable'
        USING ERRCODE = '23514';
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
    FROM "Encaissement"
    WHERE "id" = NEW."encaissementId";
    IF v_movement_currency IS DISTINCT FROM NEW."currency" THEN
      RAISE EXCEPTION 'Recovery receipt currency must match the recovery currency'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."compensationDecaissementId" IS NOT NULL THEN
    SELECT "currency" INTO v_movement_currency
    FROM "Decaissement"
    WHERE "id" = NEW."compensationDecaissementId";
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
        v_other_recoveries + NEW."montant", v_owed
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_recovery_integrity ON "SinistreRecovery";
CREATE TRIGGER ars_sinistre_recovery_integrity
  BEFORE INSERT OR UPDATE OR DELETE ON "SinistreRecovery"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_recovery_integrity_v6();

-- A payment reversal allocation changes the amount owed. Recheck recoveries
-- for the same reinsurer/layer immediately after the reversal allocation is
-- inserted.
CREATE OR REPLACE FUNCTION ars_sinistre_payment_participation_guard_v6()
RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_sinistre text;
  v_reversal_of text;
  v_claim_pct numeric;
  v_original_pct numeric;
  v_original_part numeric;
  v_already_reversed numeric;
  v_projected_owed numeric;
  v_recovery_total numeric;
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

  PERFORM 1
  FROM "Sinistre"
  WHERE "id" = v_sinistre
  FOR UPDATE;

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
      NEW."partPct", v_claim_pct
      USING ERRCODE = '23514';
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

  -- NEW is not yet visible to aggregate queries, so add it explicitly.
  SELECT COALESCE(SUM(pp."montantPart"), 0) + NEW."montantPart"
    INTO v_projected_owed
  FROM "SinistrePaymentParticipation" pp
  JOIN "SinistrePayment" p ON p."id" = pp."paymentId"
  WHERE p."sinistreId" = v_sinistre
    AND pp."reassureurId" = NEW."reassureurId"
    AND pp."layerId" IS NOT DISTINCT FROM NEW."layerId";

  SELECT COALESCE(SUM(r."montant"), 0)
    INTO v_recovery_total
  FROM "SinistreRecovery" r
  WHERE r."sinistreId" = v_sinistre
    AND r."reassureurId" = NEW."reassureurId"
    AND r."layerId" IS NOT DISTINCT FROM NEW."layerId"
    AND r."statut" <> 'ANNULE';

  IF v_recovery_total > v_projected_owed THEN
    RAISE EXCEPTION 'Payment reversal would leave recoveries above the newly owed share'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_payment_participation_guard ON "SinistrePaymentParticipation";
CREATE TRIGGER ars_sinistre_payment_participation_guard
  BEFORE INSERT OR UPDATE OR DELETE ON "SinistrePaymentParticipation"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_payment_participation_guard_v6();
