-- ============================================================================
-- ARS Réassurance, consolidated DB contract, review revision 14
-- Run after the Prisma schema migrations. Idempotent. Triggers / functions only.
--
-- Implements the following contract checks; PostgreSQL execution and concurrency tests are still required.
--   AUDIT-048  a bordereau linked to a SITUATION is checked on every situation change, including when both
--              affaireId and situationId are set; new ownership is resolved from NEW.traiteId.
--   AUDIT-049  the Situation row is locked (before the treaty row) whenever XOL eligibility is resolved.
--   AUDIT-050  WorkflowTask serializes payment relationship checks through OrdrePaiement; parent-side guards
--              protect situation, sinistre, traité, and payment links.
--   AUDIT-051  guarded-table writes serialize through one transaction-scoped advisory lock.
--   AFFAIRE    every Affaire has exactly one detail row matching its type at transaction commit.
--
-- DECISION (flagged, easy to relax): a bordereau LINE that carries a sectionId needs a business owner, i.e. the
-- bordereau must be tied to an affaire or to a situation of a traité. A line with a section on an unlinked
-- bordereau can not be checked, so it is refused. Treaty-less situations may contain multiple affaires;
-- each section line must match its own SituationLine rather than a single situation-wide owner.
--
-- All writes to the related tables acquire the same transaction-scoped advisory lock in a BEFORE
-- STATEMENT trigger, before PostgreSQL locks any affected row. This intentionally serializes those
-- writes so row-level guards cannot form parent/child lock inversions.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Helpers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ars_contract_global_lock_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'TRUNCATE is prohibited on ARS contract tables'
      USING ERRCODE = '23514';
  END IF;
  PERFORM pg_advisory_xact_lock(2147418111, 20261206);
  RETURN NULL;
END $$;

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'Affaire', 'TraiteAffaire', 'FacultativeAffaire',
    'Situation', 'SituationLine', 'TraiteSection',
    'Bordereau', 'BordereauLine', 'BordereauPayment',
    'Sinistre', 'SinistreRecovery', 'CashCall',
    'Encaissement', 'Decaissement', 'OrdrePaiement',
    'WorkflowTask'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS ars_contract_global_lock ON %I', v_table);
    EXECUTE format(
      'CREATE TRIGGER ars_contract_global_lock
       BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON %I
       FOR EACH STATEMENT EXECUTE FUNCTION ars_contract_global_lock_guard()',
      v_table
    );
  END LOOP;
END $$;

-- Shared serialization point for a workflow task and a payment insertion on the same payment order.
CREATE OR REPLACE FUNCTION ars_lock_workflow_ordre(p_ordre text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_ordre IS NOT NULL THEN
    PERFORM 1 FROM "OrdrePaiement" WHERE "id" = p_ordre FOR NO KEY UPDATE;       -- rank 11
  END IF;
END $$;

-- The detail row's business identity is immutable; section ownership resolution relies on it.
CREATE OR REPLACE FUNCTION ars_affaire_detail_identity_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% detail rows cannot be physically deleted; deactivate the affaire instead',
      TG_TABLE_NAME
      USING ERRCODE = '23514';
  END IF;
  IF NEW."affaireId" IS DISTINCT FROM OLD."affaireId" THEN
    RAISE EXCEPTION '%: affaireId is immutable', TG_TABLE_NAME
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_traite_affaire_identity_guard ON "TraiteAffaire";
CREATE TRIGGER ars_traite_affaire_identity_guard
  BEFORE UPDATE OF "affaireId" OR DELETE ON "TraiteAffaire"
  FOR EACH ROW EXECUTE FUNCTION ars_affaire_detail_identity_guard();

DROP TRIGGER IF EXISTS ars_facultative_affaire_identity_guard ON "FacultativeAffaire";
CREATE TRIGGER ars_facultative_affaire_identity_guard
  BEFORE UPDATE OF "affaireId" OR DELETE ON "FacultativeAffaire"
  FOR EACH ROW EXECUTE FUNCTION ars_affaire_detail_identity_guard();

CREATE OR REPLACE FUNCTION ars_affaire_detail_exactly_one_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_affaire text;
  v_type text;
  v_traite_count integer;
  v_facultative_count integer;
BEGIN
  IF TG_TABLE_NAME = 'Affaire' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN NULL;
    END IF;
    v_affaire := NEW."id";
  ELSIF TG_OP = 'DELETE' THEN
    v_affaire := OLD."affaireId";
  ELSE
    v_affaire := NEW."affaireId";
  END IF;

  SELECT "type"::text
    INTO v_type
    FROM "Affaire"
   WHERE "id" = v_affaire;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT count(*) INTO v_traite_count
    FROM "TraiteAffaire" WHERE "affaireId" = v_affaire;
  SELECT count(*) INTO v_facultative_count
    FROM "FacultativeAffaire" WHERE "affaireId" = v_affaire;

  IF v_type IN ('TRAITE', 'FAC_OB') THEN
    IF v_traite_count <> 1 OR v_facultative_count <> 0 THEN
      RAISE EXCEPTION
        'Affaire % of type % must have exactly one TraiteAffaire detail and no FacultativeAffaire detail',
        v_affaire, v_type
        USING ERRCODE = '23514';
    END IF;
  ELSIF v_type = 'FACULTATIVE' THEN
    IF v_facultative_count <> 1 OR v_traite_count <> 0 THEN
      RAISE EXCEPTION
        'Affaire % of type FACULTATIVE must have exactly one FacultativeAffaire detail and no TraiteAffaire detail',
        v_affaire
        USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'Affaire % has unsupported type %', v_affaire, v_type
      USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM "Affaire" a
      LEFT JOIN "TraiteAffaire" t ON t."affaireId" = a."id"
      LEFT JOIN "FacultativeAffaire" f ON f."affaireId" = a."id"
     GROUP BY a."id", a."type"
    HAVING
      (a."type"::text IN ('TRAITE', 'FAC_OB')
       AND (count(DISTINCT t."id") <> 1 OR count(DISTINCT f."id") <> 0))
      OR
      (a."type"::text = 'FACULTATIVE'
       AND (count(DISTINCT f."id") <> 1 OR count(DISTINCT t."id") <> 0))
      OR a."type"::text NOT IN ('TRAITE', 'FAC_OB', 'FACULTATIVE')
  ) THEN
    RAISE EXCEPTION 'Existing Affaire rows do not satisfy the exactly-one-detail contract';
  END IF;
END $$;

