-- ============================================================================
-- sql/05_contract_v5.sql  —  ARS Réassurance, DB contract, round 4
-- Run AFTER the Prisma v4 migration, sql/03_contract.sql and sql/04_contract_v4.sql. Idempotent.
-- No Prisma change is needed: this file only adds / replaces functions, triggers and CHECK constraints
-- (no FK, no index), so Prisma's migration diff never sees anything to drop.
--
-- Closes
--   AUDIT-043  COMPENSATION = lettrage alone (no cash movement) + the lettrage must belong to the
--              same bordereau and the same counterparty                       [CDC p.5, p.12-13]
--   AUDIT-044  a link can no longer be broken AFTER it was made (parent rows are protected)
--   AUDIT-045  WorkflowTask: each task TYPE has its required parent(s); all parents must agree
--                                                                              [CDC p.4-5, p.10-14, PR24 p.10-13]
--   AUDIT-046  section / rubrique / bordereau consistency is protected in BOTH directions
--   AUDIT-047  BordereauPayment: explicit rule per bordereau type, per party and per direction
--                                                                              [CDC p.12-13, PR24 p.8-11]
--   + XOL "global line": one per bordereau, never on a proportional business   (client answer)
--   + resets JournalLine amounts to the NON-strict rule (AUDIT-042 stays OPEN, see bottom)
--
-- Why "forbid the change" instead of "recheck the children": accounting documents are corrected by
-- reversal, not by editing history. A receipt already used as evidence for a recovery, a lettrage or a
-- bordereau payment keeps its counterparty; to correct it, unlink (or reverse) first.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. Remove what this file supersedes (names used by 03 v3.1 and 04) so the final state is the same
--    whichever version of 03 was applied.
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS ars_bp_counterparty_trg      ON "BordereauPayment";
DROP TRIGGER IF EXISTS ars_recovery_coherence_trg   ON "SinistreRecovery";
DROP TRIGGER IF EXISTS ars_task_coherence_trg       ON "WorkflowTask";
DROP TRIGGER IF EXISTS ars_detail_fac_trg           ON "FacultativeAffaire";
DROP TRIGGER IF EXISTS ars_detail_traite_trg        ON "TraiteAffaire";
DROP FUNCTION IF EXISTS ars_bp_counterparty_guard();
DROP FUNCTION IF EXISTS ars_recovery_coherence_guard();
DROP FUNCTION IF EXISTS ars_task_coherence_guard();
DROP FUNCTION IF EXISTS ars_affaire_detail_on_detail();
DROP FUNCTION IF EXISTS ars_affaire_detail_on_affaire();
DROP FUNCTION IF EXISTS ars_affaire_detail_assert(text);
DROP FUNCTION IF EXISTS ars_affaire_detail_required();
ALTER TABLE "BordereauPayment" DROP CONSTRAINT IF EXISTS bp_traceability_chk;

-- ----------------------------------------------------------------------------
-- A. AUDIT-043 — COMPENSATION payments
--    [CDC p.5] a claim is recovered "auprès des réassureurs (encaissement) ou en soustraction de la prime
--    (compensation)"; [CDC p.12-13] netting of a situation. Compensation therefore moves NO cash:
--    it is evidenced by the lettrage that matched the amounts.
-- ----------------------------------------------------------------------------
ALTER TABLE "BordereauPayment" DROP CONSTRAINT IF EXISTS ars_bp_movement_chk;
ALTER TABLE "BordereauPayment" ADD CONSTRAINT ars_bp_movement_chk CHECK (
  CASE
    WHEN "modePaiement" = 'COMPENSATION'
      THEN "lettrageId" IS NOT NULL
       AND num_nonnulls("encaissementId", "decaissementId") = 0
    ELSE num_nonnulls("encaissementId", "decaissementId") = 1
       AND "lettrageId" IS NULL
  END) NOT VALID;

