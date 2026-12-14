ALTER TYPE "NotificationOutboxStatut" ADD VALUE IF NOT EXISTS 'PROCESSING';

ALTER TABLE "SinistreNotificationOutbox"
  ADD COLUMN IF NOT EXISTS "claimedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "leaseUntil" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "workerToken" TEXT;

CREATE INDEX IF NOT EXISTS "SinistreNotificationOutbox_statut_leaseUntil_idx"
  ON "SinistreNotificationOutbox"("statut", "leaseUntil");
