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
    md5('20261214190000-sinistres-v12'),
    '20261214190000_sinistres_v12_hardening',
    '20261214180000_sinistres_v12_hardening',
    'Duplicate migration SQL is historical; 20261214190000 is canonical for V12 additions.'
  )
ON CONFLICT ("canonicalMigration", "duplicateMigration") DO NOTHING;