-- ----------------------------------------------------------------------------
-- B. AUDIT-047 — BordereauPayment guard (replaces the 04 version)
--
--  Counterparty rules
--    * a bank movement linked to a bordereau is always with the CÉDANTE or the RÉASSUREUR: the assuré and
--      the co-courtier never settle a bordereau (the assuré pays the GROSS premium, [CDC p.12] step 1,
--      which is not a bordereau payment; the co-courtier is paid commission, not a bordereau balance)
--    * the movement's party must be the bordereau's own party; a bordereau that has no cédante (or no
--      réassureur) can not be settled by a cédante (or réassureur) movement
--  Expected party by bordereau type
--    CESSION_CEDANTE     -> CEDANTE        [CDC p.17: note de débit to the cédante]
--    CESSION_REASSUREUR  -> REASSUREUR     [CDC p.18]
--    SINISTRE_FACULTATIVE-> REASSUREUR or CEDANTE (claim account: recovered from the reinsurer, or paid out
--                           to the cédante)   [CDC p.19, p.5]
--    every other type    -> the bordereau's cédante or réassureur, whichever it carries
--  Direction (only when the bordereau states soldeDirection = the CDC netting rule, [CDC p.12-13])
--    CEDANTE_DOIT        -> receipt from the CÉDANTE          (primes > sinistres: the cédante pays)
--    ARS_DOIT            -> payment to the CÉDANTE            (sinistres > primes: ARS pays via the reinsurers)
--    ARS_DOIT_REASSUREUR -> payment to the RÉASSUREUR
--    REASSUREUR_DOIT     -> receipt from the RÉASSUREUR
--    EQUILIBRE           -> no cash at all (only a COMPENSATION)
--    NULL                -> direction not constrained (facultative bordereaux have no net-balance direction)
--  COMPENSATION
--    the lettrage must belong to the same counterparty, must not be an assuré lettrage, and must already
--    hold an item for THIS bordereau (create the lettrage and its items first, then the payment)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ars_bordereau_payment_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  b_type "BordereauType"; b_ced text; b_rea text; b_dir "SituationSoldeDirection";
  m_party "FinancialPartyType"; m_ced text; m_rea text; m_receipt boolean;
  l_ced text; l_rea text; l_assure text;