DROP TRIGGER IF EXISTS ars_affaire_detail_exactly_one ON "Affaire";
CREATE CONSTRAINT TRIGGER ars_affaire_detail_exactly_one
  AFTER INSERT OR UPDATE ON "Affaire"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ars_affaire_detail_exactly_one_guard();

DROP TRIGGER IF EXISTS ars_traite_detail_exactly_one ON "TraiteAffaire";
CREATE CONSTRAINT TRIGGER ars_traite_detail_exactly_one
  AFTER INSERT OR UPDATE OR DELETE ON "TraiteAffaire"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ars_affaire_detail_exactly_one_guard();

DROP TRIGGER IF EXISTS ars_facultative_detail_exactly_one ON "FacultativeAffaire";
CREATE CONSTRAINT TRIGGER ars_facultative_detail_exactly_one
  AFTER INSERT OR UPDATE OR DELETE ON "FacultativeAffaire"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ars_affaire_detail_exactly_one_guard();

-- Lock and resolve the business of a situation, and ensure an explicitly paired affaire is the same one.
-- For a situation without a treaty, a matching SituationLine is the business link.
CREATE OR REPLACE FUNCTION ars_situation_affaire_locked(p_situation text, p_affaire text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v_traite text; v_aff text;
BEGIN
  SELECT "traiteId" INTO v_traite
    FROM "Situation" WHERE "id" = p_situation FOR NO KEY UPDATE;                 -- rank 2
  IF NOT FOUND THEN
    RETURN NULL; -- the foreign key reports a missing situation
  END IF;

  IF v_traite IS NOT NULL THEN
    SELECT "affaireId" INTO v_aff
      FROM "TraiteAffaire" WHERE "id" = v_traite FOR NO KEY UPDATE;              -- rank 9
    IF p_affaire IS NOT NULL AND v_aff IS DISTINCT FROM p_affaire THEN
      RAISE EXCEPTION 'Bordereau: affaire % and situation % belong to different businesses',
        p_affaire, p_situation USING ERRCODE = '23514';
    END IF;
    RETURN v_aff;
  END IF;

  IF p_affaire IS NOT NULL THEN
    PERFORM 1 FROM "TraiteAffaire"
      WHERE "affaireId" = p_affaire FOR NO KEY UPDATE;                            -- rank 9; affaireId is unique
    IF NOT FOUND THEN
      PERFORM 1 FROM "FacultativeAffaire"
        WHERE "affaireId" = p_affaire FOR NO KEY UPDATE;                          -- rank 9; affaireId is unique
    END IF;
    PERFORM 1 FROM "SituationLine"
      WHERE "situationId" = p_situation AND "affaireId" = p_affaire
      ORDER BY "id" FOR NO KEY UPDATE;                                           -- rank 12
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Bordereau: affaire % has no line in situation %',
        p_affaire, p_situation USING ERRCODE = '23514';
    END IF;
    RETURN p_affaire;
  END IF;
  RETURN NULL;
END $$;

-- AUDIT-049: lock the Situation row (rank 2), then resolve its traité and lock the business row (rank 9)
CREATE OR REPLACE FUNCTION ars_business_type_locked(
  p_affaire text,
  p_situation text
) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_traite text;
  v_aff text := p_affaire;
  v_rt text;
  v_affaire_count integer;
BEGIN
  IF p_situation IS NOT NULL THEN
    -- The caller has already locked the Situation (rank 2).
    -- Read its treaty association without acquiring another lock.
    SELECT "traiteId"
      INTO v_traite
      FROM "Situation"
     WHERE "id" = p_situation;

    IF NOT FOUND THEN
      RETURN NULL;
    END IF;

    -- Treaty-backed situation: its treaty determines the affaire.
    IF v_traite IS NOT NULL THEN
      SELECT "affaireId", "reassuranceType"::text
        INTO v_aff, v_rt
        FROM "TraiteAffaire"
       WHERE "id" = v_traite
       FOR NO KEY UPDATE;

      IF NOT FOUND THEN
        RETURN NULL;
      END IF;

      IF p_affaire IS NOT NULL
         AND v_aff IS DISTINCT FROM p_affaire THEN
        RAISE EXCEPTION
          'Bordereau: affaire % and situation % belong to different businesses',
          p_affaire, p_situation
          USING ERRCODE = '23514';
      END IF;

      RETURN v_rt;
    END IF;

    -- Treaty-less situation, without a direct affaire:
    -- resolve only when exactly one distinct affaire exists.
    IF v_aff IS NULL THEN
      SELECT count(DISTINCT "affaireId"), min("affaireId")
        INTO v_affaire_count, v_aff
        FROM "SituationLine"
       WHERE "situationId" = p_situation;

      IF v_affaire_count = 0 THEN
        RETURN NULL;
      END IF;

      IF v_affaire_count > 1 THEN
        RAISE EXCEPTION
          'Bordereau: cannot determine one reassurance type for treaty-less situation % containing multiple affaires',
          p_situation
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  IF v_aff IS NULL THEN
    RETURN NULL;
  END IF;

  -- Lock the selected business detail at rank 9.
  -- Deliberately do not lock SituationLine here.
  SELECT "reassuranceType"::text
    INTO v_rt
    FROM "TraiteAffaire"
   WHERE "affaireId" = v_aff
   FOR NO KEY UPDATE;

  IF FOUND THEN
    RETURN v_rt;
  END IF;

  SELECT "reassuranceType"::text
    INTO v_rt
    FROM "FacultativeAffaire"
   WHERE "affaireId" = v_aff
   FOR NO KEY UPDATE;

  IF FOUND THEN
    RETURN v_rt;
  END IF;

  RETURN NULL;
END $$;

-- AUDIT-048: the affaire that OWNS a bordereau = its own affaireId, else the affaire of the traité of its situation.
-- Locks the Situation row (rank 2); needs no lock on the traité (affaireId is immutable).
CREATE OR REPLACE FUNCTION ars_bordereau_owner_locked(p_affaire text, p_situation text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  IF p_situation IS NOT NULL THEN
    v := ars_situation_affaire_locked(p_situation, p_affaire);
    RETURN coalesce(p_affaire, v);
  END IF;
  RETURN p_affaire;
END $$;

-- Read-only equivalent used by the section-move trigger, which already holds a section-row lock (rank 10).
-- It must not acquire lower-ranked Situation / treaty locks from that trigger.
CREATE OR REPLACE FUNCTION ars_bordereau_owner_matches(
  p_affaire text, p_situation text, p_expected_affaire text
) RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE v_situation_aff text;
BEGIN
  IF p_affaire IS NOT NULL AND p_affaire IS DISTINCT FROM p_expected_affaire THEN
    RETURN false;
  END IF;
  IF p_situation IS NULL THEN
    RETURN p_affaire IS NOT NULL AND p_affaire = p_expected_affaire;
  END IF;

  SELECT t."affaireId" INTO v_situation_aff
    FROM "Situation" s
    LEFT JOIN "TraiteAffaire" t ON t."id" = s."traiteId"
   WHERE s."id" = p_situation;
  IF v_situation_aff IS NOT NULL THEN
    RETURN v_situation_aff = p_expected_affaire
       AND (p_affaire IS NULL OR p_affaire = v_situation_aff);
  END IF;

  IF p_affaire IS NOT NULL THEN
    RETURN p_affaire = p_expected_affaire
       AND EXISTS (SELECT 1 FROM "SituationLine"
                    WHERE "situationId" = p_situation AND "affaireId" = p_expected_affaire);
  END IF;
  RETURN EXISTS (SELECT 1 FROM "SituationLine"
                  WHERE "situationId" = p_situation AND "affaireId" = p_expected_affaire);
END $$;

-- Resolve a treaty section's affaire. This migration enforces the TraiteAffaire.affaireId identity.
-- Rank 10: lock the section before reading its treaty owner.
CREATE OR REPLACE FUNCTION ars_section_affaire_locked(p_section text)
RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_traite text;
  v_aff text;
BEGIN
  SELECT "traiteId"
    INTO v_traite
    FROM "TraiteSection"
   WHERE "id" = p_section
   FOR NO KEY UPDATE;

  IF NOT FOUND OR v_traite IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT "affaireId"
    INTO v_aff
    FROM "TraiteAffaire"
   WHERE "id" = v_traite;

  RETURN v_aff;
END $$;

-- ----------------------------------------------------------------------------
-- 2. AUDIT-048 — bordereau lines and sections, owner resolved through the situation
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ars_bordereau_line_section_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_aff text;
  v_sit text;
  v_traite text;
  v_situation_aff text;
  v_section_aff text;
  v_reassurance_type text;
  v_affaire_count integer;
BEGIN
  IF NEW."sectionId" IS NULL AND NOT NEW."isGlobal" THEN
    RETURN NEW;
  END IF;

  -- Rank 1: lock the bordereau.
  SELECT "affaireId", "situationId"
    INTO v_aff, v_sit
    FROM "Bordereau"
   WHERE "id" = NEW."bordereauId"
   FOR NO KEY UPDATE;

  IF NEW."isGlobal" THEN
    v_reassurance_type := ars_business_type_locked(v_aff, v_sit);
    IF v_reassurance_type IS NULL OR v_reassurance_type = 'PROPORTIONNEL' THEN
      RAISE EXCEPTION
        'BordereauLine: a global XOL line requires known non-proportional business'
        USING ERRCODE = '23514';
    END IF;

    IF v_sit IS NOT NULL THEN
      SELECT "traiteId" INTO v_traite
        FROM "Situation" WHERE "id" = v_sit FOR NO KEY UPDATE;
      IF v_traite IS NULL THEN
        IF v_aff IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM "SituationLine"
           WHERE "situationId" = v_sit AND "affaireId" = v_aff
        ) THEN
          RAISE EXCEPTION
            'BordereauLine: global XOL affaire % has no line in situation %',
            v_aff, v_sit
            USING ERRCODE = '23514';
        END IF;

        IF v_aff IS NULL THEN
          SELECT count(DISTINCT "affaireId") INTO v_affaire_count
            FROM "SituationLine" WHERE "situationId" = v_sit;
          IF v_affaire_count <> 1 THEN
            RAISE EXCEPTION
              'BordereauLine: global XOL requires exactly one affaire in treaty-less situation %',
              v_sit
              USING ERRCODE = '23514';
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  IF NEW."sectionId" IS NULL THEN
    RETURN NEW;
  END IF;

  -- Rank 2, then rank 9: resolve and lock the situation's treaty, if any.
  IF v_sit IS NOT NULL THEN
    SELECT "traiteId"
      INTO v_traite
      FROM "Situation"
     WHERE "id" = v_sit
     FOR NO KEY UPDATE;

    IF v_traite IS NOT NULL THEN
      SELECT "affaireId"
        INTO v_situation_aff
        FROM "TraiteAffaire"
       WHERE "id" = v_traite
       FOR NO KEY UPDATE;

      IF v_aff IS NOT NULL AND v_aff IS DISTINCT FROM v_situation_aff THEN
        RAISE EXCEPTION
          'Bordereau %: direct affaire does not match situation % treaty',
          NEW."bordereauId", v_sit
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  -- Rank 10: resolve and lock the section's affaire.
  v_section_aff := ars_section_affaire_locked(NEW."sectionId");

  IF v_section_aff IS NULL THEN
    RAISE EXCEPTION
      'BordereauLine: section % has no resolvable affaire',
      NEW."sectionId"
      USING ERRCODE = '23514';
  END IF;

  -- If a direct affaire or treaty owner exists, the section must match it.
  IF coalesce(v_aff, v_situation_aff) IS NOT NULL THEN
    IF v_section_aff IS DISTINCT FROM coalesce(v_aff, v_situation_aff) THEN
      RAISE EXCEPTION 'BordereauLine: section % does not belong to the business of bordereau %',
        NEW."sectionId", NEW."bordereauId"
        USING ERRCODE = '23514';
    END IF;
  ELSE
    -- Treaty-less situation: the section's own affaire must have a line in this situation.
    IF v_sit IS NULL OR NOT EXISTS (
      SELECT 1
        FROM "SituationLine" sl
       WHERE sl."situationId" = v_sit
         AND sl."affaireId" = v_section_aff
    ) THEN
      RAISE EXCEPTION
        'BordereauLine: section % has no matching affaire in situation %',
        NEW."sectionId", v_sit
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Rank 12: lock the matching situation line after the section lock.
  IF v_sit IS NOT NULL AND v_situation_aff IS NULL THEN
    PERFORM 1
      FROM "SituationLine"
     WHERE "situationId" = v_sit
       AND "affaireId" = v_section_aff
     ORDER BY "id"
     FOR NO KEY UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION
        'BordereauLine: section % has no matching situation line',
        NEW."sectionId"
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_bordereau_line_section_guard ON "BordereauLine";
CREATE TRIGGER ars_bordereau_line_section_guard
  BEFORE INSERT OR UPDATE OF "bordereauId", "sectionId", "isGlobal"
  ON "BordereauLine"
  FOR EACH ROW EXECUTE FUNCTION ars_bordereau_line_section_guard();

-- Bordereau parent guard (replaces 06): checks in lock order  payments -> global line (2, 9) -> section lines (10)
CREATE OR REPLACE FUNCTION ars_bordereau_link_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_bordereau text := NEW."id";
  v_rt text;
  v_traite text;
  v_situation_aff text;
  v_section_aff text;
  v_has_global_xol boolean := false;
  v_affaire_count integer;
  v_section_affaires text[] := ARRAY[]::text[];
  v_line record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(NEW."type", NEW."cedanteId", NEW."reassureurId", NEW."soldeDirection")
       IS DISTINCT FROM
       ROW(OLD."type", OLD."cedanteId", OLD."reassureurId", OLD."soldeDirection")
       AND EXISTS (
         SELECT 1
           FROM "BordereauPayment"
          WHERE "bordereauId" = OLD."id"
       ) THEN
      RAISE EXCEPTION
        'Bordereau %: type / cédante / réassureur / soldeDirection cannot change once payments exist',
        OLD."id"
        USING ERRCODE = '23514';
    END IF;

    IF ROW(NEW."affaireId", NEW."situationId")
       IS NOT DISTINCT FROM
       ROW(OLD."affaireId", OLD."situationId") THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Rank 2: lock and resolve the new situation.
  IF NEW."situationId" IS NOT NULL THEN
    SELECT "traiteId"
      INTO v_traite
      FROM "Situation"
     WHERE "id" = NEW."situationId"
     FOR NO KEY UPDATE;

    -- Rank 9: lock the treaty and resolve its affaire.
    IF v_traite IS NOT NULL THEN
      SELECT "affaireId"
        INTO v_situation_aff
        FROM "TraiteAffaire"
       WHERE "id" = v_traite
       FOR NO KEY UPDATE;

      IF NEW."affaireId" IS NOT NULL
         AND NEW."affaireId" IS DISTINCT FROM v_situation_aff THEN
        RAISE EXCEPTION
          'Bordereau %: affaire % does not match situation % treaty affaire %',
          v_bordereau, NEW."affaireId", NEW."situationId", v_situation_aff
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  -- Preserve the XOL global-line restriction.
  v_has_global_xol := EXISTS (
    SELECT 1
      FROM "BordereauLine"
     WHERE "bordereauId" = v_bordereau
       AND "isGlobal"
  );
  IF v_has_global_xol THEN
    v_rt := ars_business_type_locked(
      NEW."affaireId",
      NEW."situationId"
    );

    IF v_rt IS NULL OR v_rt = 'PROPORTIONNEL' THEN
      RAISE EXCEPTION
        'Bordereau %: it carries an XOL global line and can only point at known non-proportional business',
        v_bordereau
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Validate every section line against the direct affaire, treaty affaire, or its own SituationLine.
  -- Acquire all section locks before taking any SituationLine locks.
  FOR v_line IN
    SELECT "id", "sectionId"
      FROM "BordereauLine"
     WHERE "bordereauId" = v_bordereau
       AND "sectionId" IS NOT NULL
     ORDER BY "sectionId", "id"
  LOOP
    -- Rank 10: resolve and lock the section's affaire.
    v_section_aff := ars_section_affaire_locked(v_line."sectionId");

    IF v_section_aff IS NULL THEN
      RAISE EXCEPTION
        'BordereauLine %: section % has no resolvable affaire',
        v_line."id", v_line."sectionId"
        USING ERRCODE = '23514';
    END IF;

    v_section_affaires := array_append(v_section_affaires, v_section_aff);

    IF NEW."affaireId" IS NOT NULL
       OR v_situation_aff IS NOT NULL THEN
      IF v_section_aff IS DISTINCT FROM
         coalesce(NEW."affaireId", v_situation_aff) THEN
        RAISE EXCEPTION
          'BordereauLine %: section % does not belong to the new bordereau business',
          v_line."id", v_line."sectionId"
          USING ERRCODE = '23514';
      END IF;
    ELSE
      -- No direct affaire and no treaty owner: validate the relationship before taking any line locks.
      IF NEW."situationId" IS NULL THEN
        RAISE EXCEPTION
          'BordereauLine %: section lines require an affaire or situation owner',
          v_line."id"
          USING ERRCODE = '23514';
      END IF;

      IF NOT EXISTS (
        SELECT 1
          FROM "SituationLine"
         WHERE "situationId" = NEW."situationId"
           AND "affaireId" = v_section_aff
      ) THEN
        RAISE EXCEPTION
          'BordereauLine %: section affaire % has no line in situation %',
          v_line."id", v_section_aff, NEW."situationId"
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END LOOP;

  -- Rank 12: after all section locks, lock every required SituationLine in primary-key order.
  IF NEW."situationId" IS NOT NULL AND v_traite IS NULL THEN
    PERFORM 1
      FROM "SituationLine" sl
     WHERE sl."situationId" = NEW."situationId"
       AND (
         sl."affaireId" = ANY(v_section_affaires)
         OR sl."affaireId" = NEW."affaireId"
         OR (v_has_global_xol AND NEW."affaireId" IS NULL)
       )
     ORDER BY sl."id"
     FOR NO KEY UPDATE;

    -- XOL on a treaty-less situation without a direct affaire depends on the situation's sole affair.
    IF v_has_global_xol AND NEW."affaireId" IS NULL THEN
      SELECT count(DISTINCT sl."affaireId")
        INTO v_affaire_count
        FROM "SituationLine" sl
       WHERE sl."situationId" = NEW."situationId";

      IF v_affaire_count IS DISTINCT FROM 1 THEN
        RAISE EXCEPTION
          'Bordereau %: global XOL requires exactly one affaire in treaty-less situation %',
        v_bordereau, NEW."situationId"
          USING ERRCODE = '23514';
      END IF;
    END IF;

    -- This check also applies when the bordereau has no section lines.
    IF NEW."affaireId" IS NOT NULL
       AND NOT EXISTS (
         SELECT 1
           FROM "SituationLine"
          WHERE "situationId" = NEW."situationId"
            AND "affaireId" = NEW."affaireId"
       ) THEN
      RAISE EXCEPTION
        'Bordereau %: affaire % has no line in treaty-less situation %',
        v_bordereau, NEW."affaireId", NEW."situationId"
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_bordereau_link_guard ON "Bordereau";
CREATE TRIGGER ars_bordereau_link_guard
  BEFORE INSERT OR UPDATE OF
    "affaireId", "situationId",
    "type", "cedanteId", "reassureurId", "soldeDirection"
  ON "Bordereau"
  FOR EACH ROW EXECUTE FUNCTION ars_bordereau_link_guard();

-- Situation parent guard (replaces 06): tasks, XOL global lines, section lines of its bordereaux
CREATE OR REPLACE FUNCTION ars_situation_link_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_rt text; v_new_aff text;
BEGIN
  IF NEW."traiteId" IS NOT DISTINCT FROM OLD."traiteId" THEN
    RETURN NEW;
  END IF;
  IF NEW."traiteId" IS NOT NULL THEN
    SELECT "affaireId", "reassuranceType"::text INTO v_new_aff, v_rt
      FROM "TraiteAffaire" WHERE "id" = NEW."traiteId" FOR NO KEY UPDATE;       -- rank 9
  END IF;
  IF EXISTS (
    SELECT 1 FROM "WorkflowTask" t
     WHERE t."situationId" = OLD."id"
       AND (
         (t."traiteId" IS NOT NULL AND t."traiteId" IS DISTINCT FROM NEW."traiteId")
         OR (
           t."affaireId" IS NOT NULL
           AND NOT (
             (v_new_aff IS NOT NULL AND t."affaireId" = v_new_aff)
             OR EXISTS (SELECT 1 FROM "SituationLine" sl
                         WHERE sl."situationId" = OLD."id" AND sl."affaireId" = t."affaireId")
           )
         )
       )
  ) THEN
    RAISE EXCEPTION 'Situation %: changing its traité would invalidate a workflow task parent relationship', OLD."id"
      USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM "BordereauLine" l JOIN "Bordereau" b ON b."id" = l."bordereauId"
              WHERE l."isGlobal" AND b."situationId" = OLD."id"
                AND (v_rt IS NULL OR v_rt = 'PROPORTIONNEL'
                     OR (b."affaireId" IS NOT NULL AND b."affaireId" IS DISTINCT FROM v_new_aff))) THEN
    RAISE EXCEPTION 'Situation %: linked bordereaux with global XOL lines require the matching non-proportional traité',
      OLD."id" USING ERRCODE = '23514';
  END IF;
  -- Direct affaire links must remain consistent with the new treaty, or with a line of a treaty-less situation.
  IF EXISTS (SELECT 1 FROM "Bordereau" b
              WHERE b."situationId" = OLD."id" AND b."affaireId" IS NOT NULL
                AND ((NEW."traiteId" IS NOT NULL AND b."affaireId" IS DISTINCT FROM v_new_aff)
                  OR (NEW."traiteId" IS NULL AND NOT EXISTS (
                        SELECT 1 FROM "SituationLine" sl
                         WHERE sl."situationId" = OLD."id" AND sl."affaireId" = b."affaireId")))) THEN
    RAISE EXCEPTION 'Situation %: a linked bordereau affaire does not match the new situation relationship', OLD."id"
      USING ERRCODE = '23514';
  END IF;
  -- AUDIT-048: treaty-less situations can contain lines for multiple affaires; match each section to a line.
  IF EXISTS (
    SELECT 1
      FROM "BordereauLine" l
      JOIN "Bordereau" b ON b."id" = l."bordereauId"
      CROSS JOIN LATERAL (
        SELECT ars_section_affaire_locked(l."sectionId") AS "affaireId"
      ) section_owner
     WHERE b."situationId" = OLD."id"
       AND l."sectionId" IS NOT NULL
       AND (
         CASE
           WHEN b."affaireId" IS NOT NULL THEN
             section_owner."affaireId" IS NOT DISTINCT FROM b."affaireId"
           WHEN v_new_aff IS NOT NULL THEN
             section_owner."affaireId" IS NOT DISTINCT FROM v_new_aff
           ELSE EXISTS (
             SELECT 1 FROM "SituationLine" sl
              WHERE sl."situationId" = OLD."id"
                AND sl."affaireId" = section_owner."affaireId"
           )
         END
       ) IS NOT TRUE
  ) THEN
    RAISE EXCEPTION 'Situation %: a bordereau section must match its affaire, new treaty, or a situation line',
      OLD."id"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_situation_link_guard ON "Situation";
