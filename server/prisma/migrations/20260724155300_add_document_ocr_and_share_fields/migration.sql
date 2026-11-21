-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "ocrText" TEXT;

-- AlterTable
ALTER TABLE "DocumentShare" ADD COLUMN     "downloadCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "maxDownloads" INTEGER,
ADD COLUMN     "passwordHash" TEXT;