BEGIN
  SELECT "type", "cedanteId", "reassureurId", "soldeDirection"
    INTO b_type, b_ced, b_rea, b_dir
    FROM "Bordereau" WHERE "id" = NEW."bordereauId";
  IF NOT FOUND THEN
    RETURN NEW; -- the foreign key reports the missing bordereau
  END IF;

  ------------------------------------------------------------------ COMPENSATION
  IF NEW."modePaiement" = 'COMPENSATION' THEN
    SELECT "cedanteId", "reassureurId", "assureId" INTO l_ced, l_rea, l_assure
      FROM "Lettrage" WHERE "id" = NEW."lettrageId";
    IF NOT FOUND THEN
      RETURN NEW; -- the foreign key reports the missing lettrage
    END IF;
    IF l_assure IS NOT NULL
       OR (l_ced IS NOT NULL AND l_ced IS DISTINCT FROM b_ced)
       OR (l_rea IS NOT NULL AND l_rea IS DISTINCT FROM b_rea) THEN
      RAISE EXCEPTION 'BordereauPayment %: lettrage % is not the lettrage of the bordereau counterparty',
        NEW."id", NEW."lettrageId" USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM "LettrageItem"
                    WHERE "lettrageId" = NEW."lettrageId" AND "bordereauId" = NEW."bordereauId") THEN
      RAISE EXCEPTION 'BordereauPayment %: lettrage % has no item for bordereau %',
        NEW."id", NEW."lettrageId", NEW."bordereauId" USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  ------------------------------------------------------------------ cash movement
  IF b_dir = 'EQUILIBRE' THEN
    RAISE EXCEPTION 'BordereauPayment %: bordereau % is balanced (EQUILIBRE), no cash movement expected',
      NEW."id", NEW."bordereauId" USING ERRCODE = '23514';
  END IF;

  IF NEW."encaissementId" IS NOT NULL THEN
    m_receipt := true;
    SELECT "partyType", "cedanteId", "reassureurId" INTO m_party, m_ced, m_rea
      FROM "Encaissement" WHERE "id" = NEW."encaissementId";
  ELSE
    m_receipt := false;
    SELECT "partyType", "cedanteId", "reassureurId" INTO m_party, m_ced, m_rea
      FROM "Decaissement" WHERE "id" = NEW."decaissementId";
  END IF;
  IF NOT FOUND THEN
    RETURN NEW; -- the foreign key reports the missing movement
  END IF;

  IF m_party NOT IN ('CEDANTE', 'REASSUREUR') THEN
    RAISE EXCEPTION 'BordereauPayment %: a bordereau is settled with the cédante or the réassureur, not with %',
      NEW."id", m_party USING ERRCODE = '23514';
  END IF;
  IF m_party = 'CEDANTE'    AND (b_ced IS NULL OR m_ced IS DISTINCT FROM b_ced) THEN
    RAISE EXCEPTION 'BordereauPayment %: the movement cédante is not the cédante of bordereau %',
      NEW."id", NEW."bordereauId" USING ERRCODE = '23514';
  END IF;
  IF m_party = 'REASSUREUR' AND (b_rea IS NULL OR m_rea IS DISTINCT FROM b_rea) THEN
    RAISE EXCEPTION 'BordereauPayment %: the movement réassureur is not the réassureur of bordereau %',
      NEW."id", NEW."bordereauId" USING ERRCODE = '23514';
  END IF;

  IF b_type = 'CESSION_CEDANTE'    AND m_party <> 'CEDANTE' THEN
    RAISE EXCEPTION 'BordereauPayment %: a CESSION_CEDANTE bordereau is settled with the cédante', NEW."id"
      USING ERRCODE = '23514';
  END IF;
  IF b_type = 'CESSION_REASSUREUR' AND m_party <> 'REASSUREUR' THEN
    RAISE EXCEPTION 'BordereauPayment %: a CESSION_REASSUREUR bordereau is settled with the réassureur', NEW."id"
      USING ERRCODE = '23514';
  END IF;

  IF b_dir IS NOT NULL THEN
    IF NOT (   (b_dir = 'CEDANTE_DOIT'         AND m_party = 'CEDANTE'    AND m_receipt)
            OR (b_dir = 'ARS_DOIT'             AND m_party = 'CEDANTE'    AND NOT m_receipt)
            OR (b_dir = 'ARS_DOIT_REASSUREUR'  AND m_party = 'REASSUREUR' AND NOT m_receipt)
            OR (b_dir = 'REASSUREUR_DOIT'      AND m_party = 'REASSUREUR' AND m_receipt)) THEN
      RAISE EXCEPTION 'BordereauPayment %: a % movement with % (%) contradicts the balance direction %',
        NEW."id", CASE WHEN m_receipt THEN 'receipt' ELSE 'payment' END, m_party, b_type, b_dir
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_bordereau_payment_guard ON "BordereauPayment";
CREATE TRIGGER ars_bordereau_payment_guard
  BEFORE INSERT OR UPDATE OF "bordereauId","modePaiement","encaissementId","decaissementId","lettrageId"
  ON "BordereauPayment"
  FOR EACH ROW EXECUTE FUNCTION ars_bordereau_payment_guard();

-- ----------------------------------------------------------------------------
-- C. AUDIT-044 — protect links AFTER they exist
--    (04 validates a link when it is written; these triggers stop the PARENT from being edited
--     into a state that would make the existing link wrong)
-- ----------------------------------------------------------------------------
-- C1. a receipt that is already used keeps its party and its sinistre
CREATE OR REPLACE FUNCTION ars_encaissement_link_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."partyType", NEW."assureId", NEW."cedanteId", NEW."reassureurId", NEW."coCourtId", NEW."sinistreId")
     IS NOT DISTINCT FROM
     ROW(OLD."partyType", OLD."assureId", OLD."cedanteId", OLD."reassureurId", OLD."coCourtId", OLD."sinistreId") THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM "BordereauPayment" WHERE "encaissementId" = OLD."id")
  OR EXISTS (SELECT 1 FROM "SinistreRecovery" WHERE "encaissementId" = OLD."id")
  OR EXISTS (SELECT 1 FROM "LettrageItem"     WHERE "encaissementId" = OLD."id")
  OR EXISTS (SELECT 1 FROM "CashCall"         WHERE "encaissementId" = OLD."id") THEN
    RAISE EXCEPTION 'Encaissement %: party / sinistre cannot change while it is linked (bordereau payment, recovery, lettrage or cash call); unlink it first',
      OLD."id" USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_encaissement_link_guard ON "Encaissement";
