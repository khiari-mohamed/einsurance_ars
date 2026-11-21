ALTER TYPE "BordereauStatut" ADD VALUE IF NOT EXISTS 'ANNULE';

ALTER TABLE "Bordereau"
  ADD COLUMN IF NOT EXISTS "versionNumber" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "supersedesId" TEXT,
  ADD COLUMN IF NOT EXISTS "annulledAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "annulledByUserId" TEXT;

CREATE INDEX IF NOT EXISTS "Bordereau_supersedesId_idx" ON "Bordereau"("supersedesId");
ALTER TABLE "Bordereau"
  ADD CONSTRAINT "Bordereau_supersedesId_fkey"
  FOREIGN KEY ("supersedesId") REFERENCES "Bordereau"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
