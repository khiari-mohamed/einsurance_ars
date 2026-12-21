-- 20261221100000_comptabilite_integrity_v3
-- Forward-only. No existing row is read for update, rewritten or deleted; V2 is left untouched.
--
-- The V2 dateEcriture backfill is NOT changed: JournalEntry."createdAt" is TIMESTAMP(3) WITHOUT time zone holding
-- UTC, so (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Africa/Tunis')::date is the correct Tunis calendar day.

-- ---------------------------------------------------------------------------
-- 1. JournalEntry: always born BROUILLON, never into a closed month or closed year.
--    Lock order (same as the application): whole-year row, then month row.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ars_journal_entry_period_guard_v3() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_closed boolean;
  v_annee integer := EXTRACT(YEAR FROM NEW."dateEcriture")::int;
  v_mois integer := EXTRACT(MONTH FROM NEW."dateEcriture")::int;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."statut" = 'VALIDE' THEN
      RAISE EXCEPTION 'A journal entry must be created as BROUILLON and then validated' USING ERRCODE = '23514';
    END IF;
  ELSIF NOT (
    (OLD."statut" = 'BROUILLON' AND NEW."statut" = 'VALIDE')
    OR OLD."dateEcriture" IS DISTINCT FROM NEW."dateEcriture"
    OR OLD."fiscalPeriodId" IS DISTINCT FROM NEW."fiscalPeriodId"
  ) THEN
    RETURN NEW;
  END IF;

  SELECT "isClosed" INTO v_closed FROM "FiscalPeriod" WHERE "annee" = v_annee AND "mois" IS NULL FOR SHARE;
  IF COALESCE(v_closed, false) THEN
    RAISE EXCEPTION 'Fiscal year % is closed', v_annee USING ERRCODE = '23514';
  END IF;
  SELECT "isClosed" INTO v_closed FROM "FiscalPeriod" WHERE "annee" = v_annee AND "mois" = v_mois FOR SHARE;
  IF COALESCE(v_closed, false) THEN
    RAISE EXCEPTION 'Fiscal period %/% is closed', v_mois, v_annee USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_journal_entry_period_guard_v3 ON "JournalEntry";
CREATE TRIGGER trg_journal_entry_period_guard_v3
  BEFORE INSERT OR UPDATE ON "JournalEntry"
  FOR EACH ROW EXECUTE FUNCTION ars_journal_entry_period_guard_v3();

-- ---------------------------------------------------------------------------
-- 2. An account already used by a journal line keeps its number.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ars_plan_comptable_guard_v3() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."compte" IS DISTINCT FROM OLD."compte"
     AND EXISTS (SELECT 1 FROM "JournalLine" WHERE "planComptableId" = OLD."id") THEN
    RAISE EXCEPTION 'Account % is used by journal lines: its number cannot change', OLD."compte" USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_plan_comptable_guard_v3 ON "PlanComptable";
CREATE TRIGGER trg_plan_comptable_guard_v3
  BEFORE UPDATE ON "PlanComptable"
  FOR EACH ROW EXECUTE FUNCTION ars_plan_comptable_guard_v3();