CREATE TRIGGER ars_encaissement_link_guard
  BEFORE UPDATE OF "partyType","assureId","cedanteId","reassureurId","coCourtId","sinistreId" ON "Encaissement"
  FOR EACH ROW EXECUTE FUNCTION ars_encaissement_link_guard();

-- C2. same for a payment
CREATE OR REPLACE FUNCTION ars_decaissement_link_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."partyType", NEW."assureId", NEW."cedanteId", NEW."reassureurId", NEW."coCourtId", NEW."sinistreId")
     IS NOT DISTINCT FROM
     ROW(OLD."partyType", OLD."assureId", OLD."cedanteId", OLD."reassureurId", OLD."coCourtId", OLD."sinistreId") THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM "BordereauPayment" WHERE "decaissementId" = OLD."id")
  OR EXISTS (SELECT 1 FROM "SinistreRecovery" WHERE "compensationDecaissementId" = OLD."id")
  OR EXISTS (SELECT 1 FROM "LettrageItem"     WHERE "decaissementId" = OLD."id") THEN
    RAISE EXCEPTION 'Décaissement %: party / sinistre cannot change while it is linked (bordereau payment, recovery or lettrage); unlink it first',
      OLD."id" USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_decaissement_link_guard ON "Decaissement";
CREATE TRIGGER ars_decaissement_link_guard
  BEFORE UPDATE OF "partyType","assureId","cedanteId","reassureurId","coCourtId","sinistreId" ON "Decaissement"
  FOR EACH ROW EXECUTE FUNCTION ars_decaissement_link_guard();

-- C3. a bordereau that already has payments keeps its type, parties and balance direction.
--     (it also covers AUDIT-046: moving a bordereau to another affaire must not orphan its section lines)
CREATE OR REPLACE FUNCTION ars_bordereau_link_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."type", NEW."cedanteId", NEW."reassureurId", NEW."soldeDirection")
     IS DISTINCT FROM
     ROW(OLD."type", OLD."cedanteId", OLD."reassureurId", OLD."soldeDirection")
     AND EXISTS (SELECT 1 FROM "BordereauPayment" WHERE "bordereauId" = OLD."id") THEN
    RAISE EXCEPTION 'Bordereau %: type / cédante / réassureur / soldeDirection cannot change once payments exist',
      OLD."id" USING ERRCODE = '23514';
  END IF;
  IF NEW."affaireId" IS DISTINCT FROM OLD."affaireId" AND NEW."affaireId" IS NOT NULL
     AND EXISTS (SELECT 1 FROM "BordereauLine" l
                  WHERE l."bordereauId" = OLD."id" AND l."sectionId" IS NOT NULL
                    AND ars_section_affaire(l."sectionId") IS DISTINCT FROM NEW."affaireId") THEN
    RAISE EXCEPTION 'Bordereau %: its lines point at sections of another affaire', OLD."id"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_bordereau_link_guard ON "Bordereau";
CREATE TRIGGER ars_bordereau_link_guard
  BEFORE UPDATE OF "type","cedanteId","reassureurId","soldeDirection","affaireId" ON "Bordereau"
  FOR EACH ROW EXECUTE FUNCTION ars_bordereau_link_guard();

-- C4. a lettrage used by a compensation keeps its counterparty
CREATE OR REPLACE FUNCTION ars_lettrage_link_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."cedanteId", NEW."reassureurId", NEW."assureId")
     IS DISTINCT FROM ROW(OLD."cedanteId", OLD."reassureurId", OLD."assureId")
     AND EXISTS (SELECT 1 FROM "BordereauPayment" WHERE "lettrageId" = OLD."id") THEN
    RAISE EXCEPTION 'Lettrage %: counterparty cannot change while a compensation payment relies on it', OLD."id"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_lettrage_link_guard ON "Lettrage";
CREATE TRIGGER ars_lettrage_link_guard
  BEFORE UPDATE OF "cedanteId","reassureurId","assureId" ON "Lettrage"
  FOR EACH ROW EXECUTE FUNCTION ars_lettrage_link_guard();