CREATE TRIGGER ars_situation_link_guard
  BEFORE UPDATE OF "traiteId"
  ON "Situation"
  FOR EACH ROW EXECUTE FUNCTION ars_situation_link_guard();

CREATE OR REPLACE FUNCTION ars_sinistre_task_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."affaireId" IS NOT DISTINCT FROM OLD."affaireId" THEN
      RETURN NEW;
    END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM "WorkflowTask" WHERE "sinistreId" = OLD."id"
  ) THEN
    RAISE EXCEPTION
      'Sinistre %: its affaire relationship cannot change while workflow tasks depend on it',
      OLD."id" USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_task_guard ON "Sinistre";
CREATE TRIGGER ars_sinistre_task_guard
  BEFORE UPDATE OF "affaireId" OR DELETE ON "Sinistre"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_task_guard();

-- Section move guard (replaces 05): bordereau lines are checked against the owner resolved through the
-- direct affaire, the situation's treaty, or a matching SituationLine for treaty-less situations.
CREATE OR REPLACE FUNCTION ars_section_move_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_new text;
BEGIN
  IF NEW."traiteId" IS NOT DISTINCT FROM OLD."traiteId" THEN
    RETURN NEW;
  END IF;
  SELECT "affaireId" INTO v_new FROM "TraiteAffaire" WHERE "id" = NEW."traiteId";
  IF EXISTS (SELECT 1 FROM "Sinistre"      WHERE "sectionId" = OLD."id" AND "affaireId" IS DISTINCT FROM v_new)
  OR EXISTS (SELECT 1 FROM "SituationLine" WHERE "sectionId" = OLD."id" AND "affaireId" IS DISTINCT FROM v_new)
  OR EXISTS (SELECT 1 FROM "BordereauLine" l
               JOIN "Bordereau" b ON b."id" = l."bordereauId"
              WHERE l."sectionId" = OLD."id"
                AND NOT ars_bordereau_owner_matches(b."affaireId", b."situationId", v_new)) THEN
    RAISE EXCEPTION 'TraiteSection %: claims / situation lines / bordereau lines of another business still point at it',
      OLD."id" USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_section_move_guard ON "TraiteSection";
