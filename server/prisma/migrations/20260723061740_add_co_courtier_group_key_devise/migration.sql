-- AlterTable
ALTER TABLE "CoCourtier" ADD COLUMN     "groupKey" TEXT;

-- CreateIndex
CREATE INDEX "CoCourtier_groupKey_idx" ON "CoCourtier"("groupKey");
