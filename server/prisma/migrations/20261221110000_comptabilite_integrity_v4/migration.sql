-- V4 forward-only journal period guard.
-- dateEcriture is PostgreSQL DATE; all checks use its calendar year/month directly,
-- without timestamp or session-timezone conversions.
CREATE OR REPLACE FUNCTION ars_journal_entry_period_guard_v4() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_period_year integer;
  v_period_month integer;
  v_year_period_id text;
  v_month_period_id text;
  v_closed boolean;
  v_entry_year integer := EXTRACT(YEAR FROM NEW."dateEcriture")::int;
  v_entry_month integer := EXTRACT(MONTH FROM NEW."dateEcriture")::int;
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

  IF NEW."dateEcriture" IS NULL OR NEW."fiscalPeriodId" IS NULL THEN
    RAISE EXCEPTION 'A journal entry must reference a fiscal period for its accounting date' USING ERRCODE = '23514';
  END IF;

  SELECT "annee", "mois"
    INTO v_period_year, v_period_month
    FROM "FiscalPeriod"
    WHERE "id" = NEW."fiscalPeriodId";

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Referenced fiscal period % does not exist', NEW."fiscalPeriodId" USING ERRCODE = '23514';
  END IF;

  IF v_period_year <> v_entry_year
     OR (v_period_month IS NOT NULL AND v_period_month <> v_entry_month) THEN
    RAISE EXCEPTION 'Accounting date does not belong to referenced fiscal period %', NEW."fiscalPeriodId" USING ERRCODE = '23514';
  END IF;

  -- Match FiscalPeriodService's lock order: whole year, then month.
  SELECT "id", "isClosed"
    INTO v_year_period_id, v_closed
    FROM "FiscalPeriod"
    WHERE "annee" = v_entry_year AND "mois" IS NULL
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fiscal year % does not exist', v_entry_year USING ERRCODE = '23514';
  END IF;
  IF v_closed THEN
    RAISE EXCEPTION 'Fiscal year % is closed', v_entry_year USING ERRCODE = '23514';
  END IF;

  SELECT "id", "isClosed"
    INTO v_month_period_id, v_closed
    FROM "FiscalPeriod"
    WHERE "annee" = v_entry_year AND "mois" = v_entry_month
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fiscal period %/% does not exist', v_entry_month, v_entry_year USING ERRCODE = '23514';
  END IF;
  IF v_closed THEN
    RAISE EXCEPTION 'Fiscal period %/% is closed', v_entry_month, v_entry_year USING ERRCODE = '23514';
  END IF;

  IF (v_period_month IS NULL AND NEW."fiscalPeriodId" <> v_year_period_id)
     OR (v_period_month IS NOT NULL AND NEW."fiscalPeriodId" <> v_month_period_id) THEN
    RAISE EXCEPTION 'Referenced fiscal period % changed during validation', NEW."fiscalPeriodId" USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_journal_entry_period_guard_v3 ON "JournalEntry";
DROP TRIGGER IF EXISTS trg_00_journal_entry_period_guard_v4 ON "JournalEntry";
-- Run before the V2 validation guard, which also takes a period-row share lock.
CREATE TRIGGER trg_00_journal_entry_period_guard_v4
  BEFORE INSERT OR UPDATE ON "JournalEntry"
  FOR EACH ROW EXECUTE FUNCTION ars_journal_entry_period_guard_v4();
