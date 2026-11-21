/*
  Warnings:

  - You are about to drop the column `telephone` on the `Contact` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[identifiantUnique]` on the table `CoCourtier` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "BankAccount" ADD COLUMN     "iban" TEXT;

-- AlterTable
ALTER TABLE "Cedante" ADD COLUMN     "groupKey" TEXT;

-- AlterTable
ALTER TABLE "CoCourtier" ADD COLUMN     "identifiantUnique" TEXT,
ADD COLUMN     "resident" BOOLEAN;

-- AlterTable
ALTER TABLE "Contact" DROP COLUMN "telephone",
ADD COLUMN     "telephoneFixe" TEXT,
ADD COLUMN     "telephoneMobile" TEXT;

-- AlterTable
ALTER TABLE "JournalEntry" ADD COLUMN     "codeJournal" TEXT,
ADD COLUMN     "pieceComptable" TEXT;

-- AlterTable
ALTER TABLE "Reassureur" ADD COLUMN     "groupKey" TEXT;

-- CreateTable
CREATE TABLE "Convention" (
    "id" TEXT NOT NULL,
    "cedanteId" TEXT,
    "reassureurId" TEXT,
    "coCourtId" TEXT,
    "documentId" TEXT NOT NULL,
    "dateSignature" TIMESTAMP(3),
    "dateEffet" TIMESTAMP(3),
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Convention_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Cedante_groupKey_idx" ON "Cedante"("groupKey");

-- CreateIndex
CREATE UNIQUE INDEX "CoCourtier_identifiantUnique_key" ON "CoCourtier"("identifiantUnique");

-- CreateIndex
CREATE INDEX "Reassureur_groupKey_idx" ON "Reassureur"("groupKey");

-- AddForeignKey
ALTER TABLE "Convention" ADD CONSTRAINT "Convention_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Convention" ADD CONSTRAINT "Convention_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Convention" ADD CONSTRAINT "Convention_coCourtId_fkey" FOREIGN KEY ("coCourtId") REFERENCES "CoCourtier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Convention" ADD CONSTRAINT "Convention_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
