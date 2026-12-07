-- Extend existing enum types for schema v4.
-- AlterEnum
ALTER TYPE "AffaireType" ADD VALUE 'FAC_OB';

-- AlterEnum

-- This migration adds more than one value to an enum.

-- With PostgreSQL versions 11 and earlier, this is not possible

-- in a single migration. This can be worked around by creating

-- multiple migrations, each migration adding only one value to

-- the enum.


ALTER TYPE "BordereauType" ADD VALUE 'NOTE_DE_DEBIT';
ALTER TYPE "BordereauType" ADD VALUE 'DECOMPTE';
ALTER TYPE "BordereauType" ADD VALUE 'ETAT_CA_TRIMESTRIEL';
ALTER TYPE "BordereauType" ADD VALUE 'ETAT_SINISTRES_PERIODIQUE_TRAITE';
ALTER TYPE "BordereauType" ADD VALUE 'ETAT_SAP_ANNUEL_TRAITE';

-- AlterEnum
BEGIN;
CREATE TYPE "CashCallStatut_new" AS ENUM ('DECLENCHE', 'REASSUREUR_CONTACTE', 'EN_ATTENTE_PAIEMENT', 'PAIEMENT_RECU', 'LETTRE');
ALTER TABLE "public"."CashCall" ALTER COLUMN "statut" DROP DEFAULT;
ALTER TABLE "CashCall" ALTER COLUMN "statut" TYPE "CashCallStatut_new" USING (CASE "statut"::text WHEN 'REINSUREUR_CONTACTE' THEN 'REASSUREUR_CONTACTE' ELSE "statut"::text END)::"CashCallStatut_new";
ALTER TYPE "CashCallStatut" RENAME TO "CashCallStatut_old";
ALTER TYPE "CashCallStatut_new" RENAME TO "CashCallStatut";
DROP TYPE "public"."CashCallStatut_old";
ALTER TABLE "CashCall" ALTER COLUMN "statut" SET DEFAULT 'DECLENCHE';
COMMIT;

-- AlterEnum

-- This migration adds more than one value to an enum.

-- With PostgreSQL versions 11 and earlier, this is not possible

-- in a single migration. This can be worked around by creating

-- multiple migrations, each migration adding only one value to

-- the enum.


ALTER TYPE "DocumentEntityType" ADD VALUE 'SITUATION';
ALTER TYPE "DocumentEntityType" ADD VALUE 'SETTLEMENT';
ALTER TYPE "DocumentEntityType" ADD VALUE 'BANK_MOVEMENT';
ALTER TYPE "DocumentEntityType" ADD VALUE 'JOURNAL_ENTRY';
ALTER TYPE "DocumentEntityType" ADD VALUE 'COMPANY';

-- AlterEnum
BEGIN;
CREATE TYPE "FinancialPartyType_new" AS ENUM ('ASSURE', 'CEDANTE', 'REASSUREUR', 'CO_COURTIER');
ALTER TABLE "Encaissement" ALTER COLUMN "partyType" TYPE "FinancialPartyType_new" USING ("partyType"::text::"FinancialPartyType_new");
ALTER TABLE "Decaissement" ALTER COLUMN "partyType" TYPE "FinancialPartyType_new" USING ("partyType"::text::"FinancialPartyType_new");
ALTER TYPE "FinancialPartyType" RENAME TO "FinancialPartyType_old";
ALTER TYPE "FinancialPartyType_new" RENAME TO "FinancialPartyType";
DROP TYPE "public"."FinancialPartyType_old";
COMMIT;

-- AlterEnum

-- This migration adds more than one value to an enum.

-- With PostgreSQL versions 11 and earlier, this is not possible

-- in a single migration. This can be worked around by creating

-- multiple migrations, each migration adding only one value to

-- the enum.


ALTER TYPE "JournalEntryType" ADD VALUE 'ENCAISSEMENT_ASSURE';
ALTER TYPE "JournalEntryType" ADD VALUE 'REGLEMENT_CEDANTE_100';
ALTER TYPE "JournalEntryType" ADD VALUE 'COMPTABILISATION_SINISTRE';
ALTER TYPE "JournalEntryType" ADD VALUE 'REGLEMENT_SINISTRE_CEDANTE';
ALTER TYPE "JournalEntryType" ADD VALUE 'EXTOURNE';

-- AlterEnum

-- This migration adds more than one value to an enum.

-- With PostgreSQL versions 11 and earlier, this is not possible

-- in a single migration. This can be worked around by creating

-- multiple migrations, each migration adding only one value to

-- the enum.


ALTER TYPE "SinistreStatut" ADD VALUE 'REGLEMENT_VERIFIE';
ALTER TYPE "SinistreStatut" ADD VALUE 'COMPTABILISE';
ALTER TYPE "SinistreStatut" ADD VALUE 'FLUX_COMPTABILISES';

-- AlterEnum

-- This migration adds more than one value to an enum.

-- With PostgreSQL versions 11 and earlier, this is not possible

-- in a single migration. This can be worked around by creating

-- multiple migrations, each migration adding only one value to

-- the enum.


ALTER TYPE "SituationSoldeDirection" ADD VALUE 'ARS_DOIT_REASSUREUR';
ALTER TYPE "SituationSoldeDirection" ADD VALUE 'REASSUREUR_DOIT';

-- AlterEnum

-- This migration adds more than one value to an enum.

-- With PostgreSQL versions 11 and earlier, this is not possible

-- in a single migration. This can be worked around by creating

-- multiple migrations, each migration adding only one value to

-- the enum.


ALTER TYPE "WorkflowTaskType" ADD VALUE 'VALIDATION_COTATION';
ALTER TYPE "WorkflowTaskType" ADD VALUE 'VALIDATION_BORDEREAUX';
ALTER TYPE "WorkflowTaskType" ADD VALUE 'VERIFIER_REGLEMENT_CEDANTE';
ALTER TYPE "WorkflowTaskType" ADD VALUE 'PRIME_ENCAISSEE_NOTIFIER';
ALTER TYPE "WorkflowTaskType" ADD VALUE 'ORDRE_REGLEMENT_REASSUREUR';
ALTER TYPE "WorkflowTaskType" ADD VALUE 'SWIFT_A_JOINDRE';
ALTER TYPE "WorkflowTaskType" ADD VALUE 'ETAT_CA_TRIMESTRIEL_A_PRODUIRE';