-- C5. the last item that proves a compensation for a bordereau cannot be removed or moved
CREATE OR REPLACE FUNCTION ars_lettrage_item_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND ROW(NEW."lettrageId", NEW."bordereauId") IS NOT DISTINCT FROM ROW(OLD."lettrageId", OLD."bordereauId") THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM "BordereauPayment" p
              WHERE p."lettrageId" = OLD."lettrageId" AND p."bordereauId" = OLD."bordereauId"
                AND p."modePaiement" = 'COMPENSATION')
     AND NOT EXISTS (SELECT 1 FROM "LettrageItem" i
                      WHERE i."lettrageId" = OLD."lettrageId" AND i."bordereauId" = OLD."bordereauId"
                        AND i."id" <> OLD."id") THEN
    RAISE EXCEPTION 'LettrageItem %: it is the only evidence of a compensation payment', OLD."id"
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_lettrage_item_guard ON "LettrageItem";
CREATE TRIGGER ars_lettrage_item_guard
  BEFORE UPDATE OF "lettrageId","bordereauId" OR DELETE ON "LettrageItem"
  FOR EACH ROW EXECUTE FUNCTION ars_lettrage_item_guard();

-- C6. a cash call that has recoveries keeps its sinistre
CREATE OR REPLACE FUNCTION ars_cash_call_link_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."sinistreId" IS DISTINCT FROM OLD."sinistreId"
     AND EXISTS (SELECT 1 FROM "SinistreRecovery" WHERE "cashCallId" = OLD."id") THEN
    RAISE EXCEPTION 'CashCall %: sinistre cannot change while recoveries reference it', OLD."id"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_cash_call_link_guard ON "CashCall";
CREATE TRIGGER ars_cash_call_link_guard
  BEFORE UPDATE OF "sinistreId" ON "CashCall"
  FOR EACH ROW EXECUTE FUNCTION ars_cash_call_link_guard();

-- ----------------------------------------------------------------------------
-- D. AUDIT-046 — structure consistency in the other direction
-- ----------------------------------------------------------------------------
-- D1. a section cannot be moved to another traité (= another affaire) if claims, situation lines or
--     bordereau lines already point at it from the old affaire
CREATE OR REPLACE FUNCTION ars_section_move_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_new text;
BEGIN
  IF NEW."traiteId" IS NOT DISTINCT FROM OLD."traiteId" THEN
    RETURN NEW;
  END IF;
  SELECT "affaireId" INTO v_new FROM "TraiteAffaire" WHERE "id" = NEW."traiteId";
  IF EXISTS (SELECT 1 FROM "Sinistre"       WHERE "sectionId" = OLD."id" AND "affaireId" IS DISTINCT FROM v_new)
  OR EXISTS (SELECT 1 FROM "SituationLine"  WHERE "sectionId" = OLD."id" AND "affaireId" IS DISTINCT FROM v_new)
  OR EXISTS (SELECT 1 FROM "BordereauLine" l JOIN "Bordereau" b ON b."id" = l."bordereauId"
              WHERE l."sectionId" = OLD."id" AND b."affaireId" IS NOT NULL AND b."affaireId" IS DISTINCT FROM v_new) THEN
    RAISE EXCEPTION 'TraiteSection %: claims / situation lines / bordereau lines of another affaire still point at it',
      OLD."id" USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_section_move_guard ON "TraiteSection";
CREATE TRIGGER ars_section_move_guard
  BEFORE UPDATE OF "traiteId" ON "TraiteSection"
  FOR EACH ROW EXECUTE FUNCTION ars_section_move_guard();

-- D2. a rubrique cannot be moved to another traité while sections of the old one use it
CREATE OR REPLACE FUNCTION ars_rubrique_move_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."traiteId" IS DISTINCT FROM OLD."traiteId"
     AND EXISTS (SELECT 1 FROM "TraiteSection" WHERE "rubriqueId" = OLD."id" AND "traiteId" IS DISTINCT FROM NEW."traiteId") THEN
    RAISE EXCEPTION 'TreatyAccountRubrique %: sections of its current traité still use it', OLD."id"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_rubrique_move_guard ON "TreatyAccountRubrique";
CREATE TRIGGER ars_rubrique_move_guard
  BEFORE UPDATE OF "traiteId" ON "TreatyAccountRubrique"
  FOR EACH ROW EXECUTE FUNCTION ars_rubrique_move_guard();

