CREATE TABLE IF NOT EXISTS "SapTaskNotification" (
  "id" TEXT NOT NULL,
  "exercice" INTEGER NOT NULL,
  "affaireId" TEXT NOT NULL,
  "statut" TEXT NOT NULL DEFAULT 'PENDING',
  "notifiedAt" TIMESTAMP(3),
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SapTaskNotification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SapTaskNotification_exercice_affaireId_key"
  ON "SapTaskNotification"("exercice", "affaireId");

CREATE INDEX IF NOT EXISTS "SapTaskNotification_exercice_statut_idx"
  ON "SapTaskNotification"("exercice", "statut");
