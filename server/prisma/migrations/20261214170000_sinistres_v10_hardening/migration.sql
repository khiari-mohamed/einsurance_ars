ALTER TYPE "NotificationOutboxStatut" ADD VALUE IF NOT EXISTS 'DEAD_LETTER';

-- Failed or expired processing jobs cannot retry indefinitely. The worker
-- promotes exhausted jobs to DEAD_LETTER and does not reclaim them.
UPDATE "SinistreNotificationOutbox"
SET "statut" = 'FAILED',
    "lastError" = COALESCE("lastError", 'Retry limit reached')
WHERE "attempts" >= 5
  AND "statut" IN ('PENDING', 'PROCESSING');
