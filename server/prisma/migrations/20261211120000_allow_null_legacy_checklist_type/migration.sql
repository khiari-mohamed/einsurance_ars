-- Preserve legacy checklist type values while allowing new rows to use the
-- current documentType column without also requiring the legacy representation.
BEGIN;

ALTER TABLE "DocumentChecklistItem"
  ALTER COLUMN "documentTypeLegacy" DROP NOT NULL;

COMMIT;
