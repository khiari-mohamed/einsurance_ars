-- 20261220100000_comptabilite_integrity_v2
-- Comptabilité audit V2: accounting date, DB-level journal integrity, source idempotency, period rules.
-- Applies to a disposable/test database first. Existing rows are never rewritten except the one-time dateEcriture backfill.

-- ---------------------------------------------------------------------------
-- 0. Preflight: refuse to continue when existing data would break a UNIQUE index.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "FiscalPeriod" WHERE "mois" IS NULL GROUP BY "annee" HAVING COUNT(*) > 1) THEN
    RAISE EXCEPTION 'Duplicate whole-year FiscalPeriod rows (mois IS NULL) exist: merge them before applying this migration';
  END IF;
  IF EXISTS (SELECT 1 FROM "JournalEntry" WHERE "encaissementId" IS NOT NULL AND "type" <> 'EXTOURNE' GROUP BY "encaissementId" HAVING COUNT(*) > 1) THEN
    RAISE EXCEPTION 'Several non-reversal JournalEntry rows share one encaissementId: resolve them first';
  END IF;
  IF EXISTS (SELECT 1 FROM "JournalEntry" WHERE "decaissementId" IS NOT NULL AND "type" <> 'EXTOURNE' GROUP BY "decaissementId" HAVING COUNT(*) > 1) THEN
    RAISE EXCEPTION 'Several non-reversal JournalEntry rows share one decaissementId: resolve them first';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 1. Accounting date (DB-02). DATE type: no timezone ambiguity. Backfilled ONCE from createdAt (Africa/Tunis day).
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'JournalEntry' AND column_name = 'dateEcriture') THEN
    ALTER TABLE "JournalEntry" ADD COLUMN "dateEcriture" DATE NOT NULL DEFAULT CURRENT_DATE;
    UPDATE "JournalEntry"
       SET "dateEcriture" = (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Africa/Tunis')::date;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "JournalEntry_dateEcriture_idx" ON "JournalEntry"("dateEcriture");

-- ---------------------------------------------------------------------------
-- 2. Claim-recovery source on journal lines: a recovery row can be booked once (SIN-01 / SIN-02).
-- ---------------------------------------------------------------------------
ALTER TABLE "JournalLine" ADD COLUMN IF NOT EXISTS "sinistreRecoveryId" TEXT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'JournalLine_sinistreRecoveryId_fkey') THEN
    ALTER TABLE "JournalLine"
      ADD CONSTRAINT "JournalLine_sinistreRecoveryId_fkey"
      FOREIGN KEY ("sinistreRecoveryId") REFERENCES "SinistreRecovery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "JournalLine_sinistreRecoveryId_idx" ON "JournalLine"("sinistreRecoveryId");
CREATE UNIQUE INDEX IF NOT EXISTS "JournalLine_sinistreRecoveryId_key"
  ON "JournalLine"("sinistreRecoveryId") WHERE "sinistreRecoveryId" IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. One journal entry per financial source (DB-04). Reversals (EXTOURNE) are excluded.
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS "JournalEntry_encaissement_source_key"
  ON "JournalEntry"("encaissementId") WHERE "encaissementId" IS NOT NULL AND "type" <> 'EXTOURNE';
CREATE UNIQUE INDEX IF NOT EXISTS "JournalEntry_decaissement_source_key"
  ON "JournalEntry"("decaissementId") WHERE "decaissementId" IS NOT NULL AND "type" <> 'EXTOURNE';

-- One whole-year row per year (a Prisma @@unique treats NULL mois as distinct).
CREATE UNIQUE INDEX IF NOT EXISTS "FiscalPeriod_annee_year_row_key" ON "FiscalPeriod"("annee") WHERE "mois" IS NULL;

-- ---------------------------------------------------------------------------
-- 4. Line / account constraints. NOT VALID = enforced on every NEW write, legacy rows checked by VALIDATE below.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_journal_line_sides') THEN
    ALTER TABLE "JournalLine" ADD CONSTRAINT "chk_journal_line_sides" CHECK (
      COALESCE("debit", 0) >= 0 AND COALESCE("credit", 0) >= 0
      AND NOT (COALESCE("debit", 0) > 0 AND COALESCE("credit", 0) > 0)
    ) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_journal_line_fx') THEN
    ALTER TABLE "JournalLine" ADD CONSTRAINT "chk_journal_line_fx" CHECK (
      "currency" = 'TND' OR ("montantDevise" IS NOT NULL AND "tauxChange" IS NOT NULL AND "tauxChange" > 0)
    ) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_auxiliary_single_owner') THEN
    ALTER TABLE "AuxiliaryAccount" ADD CONSTRAINT "chk_auxiliary_single_owner" CHECK (
      num_nonnulls("cedanteId", "reassureurId", "assureId", "coCourtId") = 1
    ) NOT VALID;
  END IF;
