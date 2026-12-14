ALTER TABLE "SinistreNotificationOutbox"
  ADD COLUMN IF NOT EXISTS "workerToken" TEXT;

CREATE INDEX IF NOT EXISTS "SinistreNotificationOutbox_statut_leaseUntil_idx"
  ON "SinistreNotificationOutbox"("statut", "leaseUntil");

-- Preserve SAP task history: do not delete existing tasks. The existing
-- partial unique index prevents future duplicates, while a reconciliation
-- report must decide how to handle duplicates already present.
CREATE TABLE IF NOT EXISTS "SapTaskDuplicateAudit" (
  "id" TEXT NOT NULL,
  "affaireId" TEXT NOT NULL,
  "exercice" INTEGER NOT NULL,
  "taskCount" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SapTaskDuplicateAudit_pkey" PRIMARY KEY ("id")
);

INSERT INTO "SapTaskDuplicateAudit" ("id", "affaireId", "exercice", "taskCount")
SELECT md5(random()::text || clock_timestamp()::text),
       wt."affaireId",
       wt."exercice",
       COUNT(*)
FROM "WorkflowTask" wt
WHERE wt."type" = 'SAP_ANNUEL_31_DEC'
  AND wt."affaireId" IS NOT NULL
  AND wt."exercice" IS NOT NULL
GROUP BY wt."affaireId", wt."exercice"
HAVING COUNT(*) > 1;
