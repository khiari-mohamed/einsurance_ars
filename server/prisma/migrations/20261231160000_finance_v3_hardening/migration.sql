-- Finance V3 forward-only hardening.
-- Add payment-order executor traceability and scoped bank movement import uniqueness.
-- Existing rows are preserved; no historical values are rewritten.

CREATE TYPE "FinancialMovementNature" AS ENUM (
  'PREMIUM_PAYMENT',
  'CLAIM_RECOVERY',
  'COMMISSION',
  'FX_SETTLEMENT'
);

ALTER TABLE "Encaissement"
  ADD COLUMN IF NOT EXISTS "nature" "FinancialMovementNature";

ALTER TABLE "Decaissement"
  ADD COLUMN IF NOT EXISTS "nature" "FinancialMovementNature";

ALTER TABLE "OrdrePaiement"
  ADD COLUMN IF NOT EXISTS "executedByUserId" TEXT;

CREATE INDEX IF NOT EXISTS "OrdrePaiement_executedByUserId_idx"
  ON "OrdrePaiement"("executedByUserId");

ALTER TABLE "OrdrePaiement"
  ADD CONSTRAINT "OrdrePaiement_executedByUserId_fkey"
  FOREIGN KEY ("executedByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Preflight duplicate checks. The migration remains forward-only and will not rewrite existing rows.
DO $$
BEGIN
  IF EXISTS (
    SELECT "reference"
    FROM "BankMovement"
    WHERE "reference" IS NOT NULL
      AND "companyBankAccountId" IS NULL
    GROUP BY "reference"
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Finance V3 migration blocked: duplicate unscoped BankMovement references exist';
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT "companyBankAccountId", "reference"
    FROM "BankMovement"
    WHERE "reference" IS NOT NULL
      AND "companyBankAccountId" IS NOT NULL
    GROUP BY "companyBankAccountId", "reference"
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Finance V3 migration blocked: duplicate scoped BankMovement reference/account pairs exist';
  END IF;
END $$;

-- Same reference is allowed on different company bank accounts.
CREATE UNIQUE INDEX IF NOT EXISTS "BankMovement_account_reference_key"
  ON "BankMovement"("companyBankAccountId", "reference")
  WHERE "reference" IS NOT NULL AND "companyBankAccountId" IS NOT NULL;

-- When no company account is supplied, a non-null reference is unique too.
CREATE UNIQUE INDEX IF NOT EXISTS "BankMovement_unscoped_reference_key"
  ON "BankMovement"("reference")
  WHERE "reference" IS NOT NULL AND "companyBankAccountId" IS NULL;