END $$;
-- Run these ONLY after checking the diagnostics (they scan the legacy rows):
--   SELECT id FROM "JournalLine" WHERE NOT (COALESCE("debit",0) >= 0 AND COALESCE("credit",0) >= 0 AND NOT (COALESCE("debit",0) > 0 AND COALESCE("credit",0) > 0));
--   SELECT id FROM "AuxiliaryAccount" WHERE num_nonnulls("cedanteId","reassureurId","assureId","coCourtId") <> 1;
--   ALTER TABLE "JournalLine" VALIDATE CONSTRAINT "chk_journal_line_sides";
--   ALTER TABLE "JournalLine" VALIDATE CONSTRAINT "chk_journal_line_fx";
--   ALTER TABLE "AuxiliaryAccount" VALIDATE CONSTRAINT "chk_auxiliary_single_owner";
-- Diagnostic for legacy VALIDE entries that are not exactly balanced (report only, nothing is modified):
--   SELECT e."numero", SUM(COALESCE(l."debit",0)) d, SUM(COALESCE(l."credit",0)) c
--   FROM "JournalEntry" e JOIN "JournalLine" l ON l."journalEntryId" = e."id"
--   WHERE e."statut" = 'VALIDE' GROUP BY e."numero" HAVING SUM(COALESCE(l."debit",0)) <> SUM(COALESCE(l."credit",0));

-- ---------------------------------------------------------------------------
-- 5. JournalEntry guard (JRN-01/02/03 at DB level, independent of the service).
--    * DELETE: never a validated or exported entry.
--    * UPDATE of a validated entry: only the export markers may change.
--    * BROUILLON -> VALIDE: validator set, period set + open + matching dateEcriture,
--      >= 2 non-zero lines, SUM(debit) = SUM(credit) exactly.
--    (Inserting an already-VALIDE entry is NOT blocked: prisma/seed.ts does it for demo data.)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ars_journal_entry_guard_v2() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_lines integer; v_debit numeric; v_credit numeric;
  v_closed boolean; v_annee integer; v_mois integer;
  v_markers text[] := ARRAY['exportedAt', 'exportBatchId', 'integrationExportId', 'updatedAt'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."statut" = 'VALIDE' THEN
      RAISE EXCEPTION 'A validated journal entry cannot be deleted (use an EXTOURNE entry)' USING ERRCODE = '23514';
    END IF;
    IF OLD."exportedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'An exported journal entry cannot be deleted' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD."statut" = 'VALIDE' THEN
      IF (to_jsonb(NEW) - v_markers) IS DISTINCT FROM (to_jsonb(OLD) - v_markers) THEN
        RAISE EXCEPTION 'A validated journal entry is immutable (only export markers may change)' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END IF;

    IF NEW."statut" = 'VALIDE' THEN
      IF NEW."validatedAt" IS NULL OR NEW."validatedBy" IS NULL THEN
        RAISE EXCEPTION 'Validation requires validatedAt and the validating user' USING ERRCODE = '23514';
      END IF;
      IF NEW."fiscalPeriodId" IS NULL THEN
        RAISE EXCEPTION 'Validation requires a fiscal period' USING ERRCODE = '23514';
      END IF;
      SELECT "isClosed", "annee", "mois" INTO v_closed, v_annee, v_mois
        FROM "FiscalPeriod" WHERE "id" = NEW."fiscalPeriodId" FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Unknown fiscal period' USING ERRCODE = '23503';
      END IF;
      IF v_closed THEN
        RAISE EXCEPTION 'Cannot validate an entry in a closed fiscal period' USING ERRCODE = '23514';
      END IF;
      IF EXTRACT(YEAR FROM NEW."dateEcriture")::int <> v_annee
         OR (v_mois IS NOT NULL AND EXTRACT(MONTH FROM NEW."dateEcriture")::int <> v_mois) THEN
        RAISE EXCEPTION 'dateEcriture % is outside the fiscal period %/%', NEW."dateEcriture", v_annee, v_mois USING ERRCODE = '23514';
      END IF;

      SELECT COUNT(*) FILTER (WHERE COALESCE("debit", 0) > 0 OR COALESCE("credit", 0) > 0),
             COALESCE(SUM(COALESCE("debit", 0)), 0), COALESCE(SUM(COALESCE("credit", 0)), 0)
        INTO v_lines, v_debit, v_credit
        FROM "JournalLine" WHERE "journalEntryId" = NEW."id";
      IF v_lines < 2 THEN
        RAISE EXCEPTION 'A validated entry needs at least two lines with an amount' USING ERRCODE = '23514';
      END IF;
      IF v_debit <> v_credit OR v_debit = 0 THEN
        RAISE EXCEPTION 'Unbalanced entry: debit % <> credit %', v_debit, v_credit USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_journal_entry_guard_v2 ON "JournalEntry";
CREATE TRIGGER trg_journal_entry_guard_v2
  BEFORE UPDATE OR DELETE ON "JournalEntry"
  FOR EACH ROW EXECUTE FUNCTION ars_journal_entry_guard_v2();

-- ---------------------------------------------------------------------------
-- 6. JournalLine guard: lines of a validated entry are frozen. FOR SHARE on the parent serialises a line write
--    against a concurrent validation (validation updates the parent row => waits for / is awaited by the share lock).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ars_journal_line_guard_v2() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_statut text;
  v_parent text;
BEGIN
  FOR v_parent IN
    SELECT DISTINCT p FROM unnest(ARRAY[
      CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD."journalEntryId" END,
      CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE NEW."journalEntryId" END
    ]) AS p WHERE p IS NOT NULL
  LOOP
    SELECT "statut"::text INTO v_statut FROM "JournalEntry" WHERE "id" = v_parent FOR SHARE;
    IF v_statut = 'VALIDE' THEN
      RAISE EXCEPTION 'Lines of a validated journal entry are immutable' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_journal_line_guard_v2 ON "JournalLine";
CREATE TRIGGER trg_journal_line_guard_v2
  BEFORE INSERT OR UPDATE OR DELETE ON "JournalLine"
  FOR EACH ROW EXECUTE FUNCTION ars_journal_line_guard_v2();
