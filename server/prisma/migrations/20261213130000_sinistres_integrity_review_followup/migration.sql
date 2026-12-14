BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "SinistreRecovery" r
    JOIN "Sinistre" s ON s."id" = r."sinistreId"
    LEFT JOIN "Encaissement" e ON e."id" = r."encaissementId"
    WHERE r."encaissementId" IS NOT NULL
      AND (
        e."id" IS NULL
        OR e."sinistreId" IS DISTINCT FROM r."sinistreId"
        OR e."partyType" IS DISTINCT FROM 'REASSUREUR'
        OR e."reassureurId" IS DISTINCT FROM r."reassureurId"
        OR e."currency" IS DISTINCT FROM r."currency"
        OR (e."affaireId" IS NOT NULL AND e."affaireId" IS DISTINCT FROM s."affaireId")
      )
  ) THEN
    RAISE EXCEPTION 'Existing direct recoveries have incompatible receipts; resolve before applying the Sinistres follow-up migration';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "SinistreRecovery" r
    JOIN "Sinistre" s ON s."id" = r."sinistreId"
    LEFT JOIN "Decaissement" d ON d."id" = r."compensationDecaissementId"
    WHERE r."compensationDecaissementId" IS NOT NULL
      AND (
        d."id" IS NULL
        OR d."affaireId" IS DISTINCT FROM s."affaireId"
        OR d."partyType" IS DISTINCT FROM 'REASSUREUR'
        OR d."reassureurId" IS DISTINCT FROM r."reassureurId"
        OR d."currency" IS DISTINCT FROM r."currency"
        OR (d."sinistreId" IS NOT NULL AND d."sinistreId" IS DISTINCT FROM r."sinistreId")
      )
  ) THEN
    RAISE EXCEPTION 'Existing compensations have incompatible disbursements; resolve before applying the Sinistres follow-up migration';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "SinistreRecovery" r
    LEFT JOIN "CashCall" c ON c."id" = r."cashCallId"
    LEFT JOIN "Encaissement" e ON e."id" = c."encaissementId"
    WHERE r."cashCallId" IS NOT NULL
      AND (
        c."id" IS NULL
        OR c."sinistreId" IS DISTINCT FROM r."sinistreId"
        OR (c."encaissementId" IS NOT NULL AND (
          e."id" IS NULL
          OR e."sinistreId" IS DISTINCT FROM r."sinistreId"
          OR e."partyType" IS DISTINCT FROM 'REASSUREUR'
          OR e."reassureurId" IS DISTINCT FROM r."reassureurId"
          OR e."currency" IS DISTINCT FROM r."currency"
        ))
      )
  ) THEN
    RAISE EXCEPTION 'Existing recoveries have incompatible cash-call links; resolve before applying the Sinistres follow-up migration';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "Sinistre"
    WHERE "statut" IN ('REGLEMENT_VERIFIE', 'EN_COURS_VALIDATION', 'VALIDE',
                       'DECLARE_REASSUREURS', 'COMPTABILISE', 'EN_RECUPERATION',
                       'RECUPERE', 'FLUX_COMPTABILISES', 'CLOS')
      AND ("reglementCedanteVerifieAt" IS NULL OR "reglementCedanteVerifiePar" IS NULL)
  ) THEN
    RAISE EXCEPTION 'Existing claims past settlement verification lack checkpoint metadata; resolve before applying the Sinistres follow-up migration';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION ars_sinistre_recovery_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_affaire_id text;
  v_movement_party "FinancialPartyType";
  v_movement_reassureur text;
  v_movement_sinistre text;
  v_movement_currency text;
  v_movement_affaire text;
  v_call_sinistre text;
  v_call_encaissement text;