CREATE TRIGGER ars_section_move_guard
  BEFORE UPDATE OF "traiteId"
  ON "TraiteSection"
  FOR EACH ROW EXECUTE FUNCTION ars_section_move_guard();

-- ----------------------------------------------------------------------------
-- 3. AUDIT-051 — recovery guard follows the lock order: Encaissement (3) -> Decaissement (4) -> CashCall (7)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ars_sinistre_recovery_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  m_type "FinancialPartyType"; m_rea text; m_sin text; c_sin text;
BEGIN
  IF NEW."encaissementId" IS NOT NULL THEN
    SELECT "partyType", "reassureurId", "sinistreId" INTO m_type, m_rea, m_sin
      FROM "Encaissement" WHERE "id" = NEW."encaissementId" FOR NO KEY UPDATE;
    IF m_type IS DISTINCT FROM 'REASSUREUR' OR m_rea IS DISTINCT FROM NEW."reassureurId" THEN
      RAISE EXCEPTION 'SinistreRecovery: encaissement % is not a receipt from reinsurer %',
        NEW."encaissementId", NEW."reassureurId" USING ERRCODE = '23514';
    END IF;
    IF m_sin IS NOT NULL AND m_sin <> NEW."sinistreId" THEN
      RAISE EXCEPTION 'SinistreRecovery: encaissement % belongs to another sinistre', NEW."encaissementId"
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."compensationDecaissementId" IS NOT NULL THEN
    SELECT "partyType", "reassureurId", "sinistreId" INTO m_type, m_rea, m_sin
      FROM "Decaissement" WHERE "id" = NEW."compensationDecaissementId" FOR NO KEY UPDATE;
    IF m_type IS DISTINCT FROM 'REASSUREUR' OR m_rea IS DISTINCT FROM NEW."reassureurId" THEN
      RAISE EXCEPTION 'SinistreRecovery: décaissement % is not a payment to reinsurer %',
        NEW."compensationDecaissementId", NEW."reassureurId" USING ERRCODE = '23514';
    END IF;
    IF m_sin IS NOT NULL AND m_sin <> NEW."sinistreId" THEN
      RAISE EXCEPTION 'SinistreRecovery: décaissement % belongs to another sinistre', NEW."compensationDecaissementId"
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."cashCallId" IS NOT NULL THEN
    SELECT "sinistreId" INTO c_sin FROM "CashCall" WHERE "id" = NEW."cashCallId" FOR NO KEY UPDATE;
    IF c_sin IS DISTINCT FROM NEW."sinistreId" THEN
      RAISE EXCEPTION 'SinistreRecovery: cash call % belongs to another sinistre', NEW."cashCallId"
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_sinistre_recovery_guard ON "SinistreRecovery";
CREATE TRIGGER ars_sinistre_recovery_guard
  BEFORE INSERT OR UPDATE OF
    "encaissementId", "compensationDecaissementId",
    "cashCallId", "reassureurId", "sinistreId"
  ON "SinistreRecovery"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_recovery_guard();

