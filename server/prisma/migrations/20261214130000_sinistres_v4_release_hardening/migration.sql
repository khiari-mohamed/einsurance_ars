CREATE TYPE "NotificationOutboxStatut" AS ENUM ('PENDING', 'SENT', 'FAILED');

CREATE TABLE "SinistreReserveSnapshot" (
  "id" TEXT NOT NULL,
  "sinistreId" TEXT NOT NULL,
  "exercice" INTEGER NOT NULL,
  "dateArrete" TIMESTAMP(3) NOT NULL,
  "reserves" DECIMAL(20,3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SinistreReserveSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SinistreReserveSnapshot_sinistreId_exercice_key"
  ON "SinistreReserveSnapshot"("sinistreId", "exercice");
CREATE INDEX "SinistreReserveSnapshot_sinistreId_exercice_idx"
  ON "SinistreReserveSnapshot"("sinistreId", "exercice");

ALTER TABLE "SinistreReserveSnapshot"
  ADD CONSTRAINT "SinistreReserveSnapshot_sinistreId_fkey"
  FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "SinistreNotificationOutbox" (
  "id" TEXT NOT NULL,
  "sinistreId" TEXT NOT NULL,
  "reassureurId" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "recipients" JSONB NOT NULL,
  "statut" "NotificationOutboxStatut" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SinistreNotificationOutbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SinistreNotificationOutbox_sinistreId_reassureurId_key"
  ON "SinistreNotificationOutbox"("sinistreId", "reassureurId");
CREATE INDEX "SinistreNotificationOutbox_statut_createdAt_idx"
  ON "SinistreNotificationOutbox"("statut", "createdAt");
CREATE INDEX "SinistreNotificationOutbox_reassureurId_idx"
  ON "SinistreNotificationOutbox"("reassureurId");

ALTER TABLE "SinistreNotificationOutbox"
  ADD CONSTRAINT "SinistreNotificationOutbox_sinistreId_fkey"
  FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SinistreNotificationOutbox"
  ADD CONSTRAINT "SinistreNotificationOutbox_reassureurId_fkey"
  FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- One CashCall may settle only one recovery. Reconcile existing duplicates
-- before this migration is promoted to an environment with real history.
DO $$
BEGIN
  IF EXISTS (
    SELECT "cashCallId"
    FROM "SinistreRecovery"
    WHERE "cashCallId" IS NOT NULL
    GROUP BY "cashCallId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Duplicate recoveries are linked to the same CashCall; reconcile before applying V4';
  END IF;
END $$;

CREATE UNIQUE INDEX "SinistreRecovery_cashCallId_key"
  ON "SinistreRecovery"("cashCallId")
  WHERE "cashCallId" IS NOT NULL;

-- One annual SAP workflow task per affair. Never delete task history here.
-- Existing duplicates must be reconciled by an explicit operational procedure.

CREATE UNIQUE INDEX "WorkflowTask_sap_affaire_exercice_key"
  ON "WorkflowTask"("type", "affaireId", "exercice")
  WHERE "type" = 'SAP_ANNUEL_31_DEC'
    AND "affaireId" IS NOT NULL
    AND "exercice" IS NOT NULL;
