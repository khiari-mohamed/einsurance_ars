-- Fail closed at the database boundary when no claim participation exists.
-- Keep the opening-balance-aware due amount introduced by the prior migration.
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
    SELECT COALESCE(sp."montantPart", 0) INTO v_owed
    FROM "SinistreParticipation" sp
    WHERE sp."sinistreId" = NEW."sinistreId"
      AND sp."reassureurId" = NEW."reassureurId"
      AND sp."layerId" IS NOT DISTINCT FROM NEW."layerId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Recovery requires a matching SinistreParticipation for this reinsurer and layer'
        USING ERRCODE = '23514';
    END IF;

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