-- ----------------------------------------------------------------------------
-- 4. AUDIT-050 + 051 — WorkflowTask: lock parents in order, then validate payment rows
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ars_workflow_task_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_aff text := NEW."affaireId";
  v_parent text;
  s_aff text; t_aff text; sit_tr text; v_ok boolean;
BEGIN
  -- ---- lock phase, global lock order (Situation 2, Sinistre 8, Traité 9, Ordre 11, SituationLine 12)
  IF TG_OP = 'UPDATE' THEN
    PERFORM 1 FROM "Situation"
      WHERE "id" IN (OLD."situationId", NEW."situationId")
      ORDER BY "id" FOR NO KEY UPDATE;
    PERFORM 1 FROM "Sinistre"
      WHERE "id" IN (OLD."sinistreId", NEW."sinistreId")
      ORDER BY "id" FOR NO KEY UPDATE;
    PERFORM 1 FROM "TraiteAffaire"
      WHERE "id" IN (OLD."traiteId", NEW."traiteId")
      ORDER BY "id" FOR NO KEY UPDATE;
    FOR v_parent IN
      SELECT DISTINCT parent_id
        FROM unnest(ARRAY[OLD."ordrePaiementId", NEW."ordrePaiementId"]) AS parents(parent_id)
       WHERE parent_id IS NOT NULL
       ORDER BY parent_id
    LOOP
      PERFORM ars_lock_workflow_ordre(v_parent); -- rank 11
    END LOOP;
    PERFORM 1 FROM "SituationLine"
      WHERE "situationId" IN (OLD."situationId", NEW."situationId")
      ORDER BY "situationId", "id" FOR NO KEY UPDATE;
  ELSE
    IF NEW."situationId" IS NOT NULL THEN
      PERFORM 1 FROM "Situation" WHERE "id" = NEW."situationId" FOR NO KEY UPDATE;
    END IF;
    IF NEW."sinistreId" IS NOT NULL THEN
      PERFORM 1 FROM "Sinistre" WHERE "id" = NEW."sinistreId" FOR NO KEY UPDATE;
    END IF;
    IF NEW."traiteId" IS NOT NULL THEN
      PERFORM 1 FROM "TraiteAffaire" WHERE "id" = NEW."traiteId" FOR NO KEY UPDATE;
    END IF;
    PERFORM ars_lock_workflow_ordre(NEW."ordrePaiementId"); -- rank 11
    IF NEW."situationId" IS NOT NULL THEN
      PERFORM 1 FROM "SituationLine"
        WHERE "situationId" = NEW."situationId"
        ORDER BY "id" FOR NO KEY UPDATE;
    END IF;
  END IF;

  -- ---- check phase: payment relationship reads occur after the shared parent lock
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
    IF v_aff IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM "SituationLine" WHERE "situationId" = NEW."situationId" AND "affaireId" = v_aff)
       AND NOT EXISTS (SELECT 1 FROM "Situation" s JOIN "TraiteAffaire" t ON t."id" = s."traiteId"
                        WHERE s."id" = NEW."situationId" AND t."affaireId" = v_aff) THEN
      RAISE EXCEPTION 'WorkflowTask: situation % has no line / traité for affaire %', NEW."situationId", v_aff
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."ordrePaiementId" IS NOT NULL AND v_aff IS NOT NULL
     AND EXISTS (SELECT 1 FROM "Decaissement" d
                  WHERE d."ordrePaiementId" = NEW."ordrePaiementId"
                    AND d."affaireId" IS NOT NULL
                    AND d."affaireId" IS DISTINCT FROM v_aff) THEN
    RAISE EXCEPTION 'WorkflowTask: ordre de paiement % has a décaissement for another affaire %',
      NEW."ordrePaiementId", v_aff USING ERRCODE = '23514';
  END IF;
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
  BEFORE INSERT OR UPDATE
  ON "WorkflowTask"
  FOR EACH ROW EXECUTE FUNCTION ars_workflow_task_guard();

