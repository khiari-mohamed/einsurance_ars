ALTER TABLE "SinistreReserveSnapshotBatch"
  ADD COLUMN IF NOT EXISTS "taskStatus" TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "taskClaimCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "taskSuccessCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "taskFailureCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "taskOwnerToken" TEXT,
  ADD COLUMN IF NOT EXISTS "taskLeaseUntil" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "taskFailureDetails" JSONB;

CREATE TABLE IF NOT EXISTS "SinistreMigrationAudit" (
  "id" TEXT NOT NULL,
  "canonicalMigration" TEXT NOT NULL,
  "duplicateMigration" TEXT NOT NULL,
  "resolution" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SinistreMigrationAudit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SinistreMigrationAudit_canonical_duplicate_key"
  ON "SinistreMigrationAudit"("canonicalMigration", "duplicateMigration");

INSERT INTO "SinistreMigrationAudit"
  ("id", "canonicalMigration", "duplicateMigration", "resolution")
VALUES
  (
    md5('20261215090000-sinistres-v14'),
    '20261214190000_sinistres_v12_hardening',
    '20261214180000_sinistres_v12_hardening',
    'Duplicate V12 migration remains in migration history; 20261214190000 is canonical for V12 additions.'
  )
ON CONFLICT ("canonicalMigration", "duplicateMigration") DO NOTHING;
