-- Manual migration: add `taux`, backfill from `tauxRealisation`, then drop old columns
BEGIN;

-- Add new column (nullable for backfill)
ALTER TABLE "ExchangeRate" ADD COLUMN "taux" DECIMAL(15,6);

-- Backfill from existing `tauxRealisation` if present
UPDATE "ExchangeRate" SET "taux" = "tauxRealisation" WHERE "taux" IS NULL AND "tauxRealisation" IS NOT NULL;

-- For any remaining NULLs (defensive), set a sensible default of 1
UPDATE "ExchangeRate" SET "taux" = 1 WHERE "taux" IS NULL;

-- Make the column required
ALTER TABLE "ExchangeRate" ALTER COLUMN "taux" SET NOT NULL;

-- Drop the old columns
ALTER TABLE "ExchangeRate" DROP COLUMN IF EXISTS "tauxRealisation";
ALTER TABLE "ExchangeRate" DROP COLUMN IF EXISTS "tauxReglement";

COMMIT;