-- parent-side: what a task relied on can not be edited away from under it
-- (a) a décaissement of the ordre: affaire / ordre cannot change or disappear
CREATE OR REPLACE FUNCTION ars_decaissement_task_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."ordrePaiementId" IS NOT NULL THEN
      -- Serialize with task creation before checking the task's affaire relationship (rank 11).
      PERFORM ars_lock_workflow_ordre(NEW."ordrePaiementId");
      IF NEW."affaireId" IS NOT NULL
         AND EXISTS (SELECT 1 FROM "WorkflowTask"
                      WHERE "ordrePaiementId" = NEW."ordrePaiementId"
                        AND "affaireId" IS NOT NULL
                        AND "affaireId" IS DISTINCT FROM NEW."affaireId") THEN
        RAISE EXCEPTION 'Décaissement: affaire % conflicts with a workflow task for ordre de paiement %',
          NEW."affaireId", NEW."ordrePaiementId" USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND ROW(NEW."affaireId", NEW."ordrePaiementId") IS NOT DISTINCT FROM ROW(OLD."affaireId", OLD."ordrePaiementId") THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM ars_lock_workflow_ordre(OLD."ordrePaiementId");
  ELSIF TG_OP = 'UPDATE' THEN
    -- PostgreSQL has already locked this tuple before the BEFORE ROW trigger. Task creation only
    -- locks the parent and reads Decaissement rows, avoiding a parent/child lock inversion.
    -- If reassigned, acquire both parent locks in stable ID order.
    IF OLD."ordrePaiementId" IS NULL THEN
      PERFORM ars_lock_workflow_ordre(NEW."ordrePaiementId");
    ELSIF NEW."ordrePaiementId" IS NULL OR OLD."ordrePaiementId" <= NEW."ordrePaiementId" THEN
      PERFORM ars_lock_workflow_ordre(OLD."ordrePaiementId");
      IF NEW."ordrePaiementId" IS DISTINCT FROM OLD."ordrePaiementId" THEN
        PERFORM ars_lock_workflow_ordre(NEW."ordrePaiementId");
      END IF;
    ELSE
      PERFORM ars_lock_workflow_ordre(NEW."ordrePaiementId");
      PERFORM ars_lock_workflow_ordre(OLD."ordrePaiementId");
    END IF;
  END IF;
  IF OLD."ordrePaiementId" IS NOT NULL
     AND EXISTS (SELECT 1 FROM "WorkflowTask" WHERE "ordrePaiementId" = OLD."ordrePaiementId" AND "affaireId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Décaissement %: affaire / ordre de paiement cannot change while workflow tasks rely on that ordre', OLD."id"
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."ordrePaiementId" IS NOT NULL AND NEW."affaireId" IS NOT NULL
     AND EXISTS (SELECT 1 FROM "WorkflowTask"
                  WHERE "ordrePaiementId" = NEW."ordrePaiementId"
                    AND "affaireId" IS NOT NULL
                    AND "affaireId" IS DISTINCT FROM NEW."affaireId") THEN
    RAISE EXCEPTION 'Décaissement: affaire % conflicts with a workflow task for ordre de paiement %',
      NEW."affaireId", NEW."ordrePaiementId" USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_decaissement_task_guard ON "Decaissement";
CREATE TRIGGER ars_decaissement_task_guard
  BEFORE INSERT OR UPDATE OF "affaireId","ordrePaiementId" OR DELETE ON "Decaissement"
  FOR EACH ROW EXECUTE FUNCTION ars_decaissement_task_guard();

-- (b) the affaire number printed on the ordre
CREATE OR REPLACE FUNCTION ars_ordre_task_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."referenceAffaire" IS DISTINCT FROM OLD."referenceAffaire"
     AND EXISTS (SELECT 1 FROM "WorkflowTask" WHERE "ordrePaiementId" = OLD."id" AND "affaireId" IS NOT NULL) THEN
    RAISE EXCEPTION 'OrdrePaiement %: referenceAffaire cannot change while workflow tasks rely on it', OLD."id"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ars_ordre_task_guard ON "OrdrePaiement";
CREATE TRIGGER ars_ordre_task_guard
  BEFORE UPDATE OF "referenceAffaire" ON "OrdrePaiement"
  FOR EACH ROW EXECUTE FUNCTION ars_ordre_task_guard();

-- (c) the situation line that ties a situation to an affaire: it can not be deleted or moved while a task
--     relies on it and neither another line nor the traité of the situation still ties them
CREATE OR REPLACE FUNCTION ars_situation_line_task_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_traite text;
  v_treat_aff text;
  v_section_aff text;
  v_old_line_remains boolean;
  v_affaire_count integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT "traiteId" INTO v_traite
      FROM "Situation" WHERE "id" = NEW."situationId" FOR NO KEY UPDATE;
    IF v_traite IS NOT NULL THEN
      SELECT "affaireId" INTO v_treat_aff
        FROM "TraiteAffaire" WHERE "id" = v_traite FOR NO KEY UPDATE;
      IF NEW."affaireId" IS DISTINCT FROM v_treat_aff THEN
        RAISE EXCEPTION
          'SituationLine: affaire % does not match situation % treaty affaire %',
          NEW."affaireId", NEW."situationId", v_treat_aff
          USING ERRCODE = '23514';
      END IF;
    END IF;

    IF NEW."sectionId" IS NOT NULL THEN
      v_section_aff := ars_section_affaire_locked(NEW."sectionId");
      IF v_section_aff IS NULL OR v_section_aff IS DISTINCT FROM NEW."affaireId" THEN
        RAISE EXCEPTION
          'SituationLine: section % does not belong to affaire %',
          NEW."sectionId", NEW."affaireId"
          USING ERRCODE = '23514';
      END IF;
    END IF;

    IF v_traite IS NULL AND EXISTS (
      SELECT 1
        FROM "BordereauLine" l
        JOIN "Bordereau" b ON b."id" = l."bordereauId"
       WHERE l."isGlobal" AND b."situationId" = NEW."situationId"
         AND b."affaireId" IS NULL
    ) THEN
      SELECT count(DISTINCT "affaireId") INTO v_affaire_count
        FROM (
          SELECT "affaireId" FROM "SituationLine"
           WHERE "situationId" = NEW."situationId"
          UNION
          SELECT NEW."affaireId"
        ) lines_after;
      IF v_affaire_count <> 1 THEN
        RAISE EXCEPTION
          'SituationLine: adding affaire % would invalidate a global XOL line on situation %',
          NEW."affaireId", NEW."situationId"
          USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND ROW(NEW."situationId", NEW."affaireId", NEW."sectionId")
       IS NOT DISTINCT FROM
         ROW(OLD."situationId", OLD."affaireId", OLD."sectionId") THEN
    RETURN NEW;
  END IF;

  SELECT "traiteId" INTO v_traite
    FROM "Situation" WHERE "id" = OLD."situationId" FOR NO KEY UPDATE;
  IF v_traite IS NOT NULL THEN
    SELECT "affaireId" INTO v_treat_aff
      FROM "TraiteAffaire" WHERE "id" = v_traite FOR NO KEY UPDATE;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    SELECT EXISTS (
      SELECT 1 FROM "SituationLine" l
       WHERE l."situationId" = OLD."situationId"
         AND l."affaireId" = OLD."affaireId"
         AND l."id" <> OLD."id"
    ) OR (
      NEW."situationId" = OLD."situationId"
      AND NEW."affaireId" = OLD."affaireId"
    ) INTO v_old_line_remains;
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM "SituationLine" l
       WHERE l."situationId" = OLD."situationId"
         AND l."affaireId" = OLD."affaireId"
         AND l."id" <> OLD."id"
    ) INTO v_old_line_remains;
  END IF;

  IF NOT v_old_line_remains AND v_treat_aff IS DISTINCT FROM OLD."affaireId" THEN
    IF EXISTS (
      SELECT 1 FROM "WorkflowTask" t
       WHERE t."situationId" = OLD."situationId"
         AND t."affaireId" = OLD."affaireId"
    ) THEN
      RAISE EXCEPTION
        'SituationLine %: a workflow task relies on this situation-affaire link',
        OLD."id" USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
      SELECT 1 FROM "Bordereau" b
       WHERE b."situationId" = OLD."situationId"
         AND b."affaireId" = OLD."affaireId"
    ) OR EXISTS (
      SELECT 1
        FROM "BordereauLine" l
        JOIN "Bordereau" b ON b."id" = l."bordereauId"
        JOIN "TraiteSection" s ON s."id" = l."sectionId"
        JOIN "TraiteAffaire" t ON t."id" = s."traiteId"
       WHERE b."situationId" = OLD."situationId"
         AND b."affaireId" IS NULL
         AND t."affaireId" = OLD."affaireId"
    ) THEN
      RAISE EXCEPTION
        'SituationLine %: a bordereau depends on this situation-affaire link',
        OLD."id" USING ERRCODE = '23514';
    END IF;
  END IF;

  IF v_traite IS NULL AND EXISTS (
    SELECT 1
      FROM "BordereauLine" l
      JOIN "Bordereau" b ON b."id" = l."bordereauId"
     WHERE l."isGlobal" AND b."situationId" = OLD."situationId"
       AND b."affaireId" IS NULL
  ) THEN
    IF TG_OP = 'UPDATE' THEN
      SELECT count(DISTINCT "affaireId") INTO v_affaire_count
        FROM (
          SELECT "affaireId" FROM "SituationLine"
           WHERE "situationId" = OLD."situationId" AND "id" <> OLD."id"
          UNION
          SELECT NEW."affaireId"
           WHERE NEW."situationId" = OLD."situationId"
        ) lines_after;
    ELSE
      SELECT count(DISTINCT "affaireId") INTO v_affaire_count
        FROM "SituationLine"
       WHERE "situationId" = OLD."situationId" AND "id" <> OLD."id";
    END IF;
    IF v_affaire_count <> 1 THEN
      RAISE EXCEPTION
        'SituationLine %: removing or moving it would invalidate a global XOL line on situation %',
        OLD."id", OLD."situationId"
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    SELECT "traiteId" INTO v_traite
      FROM "Situation" WHERE "id" = NEW."situationId" FOR NO KEY UPDATE;
    IF v_traite IS NOT NULL THEN
      SELECT "affaireId" INTO v_treat_aff
        FROM "TraiteAffaire" WHERE "id" = v_traite FOR NO KEY UPDATE;
      IF NEW."affaireId" IS DISTINCT FROM v_treat_aff THEN
        RAISE EXCEPTION
          'SituationLine: affaire % does not match new situation % treaty affaire %',
          NEW."affaireId", NEW."situationId", v_treat_aff
          USING ERRCODE = '23514';
      END IF;
    END IF;
    IF NEW."sectionId" IS NOT NULL THEN
      v_section_aff := ars_section_affaire_locked(NEW."sectionId");
      IF v_section_aff IS NULL OR v_section_aff IS DISTINCT FROM NEW."affaireId" THEN
        RAISE EXCEPTION
          'SituationLine: section % does not belong to affaire %',
          NEW."sectionId", NEW."affaireId"
          USING ERRCODE = '23514';
      END IF;
    END IF;

    IF NEW."situationId" IS DISTINCT FROM OLD."situationId"
       AND v_traite IS NULL
       AND EXISTS (
         SELECT 1
           FROM "BordereauLine" l
           JOIN "Bordereau" b ON b."id" = l."bordereauId"
          WHERE l."isGlobal" AND b."situationId" = NEW."situationId"
            AND b."affaireId" IS NULL
       ) THEN
      SELECT count(DISTINCT "affaireId") INTO v_affaire_count
        FROM (
          SELECT "affaireId" FROM "SituationLine"
           WHERE "situationId" = NEW."situationId"
          UNION
          SELECT NEW."affaireId"
        ) lines_after;
      IF v_affaire_count <> 1 THEN
        RAISE EXCEPTION
          'SituationLine: moving this line would invalidate a global XOL line on situation %',
          NEW."situationId"
          USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS ars_situation_line_task_guard ON "SituationLine";
CREATE TRIGGER ars_situation_line_task_guard
  BEFORE INSERT OR UPDATE OF "situationId", "affaireId", "sectionId" OR DELETE ON "SituationLine"
  FOR EACH ROW EXECUTE FUNCTION ars_situation_line_task_guard();

COMMIT;