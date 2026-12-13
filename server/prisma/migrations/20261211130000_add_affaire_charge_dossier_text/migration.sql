-- Keep the optional user relation while allowing a manually entered display name.
BEGIN;

ALTER TABLE "Affaire" ADD COLUMN "chargeDossier" TEXT;

COMMIT;
