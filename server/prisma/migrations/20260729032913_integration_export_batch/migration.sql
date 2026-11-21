-- AlterTable
ALTER TABLE "JournalEntry" ADD COLUMN     "exportBatchId" TEXT,
ADD COLUMN     "exportedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ExportBatch" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "dateFrom" TIMESTAMP(3),
    "dateTo" TIMESTAMP(3),
    "codeJournal" TEXT,
    "entryCount" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "exportedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExportBatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExportBatch_reference_key" ON "ExportBatch"("reference");

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_exportBatchId_fkey" FOREIGN KEY ("exportBatchId") REFERENCES "ExportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