-- D3. a detail row belongs to its affaire for life (moving it would silently move every section, claim
--     and situation that hangs under it)
CREATE OR REPLACE FUNCTION ars_detail_affaire_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."affaireId" IS DISTINCT FROM OLD."affaireId" THEN
    RAISE EXCEPTION '%.affaireId is immutable (detail row %)', TG_TABLE_NAME, OLD."id" USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_traite_affaire_immutable ON "TraiteAffaire";
CREATE TRIGGER ars_traite_affaire_immutable
  BEFORE UPDATE OF "affaireId" ON "TraiteAffaire"
  FOR EACH ROW EXECUTE FUNCTION ars_detail_affaire_immutable();
DROP TRIGGER IF EXISTS ars_facultative_affaire_immutable ON "FacultativeAffaire";
CREATE TRIGGER ars_facultative_affaire_immutable
  BEFORE UPDATE OF "affaireId" ON "FacultativeAffaire"
  FOR EACH ROW EXECUTE FUNCTION ars_detail_affaire_immutable();

-- ----------------------------------------------------------------------------
-- E. AUDIT-045 — WorkflowTask: required parent(s) per task TYPE + coherence (replaces the 04 version)
--    Derived from the documents (edit the CASE if ARS corrects a flow):
--      VALIDATION_COTATION / VALIDATION_BORDEREAUX   affaire            [CDC p.4 the two validation diamonds]
--      PRIME_ENCAISSEE_NOTIFIER                      affaire            [PR24 p.11 finance -> chargé de dossier]
--      VALIDATION_SINISTRE                           sinistre           [CDC p.5]
--      VERIFIER_REGLEMENT_CEDANTE                    sinistre           [CDC p.5 step 2]
--      AVIS_SINISTRE_REASSUREUR                      sinistre           [CDC p.11, PR24 p.12-13]
--      CASH_CALL_FOLLOW_UP                           sinistre           [CDC p.10, PR24 p.13]
--      RENOUVELLEMENT_TRAITE                         traité             [CDC p.11: parameters re-set each 1 Jan]
--      SAP_ANNUEL_31_DEC                             sinistre or traité + exercice  [CDC p.10 (fac), p.11 (XOL)]
--      SITUATION_A_COMPILER                          situation or traité            [CDC p.13-14]
--      ORDRE_REGLEMENT_REASSUREUR                    affaire or ordre de paiement   [PR24 p.11]
--      SWIFT_A_JOINDRE                               ordre de paiement              [PR24 p.11 copie du Swift]
--      ETAT_CA_TRIMESTRIEL_A_PRODUIRE                affaire, traité or situation   [PR24 p.10]
--      INTER_DEPARTEMENT_HANDOFF                     any (the "at least one parent" CHECK applies)
--    Coherence: every parent that is set must belong to the same affaire / traité.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ars_workflow_task_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_aff text := NEW."affaireId";
  s_aff text; t_aff text; sit_tr text; o_ref text; v_ok boolean;
