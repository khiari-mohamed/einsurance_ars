CREATE TABLE "SinistreReserveSnapshotBatch" (
  "id" TEXT NOT NULL,
  "exercice" INTEGER NOT NULL,
  "cutoff" TIMESTAMP(3) NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "claimCount" INTEGER NOT NULL DEFAULT 0,
  "successCount" INTEGER NOT NULL DEFAULT 0,
  "failureCount" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'RUNNING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SinistreReserveSnapshotBatch_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SinistreReserveSnapshotBatch_exercice_key"
  ON "SinistreReserveSnapshotBatch"("exercice");