BEGIN
  SELECT "affaireId" INTO v_affaire_id
  FROM "Sinistre"
  WHERE "id" = NEW."sinistreId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SinistreRecovery refers to a missing claim %', NEW."sinistreId"
      USING ERRCODE = '23503';
  END IF;

  IF NEW."encaissementId" IS NOT NULL THEN
    SELECT "partyType", "reassureurId", "sinistreId", "currency", "affaireId"
      INTO v_movement_party, v_movement_reassureur, v_movement_sinistre,
           v_movement_currency, v_movement_affaire
    FROM "Encaissement"
    WHERE "id" = NEW."encaissementId"
    FOR NO KEY UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Recovery receipt % does not exist', NEW."encaissementId"
        USING ERRCODE = '23503';
    END IF;
    IF v_movement_party IS DISTINCT FROM 'REASSUREUR'
       OR v_movement_reassureur IS DISTINCT FROM NEW."reassureurId" THEN
      RAISE EXCEPTION 'Recovery receipt must be from the recorded reinsurer'
        USING ERRCODE = '23514';
    END IF;
    IF v_movement_sinistre IS DISTINCT FROM NEW."sinistreId" THEN
      RAISE EXCEPTION 'Recovery receipt must reference the same claim'
        USING ERRCODE = '23514';
    END IF;
    IF v_movement_currency IS DISTINCT FROM NEW."currency" THEN
      RAISE EXCEPTION 'Recovery receipt currency must match the recovery currency'
        USING ERRCODE = '23514';
    END IF;
    IF v_movement_affaire IS NOT NULL
       AND v_movement_affaire IS DISTINCT FROM v_affaire_id THEN
      RAISE EXCEPTION 'Recovery receipt affaire must match the claim affaire'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."compensationDecaissementId" IS NOT NULL THEN
    SELECT "partyType", "reassureurId", "sinistreId", "currency", "affaireId"
      INTO v_movement_party, v_movement_reassureur, v_movement_sinistre,
           v_movement_currency, v_movement_affaire
    FROM "Decaissement"
    WHERE "id" = NEW."compensationDecaissementId"
    FOR NO KEY UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Recovery compensation disbursement % does not exist',
        NEW."compensationDecaissementId" USING ERRCODE = '23503';
    END IF;
    IF v_movement_party IS DISTINCT FROM 'REASSUREUR'
       OR v_movement_reassureur IS DISTINCT FROM NEW."reassureurId" THEN
      RAISE EXCEPTION 'Recovery compensation must be a disbursement to the recorded reinsurer'
        USING ERRCODE = '23514';
    END IF;
    IF v_movement_affaire IS DISTINCT FROM v_affaire_id THEN
      RAISE EXCEPTION 'Recovery compensation disbursement must belong to the claim affaire'
        USING ERRCODE = '23514';
    END IF;
    IF v_movement_sinistre IS NOT NULL
       AND v_movement_sinistre IS DISTINCT FROM NEW."sinistreId" THEN
      RAISE EXCEPTION 'Recovery compensation disbursement references another claim'
        USING ERRCODE = '23514';
    END IF;
    IF v_movement_currency IS DISTINCT FROM NEW."currency" THEN
      RAISE EXCEPTION 'Recovery compensation currency must match the recovery currency'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."cashCallId" IS NOT NULL THEN
    SELECT "sinistreId", "encaissementId"
      INTO v_call_sinistre, v_call_encaissement
    FROM "CashCall"
    WHERE "id" = NEW."cashCallId"
    FOR NO KEY UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Recovery cash call % does not exist', NEW."cashCallId"
        USING ERRCODE = '23503';
    END IF;
    IF v_call_sinistre IS DISTINCT FROM NEW."sinistreId" THEN
      RAISE EXCEPTION 'Recovery cash call must belong to the same claim'
        USING ERRCODE = '23514';
    END IF;

    IF v_call_encaissement IS NOT NULL THEN
      SELECT "partyType", "reassureurId", "sinistreId", "currency"
        INTO v_movement_party, v_movement_reassureur, v_movement_sinistre,
             v_movement_currency
      FROM "Encaissement"
      WHERE "id" = v_call_encaissement;
      IF NOT FOUND
         OR v_movement_party IS DISTINCT FROM 'REASSUREUR'
         OR v_movement_sinistre IS DISTINCT FROM NEW."sinistreId"
         OR v_movement_reassureur IS DISTINCT FROM NEW."reassureurId"
         OR v_movement_currency IS DISTINCT FROM NEW."currency" THEN
        RAISE EXCEPTION 'Recovery cash-call receipt must match its claim, reinsurer and currency'
          USING ERRCODE = '23514';
      END IF;
    END IF;

  END IF;

  RETURN NEW;
END $$;

-- Reattach the relationship guard after replacing its function; keep the integrity trigger independent.
DROP TRIGGER IF EXISTS ars_sinistre_recovery_guard ON "SinistreRecovery";
CREATE TRIGGER ars_sinistre_recovery_guard
  BEFORE INSERT OR UPDATE OF
    "encaissementId", "compensationDecaissementId", "cashCallId",
    "reassureurId", "sinistreId", "layerId", "methode", "currency"
  ON "SinistreRecovery"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_recovery_guard();

CREATE OR REPLACE FUNCTION ars_sinistre_recovery_encaissement_update_guard_v7() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "SinistreRecovery" r
    JOIN "Sinistre" s ON s."id" = r."sinistreId"
    WHERE r."encaissementId" = NEW."id"
      AND (
        NEW."sinistreId" IS DISTINCT FROM r."sinistreId"
        OR NEW."partyType" IS DISTINCT FROM 'REASSUREUR'
        OR NEW."reassureurId" IS DISTINCT FROM r."reassureurId"
        OR NEW."currency" IS DISTINCT FROM r."currency"
        OR (NEW."affaireId" IS NOT NULL AND NEW."affaireId" IS DISTINCT FROM s."affaireId")
      )
  ) THEN
    RAISE EXCEPTION 'Encaissement update would invalidate a linked sinistre recovery'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "CashCall" c
    JOIN "SinistreRecovery" r ON r."cashCallId" = c."id"
    WHERE c."encaissementId" = NEW."id"
      AND (
        c."sinistreId" IS DISTINCT FROM r."sinistreId"
        OR NEW."sinistreId" IS DISTINCT FROM r."sinistreId"
        OR NEW."partyType" IS DISTINCT FROM 'REASSUREUR'
        OR NEW."reassureurId" IS DISTINCT FROM r."reassureurId"
        OR NEW."currency" IS DISTINCT FROM r."currency"
      )
  ) THEN
    RAISE EXCEPTION 'Encaissement update would invalidate a linked cash-call recovery'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_recovery_encaissement_update_guard ON "Encaissement";
