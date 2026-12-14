ALTER TABLE "SinistreReserveSnapshotBatch"
  ADD COLUMN IF NOT EXISTS "ownerToken" TEXT,
  ADD COLUMN IF NOT EXISTS "leaseUntil" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "failureDetails" JSONB;

ALTER TABLE "SinistreNotificationOutbox"
  ADD COLUMN IF NOT EXISTS "providerMessageId" TEXT;