BEGIN
  -- (1) required parents for the task type
  v_ok := CASE NEW."type"
    WHEN 'VALIDATION_COTATION'           THEN NEW."affaireId" IS NOT NULL
    WHEN 'VALIDATION_BORDEREAUX'         THEN NEW."affaireId" IS NOT NULL
    WHEN 'PRIME_ENCAISSEE_NOTIFIER'      THEN NEW."affaireId" IS NOT NULL
    WHEN 'VALIDATION_SINISTRE'           THEN NEW."sinistreId" IS NOT NULL
    WHEN 'VERIFIER_REGLEMENT_CEDANTE'    THEN NEW."sinistreId" IS NOT NULL
    WHEN 'AVIS_SINISTRE_REASSUREUR'      THEN NEW."sinistreId" IS NOT NULL
    WHEN 'CASH_CALL_FOLLOW_UP'           THEN NEW."sinistreId" IS NOT NULL
    WHEN 'RENOUVELLEMENT_TRAITE'         THEN NEW."traiteId" IS NOT NULL
    WHEN 'SAP_ANNUEL_31_DEC'             THEN (NEW."sinistreId" IS NOT NULL OR NEW."traiteId" IS NOT NULL)
                                              AND NEW."exercice" IS NOT NULL
    WHEN 'SITUATION_A_COMPILER'          THEN NEW."situationId" IS NOT NULL OR NEW."traiteId" IS NOT NULL
    WHEN 'ORDRE_REGLEMENT_REASSUREUR'    THEN NEW."affaireId" IS NOT NULL OR NEW."ordrePaiementId" IS NOT NULL
    WHEN 'SWIFT_A_JOINDRE'               THEN NEW."ordrePaiementId" IS NOT NULL
    WHEN 'ETAT_CA_TRIMESTRIEL_A_PRODUIRE' THEN NEW."affaireId" IS NOT NULL OR NEW."traiteId" IS NOT NULL
                                              OR NEW."situationId" IS NOT NULL
    ELSE true
  END;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'WorkflowTask %: type % does not have the parent record(s) it requires', NEW."id", NEW."type"
      USING ERRCODE = '23514';
  END IF;

  -- (2) all parents agree
  IF NEW."sinistreId" IS NOT NULL THEN
    SELECT "affaireId" INTO s_aff FROM "Sinistre" WHERE "id" = NEW."sinistreId";
    IF v_aff IS NOT NULL AND s_aff IS DISTINCT FROM v_aff THEN
      RAISE EXCEPTION 'WorkflowTask: sinistre % does not belong to affaire %', NEW."sinistreId", v_aff
        USING ERRCODE = '23514';
    END IF;
    v_aff := coalesce(v_aff, s_aff);
  END IF;

  IF NEW."traiteId" IS NOT NULL THEN
    SELECT "affaireId" INTO t_aff FROM "TraiteAffaire" WHERE "id" = NEW."traiteId";
    IF v_aff IS NOT NULL AND t_aff IS DISTINCT FROM v_aff THEN
      RAISE EXCEPTION 'WorkflowTask: traité % does not belong to affaire %', NEW."traiteId", v_aff
        USING ERRCODE = '23514';
    END IF;
    v_aff := coalesce(v_aff, t_aff);
  END IF;

  IF NEW."situationId" IS NOT NULL THEN
    SELECT "traiteId" INTO sit_tr FROM "Situation" WHERE "id" = NEW."situationId";
    IF NEW."traiteId" IS NOT NULL AND sit_tr IS NOT NULL AND sit_tr <> NEW."traiteId" THEN
      RAISE EXCEPTION 'WorkflowTask: situation % belongs to another traité', NEW."situationId"
        USING ERRCODE = '23514';
    END IF;
    -- a deal-level situation spans several affaires: it must contain a line of THIS affaire
    -- (or belong to this affaire's traité)
    IF v_aff IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM "SituationLine" WHERE "situationId" = NEW."situationId" AND "affaireId" = v_aff)
       AND NOT EXISTS (SELECT 1 FROM "Situation" s JOIN "TraiteAffaire" t ON t."id" = s."traiteId"
                        WHERE s."id" = NEW."situationId" AND t."affaireId" = v_aff) THEN
      RAISE EXCEPTION 'WorkflowTask: situation % has no line / traité for affaire %', NEW."situationId", v_aff
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- the ordre de paiement must be the payment of this affaire: through its décaissement, or by the
  -- affaire number printed on the order
  IF NEW."ordrePaiementId" IS NOT NULL AND v_aff IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "Decaissement" d
                      WHERE d."ordrePaiementId" = NEW."ordrePaiementId" AND d."affaireId" = v_aff)
     AND NOT EXISTS (SELECT 1 FROM "OrdrePaiement" o JOIN "Affaire" a ON a."numero" = o."referenceAffaire"
                      WHERE o."id" = NEW."ordrePaiementId" AND a."id" = v_aff) THEN
    RAISE EXCEPTION 'WorkflowTask: ordre de paiement % is not a payment of affaire %', NEW."ordrePaiementId", v_aff
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_workflow_task_guard ON "WorkflowTask";
CREATE TRIGGER ars_workflow_task_guard
  BEFORE INSERT OR UPDATE OF "type","affaireId","sinistreId","traiteId","situationId","ordrePaiementId","exercice"
  ON "WorkflowTask"
  FOR EACH ROW EXECUTE FUNCTION ars_workflow_task_guard();