CREATE TRIGGER ars_sinistre_recovery_encaissement_update_guard
  BEFORE UPDATE OF "affaireId", "sinistreId", "partyType", "reassureurId", "currency"
  ON "Encaissement"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_recovery_encaissement_update_guard_v7();

CREATE OR REPLACE FUNCTION ars_sinistre_recovery_decaissement_update_guard_v7() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "SinistreRecovery" r
    JOIN "Sinistre" s ON s."id" = r."sinistreId"
    WHERE r."compensationDecaissementId" = NEW."id"
      AND (
        NEW."affaireId" IS DISTINCT FROM s."affaireId"
        OR NEW."sinistreId" IS NOT NULL AND NEW."sinistreId" IS DISTINCT FROM r."sinistreId"
        OR NEW."partyType" IS DISTINCT FROM 'REASSUREUR'
        OR NEW."reassureurId" IS DISTINCT FROM r."reassureurId"
        OR NEW."currency" IS DISTINCT FROM r."currency"
      )
  ) THEN
    RAISE EXCEPTION 'Decaissement update would invalidate a linked sinistre recovery compensation'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_recovery_decaissement_update_guard ON "Decaissement";
CREATE TRIGGER ars_sinistre_recovery_decaissement_update_guard
  BEFORE UPDATE OF "affaireId", "sinistreId", "partyType", "reassureurId", "currency"
  ON "Decaissement"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_recovery_decaissement_update_guard_v7();

CREATE OR REPLACE FUNCTION ars_cashcall_receipt_guard_v6() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_party "FinancialPartyType";
  v_reassureur text;
  v_sinistre text;
  v_movement_currency text;
  v_claim_currency text;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "SinistreRecovery" r
    WHERE r."cashCallId" = NEW."id"
      AND r."sinistreId" IS DISTINCT FROM NEW."sinistreId"
  ) THEN
    RAISE EXCEPTION 'Cash call claim cannot change while linked recoveries exist'
      USING ERRCODE = '23514';
  END IF;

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

  IF EXISTS (
    SELECT 1
    FROM "SinistreRecovery" r
    WHERE r."cashCallId" = NEW."id"
      AND (
        r."sinistreId" IS DISTINCT FROM NEW."sinistreId"
        OR r."reassureurId" IS DISTINCT FROM v_reassureur
        OR r."currency" IS DISTINCT FROM v_movement_currency
      )
  ) THEN
    RAISE EXCEPTION 'Cash-call receipt must match every linked recovery'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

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

  IF EXISTS (
    SELECT 1
    FROM "CashCall" c
    JOIN "SinistreRecovery" r ON r."cashCallId" = c."id"
    WHERE c."encaissementId" = NEW."id"
      AND (
        c."sinistreId" IS DISTINCT FROM r."sinistreId"
        OR NEW."sinistreId" IS DISTINCT FROM r."sinistreId"
        OR NEW."reassureurId" IS DISTINCT FROM r."reassureurId"
        OR NEW."currency" IS DISTINCT FROM r."currency"
      )
  ) THEN
    RAISE EXCEPTION 'Cash-call receipt update would invalidate a linked recovery'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION ars_sinistre_settlement_checkpoint_v7() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."statut" IN ('REGLEMENT_VERIFIE', 'EN_COURS_VALIDATION', 'VALIDE',
                      'DECLARE_REASSUREURS', 'COMPTABILISE', 'EN_RECUPERATION',
                      'RECUPERE', 'FLUX_COMPTABILISES', 'CLOS')
     AND (NEW."reglementCedanteVerifieAt" IS NULL
       OR NEW."reglementCedanteVerifiePar" IS NULL) THEN
    RAISE EXCEPTION 'Sinistre requires cédante settlement verification before this workflow stage'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_fac_settlement_checkpoint ON "Sinistre";
DROP TRIGGER IF EXISTS ars_sinistre_settlement_checkpoint ON "Sinistre";
CREATE TRIGGER ars_sinistre_settlement_checkpoint
  BEFORE INSERT OR UPDATE OF "affaireId", "statut",
    "reglementCedanteVerifieAt", "reglementCedanteVerifiePar"
  ON "Sinistre"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_settlement_checkpoint_v7();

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
      AND a.xmin = pg_current_xact_id()::xid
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

COMMIT;