-- ----------------------------------------------------------------------------
-- F. XOL "global line" (client answer: stored and exported separately)
--    at most ONE per bordereau (serialised with a row lock) and never on a PROPORTIONAL business.
--    The reassurance type is read from the traité / facultative the bordereau belongs to (directly or
--    through its situation). If it cannot be determined, the line is accepted (service decides).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ars_bordereau_global_line_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_aff text; v_sit text; v_rt text;
BEGIN
  IF NOT NEW."isGlobal" THEN
    RETURN NEW;
  END IF;
  -- NO KEY UPDATE serialises global-line writers without clashing with the FK's KEY SHARE locks
  SELECT "affaireId", "situationId" INTO v_aff, v_sit
    FROM "Bordereau" WHERE "id" = NEW."bordereauId" FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM "BordereauLine"
              WHERE "bordereauId" = NEW."bordereauId" AND "isGlobal" AND "id" <> NEW."id") THEN
    RAISE EXCEPTION 'Bordereau %: only one global line is allowed', NEW."bordereauId" USING ERRCODE = '23514';
  END IF;
  IF v_aff IS NULL AND v_sit IS NOT NULL THEN
    SELECT t."affaireId" INTO v_aff FROM "Situation" s JOIN "TraiteAffaire" t ON t."id" = s."traiteId"
     WHERE s."id" = v_sit;
  END IF;
  IF v_aff IS NOT NULL THEN
    SELECT "reassuranceType"::text INTO v_rt FROM "TraiteAffaire" WHERE "affaireId" = v_aff;
    IF v_rt IS NULL THEN
      SELECT "reassuranceType"::text INTO v_rt FROM "FacultativeAffaire" WHERE "affaireId" = v_aff;
    END IF;
    IF v_rt = 'PROPORTIONNEL' THEN
      RAISE EXCEPTION 'Bordereau %: a global line only exists on non-proportional business', NEW."bordereauId"
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_bordereau_global_line_guard ON "BordereauLine";
CREATE TRIGGER ars_bordereau_global_line_guard
  BEFORE INSERT OR UPDATE OF "isGlobal","bordereauId" ON "BordereauLine"
  FOR EACH ROW EXECUTE FUNCTION ars_bordereau_global_line_guard();

-- ----------------------------------------------------------------------------
-- G. JournalLine amounts: back to the NON-strict rule (AUDIT-042 is an open decision, see below)
-- ----------------------------------------------------------------------------
ALTER TABLE "JournalLine" DROP CONSTRAINT IF EXISTS jl_amounts_chk;
ALTER TABLE "JournalLine" ADD CONSTRAINT jl_amounts_chk CHECK (
  COALESCE("debit", 0) >= 0 AND COALESCE("credit", 0) >= 0
  AND NOT (COALESCE("debit", 0) > 0 AND COALESCE("credit", 0) > 0)) NOT VALID;

COMMIT;

-- ============================================================================
-- Validate the NOT VALID constraint once legacy rows are clean:
--   SELECT id FROM "BordereauPayment" WHERE NOT (CASE WHEN "modePaiement"='COMPENSATION'
--     THEN "lettrageId" IS NOT NULL AND num_nonnulls("encaissementId","decaissementId")=0
--     ELSE num_nonnulls("encaissementId","decaissementId")=1 AND "lettrageId" IS NULL END);
--   ALTER TABLE "BordereauPayment" VALIDATE CONSTRAINT ars_bp_movement_chk;
--
-- STILL OPEN (business decisions, deliberately not enforced; ready-to-use blocks are in sql/04):
--   AUDIT-038  exactly one leader on a PLACEMENT_REALISE affaire.
--              CDC p.9-10 only says "en mentionnant le leader"; PR24 p.6 has the slip de couverture signed by
--              "le réassureur leader". Recommendation: enable it, but only for an affaire that has at least
--              one reinsurer row, once ARS confirms that a placement made directly through the Aon subsidiary
--              (PR24 p.6 "filiale Aon") still names a leader.
--   AUDIT-042  zero-value journal lines. Not in the CDC. Enable only after the generator drops 0-amount lines.
-- ============================================================================