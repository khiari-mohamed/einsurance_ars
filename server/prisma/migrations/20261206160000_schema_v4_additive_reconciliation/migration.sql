-- Additive schema-v4 reconciliation. Legacy columns are retained with a Legacy suffix.
-- Unmapped or ambiguous production records raise before new constraints are installed.
BEGIN;

-- Preserve legacy values before adding their schema-v4 replacements.
ALTER TABLE "Affaire" RENAME COLUMN "chargeDossier" TO "chargeDossierLegacy";
ALTER TABLE "Bordereau" RENAME COLUMN "reassureurCode" TO "reassureurCodeLegacy";
ALTER TABLE "BudgetTarget" RENAME COLUMN "reassureurCode" TO "reassureurCodeLegacy";
ALTER TABLE "Decaissement" RENAME COLUMN "reassureurCode" TO "reassureurCodeLegacy";
ALTER TABLE "Decaissement" RENAME COLUMN "stepNumber" TO "stepNumberLegacy";
ALTER TABLE "Document" RENAME COLUMN "documentType" TO "documentTypeLegacy";
ALTER TABLE "DocumentChecklistItem" RENAME COLUMN "documentType" TO "documentTypeLegacy";
ALTER TABLE "Encaissement" RENAME COLUMN "stepNumber" TO "stepNumberLegacy";
ALTER TABLE "ExchangeRate" RENAME COLUMN "currencyId" TO "currencyIdLegacy";
ALTER TABLE "Lettrage" RENAME COLUMN "reassureurCode" TO "reassureurCodeLegacy";
ALTER TABLE "Sinistre" RENAME COLUMN "periodeCouverture" TO "periodeCouvertureLegacy";
ALTER TABLE "Sinistre" RENAME COLUMN "sap" TO "sapLegacy";
ALTER TABLE "SinistreParticipation" RENAME COLUMN "reassureurCode" TO "reassureurCodeLegacy";
ALTER TABLE "SinistrePaymentParticipation" RENAME COLUMN "reassureurCode" TO "reassureurCodeLegacy";
ALTER TABLE "TraiteAffaire" RENAME COLUMN "renewalReminderSent" TO "renewalReminderSentLegacy";
-- DropForeignKey
ALTER TABLE "ExchangeRate" DROP CONSTRAINT "ExchangeRate_currencyId_fkey";

-- DropForeignKey
ALTER TABLE "FacultativeAffaire" DROP CONSTRAINT "FacultativeAffaire_affaireId_fkey";

-- DropForeignKey
ALTER TABLE "LettrageItem" DROP CONSTRAINT "LettrageItem_bordereauId_fkey";

-- DropForeignKey
ALTER TABLE "Situation" DROP CONSTRAINT "Situation_cedanteId_fkey";

-- DropForeignKey
ALTER TABLE "TraiteAffaire" DROP CONSTRAINT "TraiteAffaire_affaireId_fkey";

-- DropIndex
DROP INDEX "Bordereau_reassureurCode_idx";

-- DropIndex
DROP INDEX "BudgetTarget_annee_mois_cedanteId_reassureurCode_key";

-- DropIndex
DROP INDEX "SinistreParticipation_sinistreId_reassureurCode_key";

-- DropIndex
DROP INDEX "SinistrePaymentParticipation_paymentId_reassureurCode_key";

-- AlterTable
ALTER TABLE "Affaire" ADD COLUMN     "chargeDossierId" TEXT,
ADD COLUMN     "dateComptabilisation" TIMESTAMP(3),
ADD COLUMN     "origine" "AffaireOrigine" NOT NULL DEFAULT 'NOUVELLE',
ADD COLUMN     "renouvelleDeId" TEXT;

-- AlterTable
ALTER TABLE "AffaireNegotiation" ADD COLUMN     "reassureurId" TEXT;

-- AlterTable
ALTER TABLE "Assure" ADD COLUMN     "compteComptable" TEXT,
ADD COLUMN     "isAccountLocked" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "AuxiliaryAccount" ADD COLUMN     "assureId" TEXT,
ADD COLUMN     "coCourtId" TEXT;

-- AlterTable
ALTER TABLE "BankMovement" ADD COLUMN     "companyBankAccountId" TEXT;

-- AlterTable
ALTER TABLE "Bordereau" ADD COLUMN     "anneeSouscription" INTEGER,
ADD COLUMN     "businessLibelle" TEXT,
ADD COLUMN     "classeLibelle" TEXT,
ADD COLUMN     "dateInception" TIMESTAMP(3),
ADD COLUMN     "dateRetourSigne" TIMESTAMP(3),
ADD COLUMN     "emetteur" "BordereauEmetteur" NOT NULL DEFAULT 'ARS',
ADD COLUMN     "exercice" INTEGER,
ADD COLUMN     "montantCommissionArs" DECIMAL(20,3),
ADD COLUMN     "montantCommissionCedante" DECIMAL(20,3),
ADD COLUMN     "montantNet" DECIMAL(20,3),
ADD COLUMN     "montantTaxes" DECIMAL(20,3),
ADD COLUMN     "numeroCompteExterne" TEXT,
ADD COLUMN     "ordrePct" DECIMAL(7,4),
ADD COLUMN     "partTotalePlacee" DECIMAL(7,4),
ADD COLUMN     "periodeLibelle" TEXT,
ADD COLUMN     "reassureurId" TEXT,
ADD COLUMN     "referenceDossier" TEXT,
ADD COLUMN     "sinistreId" TEXT;

-- AlterTable
ALTER TABLE "BordereauLine" ADD COLUMN     "anneeSouscription" INTEGER,
ADD COLUMN     "capitauxLibelle" TEXT,
ADD COLUMN     "primePourOrdre" DECIMAL(20,3),
ADD COLUMN     "reassureurId" TEXT,
ADD COLUMN     "recours" DECIMAL(20,3),
ADD COLUMN     "sectionId" TEXT,
ADD COLUMN     "sinistreId" TEXT;

-- AlterTable
ALTER TABLE "BordereauPayment" ADD COLUMN     "decaissementId" TEXT,
ADD COLUMN     "encaissementId" TEXT,
ADD COLUMN     "lettrageId" TEXT;

-- AlterTable
ALTER TABLE "BudgetTarget" ADD COLUMN     "branche" TEXT,
ADD COLUMN     "reassureurId" TEXT;

-- AlterTable
ALTER TABLE "CashCall" ADD COLUMN     "initiateur" "CashCallInitiateur" NOT NULL DEFAULT 'CEDANTE';

-- AlterTable
ALTER TABLE "Cedante" ADD COLUMN     "categorie" "TiersCategorie";

-- AlterTable
ALTER TABLE "CoCourtier" ADD COLUMN     "categorie" "TiersCategorie";

-- AlterTable
ALTER TABLE "CompanyBankAccount" ADD COLUMN     "codeJournal" TEXT,
ADD COLUMN     "compteComptable" TEXT;

-- AlterTable
ALTER TABLE "Decaissement" ADD COLUMN     "assureId" TEXT,
ADD COLUMN     "cedanteId" TEXT,
ADD COLUMN     "flowStep" "FluxFacStep",
ADD COLUMN     "reassureurId" TEXT,
ADD COLUMN     "sinistreId" TEXT,
ADD COLUMN     "tauxRealisation" DECIMAL(15,6);

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "documentType" "DocumentTypeCode";

-- AlterTable
ALTER TABLE "DocumentChecklistItem" ADD COLUMN     "reassureurId" TEXT,
ADD COLUMN     "requiredFrom" "AffaireStatut",
ADD COLUMN     "documentType" "DocumentTypeCode";

-- AlterTable
ALTER TABLE "DocumentLink" ADD COLUMN     "bankMovementId" TEXT,
ADD COLUMN     "companyId" TEXT,
ADD COLUMN     "journalEntryId" TEXT,
ADD COLUMN     "settlementId" TEXT,
ADD COLUMN     "situationId" TEXT;

-- AlterTable
ALTER TABLE "Encaissement" ADD COLUMN     "assureId" TEXT,
ADD COLUMN     "coCourtId" TEXT,
ADD COLUMN     "flowStep" "FluxFacStep",
ADD COLUMN     "reassureurId" TEXT,
ADD COLUMN     "sinistreId" TEXT,
ADD COLUMN     "tauxReglement" DECIMAL(15,6);

-- AlterTable

-- AlterTable
ALTER TABLE "FacultativeAffaire" ADD COLUMN     "affaireType" "AffaireType" NOT NULL DEFAULT 'FACULTATIVE',
ADD COLUMN     "payeurPrime" "PayeurPrime" NOT NULL DEFAULT 'CEDANTE';

-- AlterTable
ALTER TABLE "FxGainLoss" ADD COLUMN     "sens" "FxSens";

-- AlterTable
ALTER TABLE "JournalEntry" ADD COLUMN     "decaissementId" TEXT,
ADD COLUMN     "encaissementId" TEXT,
ADD COLUMN     "reversalOfId" TEXT,
ADD COLUMN     "situationId" TEXT,
ADD COLUMN     "traiteId" TEXT;

-- AlterTable
ALTER TABLE "Lettrage" ADD COLUMN     "assureId" TEXT,
ADD COLUMN     "reassureurId" TEXT;

-- AlterTable
ALTER TABLE "LettrageItem" ADD COLUMN     "decaissementId" TEXT;

-- AlterTable
ALTER TABLE "NonProportionalLine" ALTER COLUMN "epi" DROP NOT NULL,
ALTER COLUMN "tauxPrime" DROP NOT NULL;

-- AlterTable
ALTER TABLE "NonProportionalPlacement" ADD COLUMN     "isLeader" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "OrdrePaiement" ADD COLUMN     "assureId" TEXT,
ADD COLUMN     "cedanteId" TEXT,
ADD COLUMN     "coCourtId" TEXT,
ADD COLUMN     "reassureurId" TEXT;

-- AlterTable
ALTER TABLE "Reassureur" ADD COLUMN     "categorie" "TiersCategorie";

-- AlterTable
ALTER TABLE "Sinistre" ADD COLUMN     "anneeSouscription" INTEGER,
ADD COLUMN     "avisObligatoire" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "avisTransmisAt" TIMESTAMP(3),
ADD COLUMN     "comptabiliseAt" TIMESTAMP(3),
ADD COLUMN     "periodeCouvertureDebut" TIMESTAMP(3),
ADD COLUMN     "periodeCouvertureFin" TIMESTAMP(3),
ADD COLUMN     "reglementCedanteVerifieAt" TIMESTAMP(3),
ADD COLUMN     "reglementCedanteVerifiePar" TEXT,
ADD COLUMN     "rejectionReason" TEXT,
ADD COLUMN     "sectionId" TEXT,
ADD COLUMN     "validatedAt" TIMESTAMP(3),
ADD COLUMN     "validatedByUserId" TEXT;

-- AlterTable
ALTER TABLE "SinistreEvent" ADD COLUMN     "reassureurId" TEXT,
ADD COLUMN     "relay" "NotificationRelay",
ADD COLUMN     "type" "SinistreEventType",
ALTER COLUMN "action" DROP NOT NULL;

-- AlterTable
ALTER TABLE "SinistreParticipation" ADD COLUMN     "bordereauSigneRecuAt" TIMESTAMP(3),
ADD COLUMN     "reassureurId" TEXT,
ADD COLUMN     "reglementApprouveAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "SinistrePaymentParticipation" ADD COLUMN     "reassureurId" TEXT;

-- AlterTable
ALTER TABLE "Situation" ADD COLUMN     "cote" "SituationCote" NOT NULL DEFAULT 'CEDANTE',
ADD COLUMN     "reassureurId" TEXT,
ALTER COLUMN "cedanteId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "SituationLine" ADD COLUMN     "anneeSouscription" INTEGER,
ADD COLUMN     "brokerage" DECIMAL(20,3),
ADD COLUMN     "commission" DECIMAL(20,3),
ADD COLUMN     "interets" DECIMAL(20,3),
ADD COLUMN     "libelleTraite" TEXT,
ADD COLUMN     "partPct" DECIMAL(7,4),
ADD COLUMN     "participationsBenef" DECIMAL(20,3),
ADD COLUMN     "primesCedees" DECIMAL(20,3),
ADD COLUMN     "reassureurId" TEXT,
ADD COLUMN     "recConstitues" DECIMAL(20,3),
ADD COLUMN     "recLiberes" DECIMAL(20,3),
ADD COLUMN     "recours" DECIMAL(20,3),
ADD COLUMN     "sapConstitues" DECIMAL(20,3),
ADD COLUMN     "sapLiberes" DECIMAL(20,3),
ADD COLUMN     "sectionId" TEXT,
ADD COLUMN     "sinistresPayes" DECIMAL(20,3),
ADD COLUMN     "taxes" DECIMAL(20,3);

-- AlterTable
ALTER TABLE "TraiteAffaire" ADD COLUMN     "affaireType" "AffaireType" NOT NULL DEFAULT 'TRAITE',
ADD COLUMN     "anneeSouscription" INTEGER,
ADD COLUMN     "dernierRappelRenouvellementAnnee" INTEGER;

-- AlterTable
ALTER TABLE "TreatyAccountRubrique" ADD COLUMN     "planComptableId" TEXT;

-- AlterTable
ALTER TABLE "TreatyParameterVersion" ADD COLUMN     "seuilNotification" DECIMAL(20,3),
ADD COLUMN     "tauxParticipationBeneficiaires" DECIMAL(7,4);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "fonctions" "UserFonction"[];

-- AlterTable
ALTER TABLE "WorkflowTask" ADD COLUMN     "exercice" INTEGER,
ADD COLUMN     "ordrePaiementId" TEXT,
ADD COLUMN     "sinistreId" TEXT,
ADD COLUMN     "traiteId" TEXT;

-- Conservative backfills. Legacy columns remain available for audit and rollback.
-- Existing records use the ISO currency code XOF; keep those references valid.
INSERT INTO "Currency" ("id", "code", "label")
VALUES (gen_random_uuid()::text, 'XOF', 'XOF')
ON CONFLICT ("code") DO NOTHING;

UPDATE "Affaire" a
   SET "chargeDossierId" = u."id"
  FROM "User" u
 WHERE a."chargeDossierId" IS NULL
   AND NULLIF(btrim(a."chargeDossierLegacy"), '') = u."id";

UPDATE "Bordereau" b SET "reassureurId" = r."id" FROM "Reassureur" r
 WHERE b."reassureurId" IS NULL
   AND (
     b."reassureurCodeLegacy" = r."code"
     OR (
       NOT EXISTS (
         SELECT 1 FROM "Reassureur" exact
          WHERE exact."code" = b."reassureurCodeLegacy"
       )
       AND b."reassureurCodeLegacy" = r."compteComptable"
       AND (SELECT count(*) FROM "Reassureur" account
             WHERE account."compteComptable" = b."reassureurCodeLegacy") = 1
     )
   );
UPDATE "BudgetTarget" b SET "reassureurId" = r."id" FROM "Reassureur" r
 WHERE b."reassureurId" IS NULL AND b."reassureurCodeLegacy" = r."code";
UPDATE "Decaissement" d SET "reassureurId" = r."id" FROM "Reassureur" r
 WHERE d."reassureurId" IS NULL AND d."reassureurCodeLegacy" = r."code";
UPDATE "Lettrage" l SET "reassureurId" = r."id" FROM "Reassureur" r
 WHERE l."reassureurId" IS NULL AND l."reassureurCodeLegacy" = r."code";
UPDATE "SinistreParticipation" p SET "reassureurId" = r."id" FROM "Reassureur" r
 WHERE p."reassureurId" IS NULL AND p."reassureurCodeLegacy" = r."code";
UPDATE "SinistrePaymentParticipation" p SET "reassureurId" = r."id" FROM "Reassureur" r
 WHERE p."reassureurId" IS NULL AND p."reassureurCodeLegacy" = r."code";

UPDATE "ExchangeRate" e SET "currencyCode" = c."code" FROM "Currency" c
 WHERE e."currencyIdLegacy" = c."id"
   AND (e."currencyCode" IS NULL OR e."currencyCode" = c."code");

UPDATE "Encaissement" SET "flowStep" = CASE "stepNumberLegacy"
  WHEN 1 THEN 'ENC_ASSURE'::"FluxFacStep"
  WHEN 2 THEN 'DEC_CEDANTE_100'::"FluxFacStep"
  WHEN 3 THEN 'ENC_CEDANTE_NET'::"FluxFacStep"
  WHEN 4 THEN 'DEC_REASSUREURS'::"FluxFacStep"
END WHERE "flowStep" IS NULL AND "stepNumberLegacy" BETWEEN 1 AND 4;
UPDATE "Decaissement" SET "flowStep" = CASE "stepNumberLegacy"
  WHEN 1 THEN 'ENC_ASSURE'::"FluxFacStep"
  WHEN 2 THEN 'DEC_CEDANTE_100'::"FluxFacStep"
  WHEN 3 THEN 'ENC_CEDANTE_NET'::"FluxFacStep"
  WHEN 4 THEN 'DEC_REASSUREURS'::"FluxFacStep"
END WHERE "flowStep" IS NULL AND "stepNumberLegacy" BETWEEN 1 AND 4;

-- anneeSouscription is explicitly defined as the underwriting year of dateEffet.
UPDATE "TraiteAffaire" SET "anneeSouscription" = EXTRACT(YEAR FROM "dateEffet")::integer
 WHERE "anneeSouscription" IS NULL AND "dateEffet" IS NOT NULL;
UPDATE "TraiteAffaire" t SET "affaireType" = a."type"
  FROM "Affaire" a
 WHERE t."affaireId" = a."id"
   AND a."type"::text IN ('TRAITE', 'FAC_OB')
   AND t."affaireType" IS DISTINCT FROM a."type";

UPDATE "SinistreEvent" SET "type" = CASE upper(btrim(coalesce("action", '')))
  WHEN 'DECLARATION_RECUE' THEN 'DECLARATION_RECUE'::"SinistreEventType"
  WHEN 'REGLEMENT_CEDANTE_VERIFIE' THEN 'REGLEMENT_CEDANTE_VERIFIE'::"SinistreEventType"
  WHEN 'VALIDATION_DEMANDEE' THEN 'VALIDATION_DEMANDEE'::"SinistreEventType"
  WHEN 'VALIDE' THEN 'VALIDE'::"SinistreEventType"
  WHEN 'REJETE' THEN 'REJETE'::"SinistreEventType"
  WHEN 'ENREGISTRE' THEN 'ENREGISTRE'::"SinistreEventType"
  WHEN 'DECLARE_REASSUREUR' THEN 'DECLARE_REASSUREUR'::"SinistreEventType"
  WHEN 'RELANCE_REASSUREUR' THEN 'RELANCE_REASSUREUR'::"SinistreEventType"
  WHEN 'REPONSE_REASSUREUR' THEN 'REPONSE_REASSUREUR'::"SinistreEventType"
  WHEN 'BORDEREAU_SINISTRE_SIGNE_RECU' THEN 'BORDEREAU_SINISTRE_SIGNE_RECU'::"SinistreEventType"
  WHEN 'DEMANDE_REGLEMENT' THEN 'DEMANDE_REGLEMENT'::"SinistreEventType"
  WHEN 'COMPTABILISE' THEN 'COMPTABILISE'::"SinistreEventType"
  WHEN 'APPEL_COMPTANT_DECLENCHE' THEN 'APPEL_COMPTANT_DECLENCHE'::"SinistreEventType"
  WHEN 'RECUPERATION_ENCAISSEE' THEN 'RECUPERATION_ENCAISSEE'::"SinistreEventType"
  WHEN 'RECUPERATION_COMPENSEE' THEN 'RECUPERATION_COMPENSEE'::"SinistreEventType"
  WHEN 'SAP_DECLARE' THEN 'SAP_DECLARE'::"SinistreEventType"
  WHEN 'MISE_A_JOUR' THEN 'MISE_A_JOUR'::"SinistreEventType"
  WHEN 'FLUX_COMPTABILISES' THEN 'FLUX_COMPTABILISES'::"SinistreEventType"
  WHEN 'CLOS' THEN 'CLOS'::"SinistreEventType"
  ELSE 'AUTRE'::"SinistreEventType"
END WHERE "type" IS NULL;

UPDATE "Document" d SET "documentType" = CASE
  WHEN d."documentTypeLegacy" = 'BORDEREAU_CESSION_REASSUREUR'
    OR d."documentTypeLegacy" LIKE 'BORDEREAU_CESSION_REASSUREUR_%'
    THEN 'BORDEREAU_CESSION_REASSUREUR'::"DocumentTypeCode"
  ELSE CASE d."documentTypeLegacy"
  WHEN 'NOTE_DE_SYNTHESE' THEN 'NOTE_SYNTHESE'::"DocumentTypeCode"
  WHEN 'NOTE_SYNTHESE' THEN 'NOTE_SYNTHESE'::"DocumentTypeCode"
  WHEN 'SLIP_COTATION' THEN 'SLIP_COTATION'::"DocumentTypeCode"
  WHEN 'ORDRE_ASSURANCE' THEN 'ORDRE_ASSURANCE'::"DocumentTypeCode"
  WHEN 'SLIP_COUVERTURE' THEN 'SLIP_COUVERTURE'::"DocumentTypeCode"
  WHEN 'BORDEREAU_CESSION_CEDANTE' THEN 'BORDEREAU_CESSION_CEDANTE'::"DocumentTypeCode"
  WHEN 'BORDEREAU_CESSION_REASSUREUR' THEN 'BORDEREAU_CESSION_REASSUREUR'::"DocumentTypeCode"
  WHEN 'CONVENTION_CEDANTE' THEN 'CONVENTION_CEDANTE'::"DocumentTypeCode"
  WHEN 'CONVENTION_REASSUREUR' THEN 'CONVENTION_REASSUREUR'::"DocumentTypeCode"
  WHEN 'CONVENTION_CO_COURTIER' THEN 'CONVENTION_CO_COURTIER'::"DocumentTypeCode"
  WHEN 'DECLARATION_SINISTRE' THEN 'DECLARATION_SINISTRE'::"DocumentTypeCode"
  WHEN 'BORDEREAU_SINISTRE_SIGNE' THEN 'BORDEREAU_SINISTRE_SIGNE'::"DocumentTypeCode"
  WHEN 'SWIFT' THEN 'SWIFT'::"DocumentTypeCode"
  WHEN 'CONTRAT' THEN 'CONTRAT'::"DocumentTypeCode"
  WHEN 'KYC' THEN 'KYC'::"DocumentTypeCode"
  WHEN 'AUTRE' THEN 'AUTRE'::"DocumentTypeCode"
    ELSE 'AUTRE'::"DocumentTypeCode"
  END
END WHERE d."documentTypeLegacy" IS NOT NULL;

UPDATE "DocumentChecklistItem" d SET "documentType" = CASE
  WHEN d."documentTypeLegacy" = 'BORDEREAU_CESSION_REASSUREUR'
    OR d."documentTypeLegacy" LIKE 'BORDEREAU_CESSION_REASSUREUR_%'
    THEN 'BORDEREAU_CESSION_REASSUREUR'::"DocumentTypeCode"
  WHEN d."documentTypeLegacy" = 'NOTE_DE_SYNTHESE'
    THEN 'NOTE_SYNTHESE'::"DocumentTypeCode"
  WHEN d."documentTypeLegacy" IN (
    'NOTE_SYNTHESE', 'SLIP_COTATION', 'ORDRE_ASSURANCE', 'SLIP_COUVERTURE',
    'BORDEREAU_CESSION_CEDANTE', 'CONVENTION_CEDANTE', 'CONVENTION_REASSUREUR',
    'CONVENTION_CO_COURTIER', 'DECLARATION_SINISTRE', 'BORDEREAU_SINISTRE_SIGNE',
    'SWIFT', 'CONTRAT', 'KYC', 'AUTRE'
  ) THEN d."documentTypeLegacy"::"DocumentTypeCode"
  ELSE 'AUTRE'::"DocumentTypeCode"
END;

UPDATE "FxGainLoss" SET "sens" = CASE
  WHEN "encaissementId" IS NOT NULL AND "decaissementId" IS NULL AND "settlementId" IS NULL
    THEN 'CREANCE'::"FxSens"
  WHEN "decaissementId" IS NOT NULL AND "encaissementId" IS NULL AND "settlementId" IS NULL
    THEN 'DETTE'::"FxSens"
  ELSE NULL
END WHERE "sens" IS NULL;

DO $$
DECLARE v_count integer; v_ids text;
BEGIN
  SELECT count(*), string_agg(id, ', ') INTO v_count, v_ids
    FROM (SELECT "id" FROM "Affaire"
           WHERE NULLIF(btrim("chargeDossierLegacy"), '') IS NOT NULL
             AND "chargeDossierId" IS NULL LIMIT 10) s;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'Unmapped Affaire.chargeDossier legacy values (sample affaire IDs: %); map exact user IDs before retry', v_ids;
  END IF;

  IF EXISTS (SELECT 1 FROM "Bordereau" WHERE "reassureurCodeLegacy" IS NOT NULL AND "reassureurId" IS NULL) THEN RAISE EXCEPTION 'Unmapped Bordereau.reassureurCodeLegacy; resolve against Reassureur.code'; END IF;
  IF EXISTS (SELECT 1 FROM "BudgetTarget" WHERE "reassureurCodeLegacy" IS NOT NULL AND "reassureurId" IS NULL) THEN RAISE EXCEPTION 'Unmapped BudgetTarget.reassureurCodeLegacy; resolve against Reassureur.code'; END IF;
  IF EXISTS (SELECT 1 FROM "Decaissement" WHERE "reassureurCodeLegacy" IS NOT NULL AND "reassureurId" IS NULL) THEN RAISE EXCEPTION 'Unmapped Decaissement.reassureurCodeLegacy; resolve against Reassureur.code'; END IF;
  IF EXISTS (SELECT 1 FROM "Lettrage" WHERE "reassureurCodeLegacy" IS NOT NULL AND "reassureurId" IS NULL) THEN RAISE EXCEPTION 'Unmapped Lettrage.reassureurCodeLegacy; resolve against Reassureur.code'; END IF;
  IF EXISTS (SELECT 1 FROM "SinistreParticipation" WHERE "reassureurCodeLegacy" IS NOT NULL AND "reassureurId" IS NULL) THEN RAISE EXCEPTION 'Unmapped SinistreParticipation.reassureurCodeLegacy; resolve against Reassureur.code'; END IF;
  IF EXISTS (SELECT 1 FROM "SinistrePaymentParticipation" WHERE "reassureurCodeLegacy" IS NOT NULL AND "reassureurId" IS NULL) THEN RAISE EXCEPTION 'Unmapped SinistrePaymentParticipation.reassureurCodeLegacy; resolve against Reassureur.code'; END IF;
  IF EXISTS (SELECT 1 FROM "ExchangeRate" e LEFT JOIN "Currency" c ON c."id" = e."currencyIdLegacy"
             WHERE e."currencyIdLegacy" IS NOT NULL AND (c."id" IS NULL OR e."currencyCode" IS DISTINCT FROM c."code")) THEN
    RAISE EXCEPTION 'Unmapped or conflicting ExchangeRate.currencyIdLegacy; resolve currency IDs and codes';
  END IF;
  IF EXISTS (SELECT 1 FROM "Encaissement" WHERE "stepNumberLegacy" IS NOT NULL AND "flowStep" IS NULL) THEN RAISE EXCEPTION 'Encaissement.stepNumberLegacy has values outside documented mapping 1-4'; END IF;
  IF EXISTS (SELECT 1 FROM "Decaissement" WHERE "stepNumberLegacy" IS NOT NULL AND "flowStep" IS NULL) THEN RAISE EXCEPTION 'Decaissement.stepNumberLegacy has values outside documented mapping 1-4'; END IF;
  IF EXISTS (SELECT 1 FROM "Sinistre" WHERE NULLIF(btrim("periodeCouvertureLegacy"), '') IS NOT NULL) THEN RAISE EXCEPTION 'Sinistre.periodeCouvertureLegacy has no approved date-range mapping'; END IF;
  IF EXISTS (SELECT 1 FROM "Sinistre" WHERE "sapLegacy" IS NOT NULL) THEN RAISE EXCEPTION 'Sinistre.sapLegacy has no approved exercice/date/reserves mapping to SinistreSap'; END IF;
  IF EXISTS (SELECT 1 FROM "TraiteAffaire" WHERE "renewalReminderSentLegacy" IS TRUE) THEN RAISE EXCEPTION 'TraiteAffaire.renewalReminderSentLegacy does not identify a reminder year'; END IF;
  IF EXISTS (SELECT 1 FROM "FxGainLoss" WHERE "sens" IS NULL) THEN RAISE EXCEPTION 'FxGainLoss.sens is unresolved for settlement or ambiguous source rows'; END IF;
  IF EXISTS (SELECT 1 FROM "SinistreEvent" WHERE "type" IS NULL) THEN RAISE EXCEPTION 'SinistreEvent.type backfill is incomplete'; END IF;
  IF EXISTS (SELECT 1 FROM "DocumentChecklistItem" WHERE "documentType" IS NULL) THEN RAISE EXCEPTION 'DocumentChecklistItem.documentType backfill is incomplete'; END IF;
  IF EXISTS (SELECT 1 FROM "TraiteAffaire" WHERE "anneeSouscription" IS NULL) THEN RAISE EXCEPTION 'TraiteAffaire.anneeSouscription could not be derived from dateEffet'; END IF;
  IF EXISTS (
    SELECT 1 FROM "TraiteAffaire" t
    JOIN "Affaire" a ON a."id" = t."affaireId"
    WHERE t."affaireType" IS DISTINCT FROM a."type"
  ) THEN RAISE EXCEPTION 'TraiteAffaire.affaireType does not match its parent Affaire.type'; END IF;
  IF EXISTS (
    SELECT 1 FROM "FacultativeAffaire" f
    JOIN "Affaire" a ON a."id" = f."affaireId"
    WHERE f."affaireType" IS DISTINCT FROM a."type"
  ) THEN RAISE EXCEPTION 'FacultativeAffaire.affaireType does not match its parent Affaire.type'; END IF;
  IF EXISTS (
    SELECT 1 FROM "Affaire"
    WHERE NULLIF(btrim("renouvellementDetails"), '') IS NOT NULL
  ) THEN RAISE EXCEPTION 'Affaire.renouvellementDetails has no approved mapping to origine/renouvelleDeId'; END IF;
  IF EXISTS (SELECT 1 FROM "LettrageItem" WHERE "bordereauId" IS NULL) THEN RAISE EXCEPTION 'LettrageItem has rows without bordereauId'; END IF;
  IF EXISTS (SELECT 1 FROM "TraiteAffaire" WHERE NULLIF(btrim("referenceTraite"), '') IS NULL) THEN RAISE EXCEPTION 'TraiteAffaire.referenceTraite has null or blank values'; END IF;
END $$;

ALTER TABLE "SinistreEvent" ALTER COLUMN "type" SET NOT NULL;
ALTER TABLE "SinistreParticipation" ALTER COLUMN "reassureurId" SET NOT NULL;
ALTER TABLE "SinistrePaymentParticipation" ALTER COLUMN "reassureurId" SET NOT NULL;
ALTER TABLE "DocumentChecklistItem" ALTER COLUMN "documentType" SET NOT NULL;
ALTER TABLE "FxGainLoss" ALTER COLUMN "sens" SET NOT NULL;
ALTER TABLE "TraiteAffaire" ALTER COLUMN "anneeSouscription" SET NOT NULL;
ALTER TABLE "LettrageItem" ALTER COLUMN "bordereauId" SET NOT NULL;
ALTER TABLE "TraiteAffaire" ALTER COLUMN "referenceTraite" SET NOT NULL;


-- CreateIndex
CREATE INDEX "Affaire_chargeDossierId_idx" ON "Affaire"("chargeDossierId");

-- CreateIndex
CREATE INDEX "Affaire_renouvelleDeId_idx" ON "Affaire"("renouvelleDeId");

-- CreateIndex
CREATE UNIQUE INDEX "Affaire_id_type_key" ON "Affaire"("id", "type");

-- CreateIndex
CREATE INDEX "AffaireNegotiation_reassureurId_idx" ON "AffaireNegotiation"("reassureurId");

-- CreateIndex
CREATE INDEX "AffaireNegotiation_createdByUserId_idx" ON "AffaireNegotiation"("createdByUserId");

-- CreateIndex
CREATE INDEX "AffaireReassureur_reassureurId_idx" ON "AffaireReassureur"("reassureurId");

-- CreateIndex
CREATE INDEX "AffaireReassureur_commissionDecaissementId_idx" ON "AffaireReassureur"("commissionDecaissementId");

-- CreateIndex
CREATE UNIQUE INDEX "Assure_compteComptable_key" ON "Assure"("compteComptable");

-- CreateIndex
CREATE INDEX "AuxiliaryAccount_cedanteId_idx" ON "AuxiliaryAccount"("cedanteId");

-- CreateIndex
CREATE INDEX "AuxiliaryAccount_reassureurId_idx" ON "AuxiliaryAccount"("reassureurId");

-- CreateIndex
CREATE INDEX "AuxiliaryAccount_assureId_idx" ON "AuxiliaryAccount"("assureId");

-- CreateIndex
CREATE INDEX "AuxiliaryAccount_coCourtId_idx" ON "AuxiliaryAccount"("coCourtId");

-- CreateIndex
CREATE INDEX "BankAccount_cedanteId_idx" ON "BankAccount"("cedanteId");

-- CreateIndex
CREATE INDEX "BankAccount_reassureurId_idx" ON "BankAccount"("reassureurId");

-- CreateIndex
CREATE INDEX "BankAccount_coCourtId_idx" ON "BankAccount"("coCourtId");

-- CreateIndex
CREATE INDEX "BankMovement_companyBankAccountId_idx" ON "BankMovement"("companyBankAccountId");

-- CreateIndex
CREATE INDEX "Bordereau_reassureurId_idx" ON "Bordereau"("reassureurId");

-- CreateIndex
CREATE INDEX "Bordereau_sinistreId_idx" ON "Bordereau"("sinistreId");

-- CreateIndex
CREATE INDEX "Bordereau_situationId_idx" ON "Bordereau"("situationId");

-- CreateIndex
CREATE INDEX "Bordereau_createdByUserId_idx" ON "Bordereau"("createdByUserId");

-- CreateIndex
CREATE INDEX "Bordereau_validatedByUserId_idx" ON "Bordereau"("validatedByUserId");

-- CreateIndex
CREATE INDEX "Bordereau_annulledByUserId_idx" ON "Bordereau"("annulledByUserId");

-- CreateIndex
CREATE INDEX "BordereauLine_bordereauId_idx" ON "BordereauLine"("bordereauId");

-- CreateIndex
CREATE INDEX "BordereauLine_sinistreId_idx" ON "BordereauLine"("sinistreId");

-- CreateIndex
CREATE INDEX "BordereauLine_sectionId_idx" ON "BordereauLine"("sectionId");

-- CreateIndex
CREATE INDEX "BordereauLine_reassureurId_idx" ON "BordereauLine"("reassureurId");

-- CreateIndex
CREATE INDEX "BordereauPayment_encaissementId_idx" ON "BordereauPayment"("encaissementId");

-- CreateIndex
CREATE INDEX "BordereauPayment_decaissementId_idx" ON "BordereauPayment"("decaissementId");

-- CreateIndex
CREATE INDEX "BordereauPayment_lettrageId_idx" ON "BordereauPayment"("lettrageId");

-- CreateIndex
CREATE INDEX "BordereauPayment_recordedByUserId_idx" ON "BordereauPayment"("recordedByUserId");

-- CreateIndex
CREATE INDEX "BudgetTarget_annee_idx" ON "BudgetTarget"("annee");

-- CreateIndex
CREATE INDEX "BudgetTarget_cedanteId_idx" ON "BudgetTarget"("cedanteId");

-- CreateIndex
CREATE INDEX "BudgetTarget_reassureurId_idx" ON "BudgetTarget"("reassureurId");

-- CreateIndex
CREATE UNIQUE INDEX "CashCall_encaissementId_key" ON "CashCall"("encaissementId");

-- CreateIndex
CREATE INDEX "CompanyBankAccount_companyId_idx" ON "CompanyBankAccount"("companyId");

-- CreateIndex
CREATE INDEX "CompanyContact_companyId_idx" ON "CompanyContact"("companyId");

-- CreateIndex
CREATE INDEX "CompanyFreeField_companyId_idx" ON "CompanyFreeField"("companyId");

-- CreateIndex
CREATE INDEX "Contact_assureId_idx" ON "Contact"("assureId");

-- CreateIndex
CREATE INDEX "Contact_cedanteId_idx" ON "Contact"("cedanteId");

-- CreateIndex
CREATE INDEX "Contact_reassureurId_idx" ON "Contact"("reassureurId");

-- CreateIndex
CREATE INDEX "Contact_coCourtId_idx" ON "Contact"("coCourtId");

-- CreateIndex
CREATE INDEX "Convention_cedanteId_idx" ON "Convention"("cedanteId");

-- CreateIndex
CREATE INDEX "Convention_reassureurId_idx" ON "Convention"("reassureurId");

-- CreateIndex
CREATE INDEX "Convention_coCourtId_idx" ON "Convention"("coCourtId");

-- CreateIndex
CREATE INDEX "Decaissement_affaireId_idx" ON "Decaissement"("affaireId");

-- CreateIndex
CREATE INDEX "Decaissement_sinistreId_idx" ON "Decaissement"("sinistreId");

-- CreateIndex
CREATE INDEX "Decaissement_assureId_idx" ON "Decaissement"("assureId");

-- CreateIndex
CREATE INDEX "Decaissement_cedanteId_idx" ON "Decaissement"("cedanteId");

-- CreateIndex
CREATE INDEX "Decaissement_reassureurId_idx" ON "Decaissement"("reassureurId");

-- CreateIndex
CREATE INDEX "Decaissement_coCourtId_idx" ON "Decaissement"("coCourtId");

-- CreateIndex
CREATE INDEX "Decaissement_ordrePaiementId_idx" ON "Decaissement"("ordrePaiementId");

-- CreateIndex
CREATE INDEX "Decaissement_settlementId_idx" ON "Decaissement"("settlementId");

-- CreateIndex
CREATE INDEX "Decaissement_bankMovementId_idx" ON "Decaissement"("bankMovementId");

-- CreateIndex
CREATE INDEX "Decaissement_approvedByUserId_idx" ON "Decaissement"("approvedByUserId");

-- CreateIndex
CREATE INDEX "Document_uploadedById_idx" ON "Document"("uploadedById");

-- CreateIndex
CREATE INDEX "DocumentAccessLog_documentId_idx" ON "DocumentAccessLog"("documentId");

-- CreateIndex
CREATE INDEX "DocumentAccessLog_userId_idx" ON "DocumentAccessLog"("userId");

-- CreateIndex
CREATE INDEX "DocumentChecklistItem_checklistId_idx" ON "DocumentChecklistItem"("checklistId");

-- CreateIndex
CREATE INDEX "DocumentChecklistItem_reassureurId_idx" ON "DocumentChecklistItem"("reassureurId");

-- CreateIndex
CREATE INDEX "DocumentChecklistItem_documentId_idx" ON "DocumentChecklistItem"("documentId");

-- CreateIndex
CREATE INDEX "DocumentLink_documentId_idx" ON "DocumentLink"("documentId");

-- CreateIndex
CREATE INDEX "DocumentLink_assureId_idx" ON "DocumentLink"("assureId");

-- CreateIndex
CREATE INDEX "DocumentLink_cedanteId_idx" ON "DocumentLink"("cedanteId");

-- CreateIndex
CREATE INDEX "DocumentLink_reassureurId_idx" ON "DocumentLink"("reassureurId");

-- CreateIndex
CREATE INDEX "DocumentLink_coCourtId_idx" ON "DocumentLink"("coCourtId");

-- CreateIndex
CREATE INDEX "DocumentLink_affaireId_idx" ON "DocumentLink"("affaireId");

-- CreateIndex
CREATE INDEX "DocumentLink_sinistreId_idx" ON "DocumentLink"("sinistreId");

-- CreateIndex
CREATE INDEX "DocumentLink_encaissementId_idx" ON "DocumentLink"("encaissementId");

-- CreateIndex
CREATE INDEX "DocumentLink_decaissementId_idx" ON "DocumentLink"("decaissementId");

-- CreateIndex
CREATE INDEX "DocumentLink_ordrePaiementId_idx" ON "DocumentLink"("ordrePaiementId");

-- CreateIndex
CREATE INDEX "DocumentLink_bordereauId_idx" ON "DocumentLink"("bordereauId");

-- CreateIndex
CREATE INDEX "DocumentLink_situationId_idx" ON "DocumentLink"("situationId");

-- CreateIndex
CREATE INDEX "DocumentLink_settlementId_idx" ON "DocumentLink"("settlementId");

-- CreateIndex
CREATE INDEX "DocumentLink_bankMovementId_idx" ON "DocumentLink"("bankMovementId");

-- CreateIndex
CREATE INDEX "DocumentLink_journalEntryId_idx" ON "DocumentLink"("journalEntryId");

-- CreateIndex
CREATE INDEX "DocumentLink_companyId_idx" ON "DocumentLink"("companyId");

-- CreateIndex
CREATE INDEX "DocumentShare_documentId_idx" ON "DocumentShare"("documentId");

-- CreateIndex
CREATE INDEX "DocumentShare_sharedWithUserId_idx" ON "DocumentShare"("sharedWithUserId");

-- CreateIndex
CREATE INDEX "DocumentVersion_documentId_idx" ON "DocumentVersion"("documentId");

-- CreateIndex
CREATE INDEX "DocumentVersion_uploadedById_idx" ON "DocumentVersion"("uploadedById");

-- CreateIndex
CREATE INDEX "Encaissement_affaireId_idx" ON "Encaissement"("affaireId");

-- CreateIndex
CREATE INDEX "Encaissement_sinistreId_idx" ON "Encaissement"("sinistreId");

-- CreateIndex
CREATE INDEX "Encaissement_assureId_idx" ON "Encaissement"("assureId");

-- CreateIndex
CREATE INDEX "Encaissement_cedanteId_idx" ON "Encaissement"("cedanteId");

-- CreateIndex
CREATE INDEX "Encaissement_reassureurId_idx" ON "Encaissement"("reassureurId");

-- CreateIndex
CREATE INDEX "Encaissement_coCourtId_idx" ON "Encaissement"("coCourtId");

-- CreateIndex
CREATE INDEX "Encaissement_settlementId_idx" ON "Encaissement"("settlementId");

-- CreateIndex
CREATE INDEX "Encaissement_bankMovementId_idx" ON "Encaissement"("bankMovementId");

-- CreateIndex
CREATE INDEX "Encaissement_validatedByUserId_idx" ON "Encaissement"("validatedByUserId");

-- CreateIndex
CREATE INDEX "ExportBatch_exportedByUserId_idx" ON "ExportBatch"("exportedByUserId");

-- CreateIndex
CREATE INDEX "FacultativeAffaire_assureId_idx" ON "FacultativeAffaire"("assureId");

-- CreateIndex
CREATE UNIQUE INDEX "FacultativeAffaire_affaireId_affaireType_key" ON "FacultativeAffaire"("affaireId", "affaireType");

-- CreateIndex
CREATE INDEX "FiscalPeriod_closedByUserId_idx" ON "FiscalPeriod"("closedByUserId");

-- CreateIndex
CREATE INDEX "FxGainLoss_exchangeRateId_idx" ON "FxGainLoss"("exchangeRateId");

-- CreateIndex
CREATE INDEX "FxGainLoss_journalEntryId_idx" ON "FxGainLoss"("journalEntryId");

-- CreateIndex
CREATE INDEX "GuaranteeLine_facultativeId_idx" ON "GuaranteeLine"("facultativeId");

-- CreateIndex
CREATE INDEX "IntegrationExport_exportedByUserId_idx" ON "IntegrationExport"("exportedByUserId");

-- CreateIndex
CREATE INDEX "JournalEntry_sinistreId_idx" ON "JournalEntry"("sinistreId");

-- CreateIndex
CREATE INDEX "JournalEntry_bordereauId_idx" ON "JournalEntry"("bordereauId");

-- CreateIndex
CREATE INDEX "JournalEntry_encaissementId_idx" ON "JournalEntry"("encaissementId");

-- CreateIndex
CREATE INDEX "JournalEntry_decaissementId_idx" ON "JournalEntry"("decaissementId");

-- CreateIndex
CREATE INDEX "JournalEntry_situationId_idx" ON "JournalEntry"("situationId");

-- CreateIndex
CREATE INDEX "JournalEntry_traiteId_idx" ON "JournalEntry"("traiteId");

-- CreateIndex
CREATE INDEX "JournalEntry_reversalOfId_idx" ON "JournalEntry"("reversalOfId");

-- CreateIndex
CREATE INDEX "JournalEntry_integrationExportId_idx" ON "JournalEntry"("integrationExportId");

-- CreateIndex
CREATE INDEX "JournalEntry_exportBatchId_idx" ON "JournalEntry"("exportBatchId");

-- CreateIndex
CREATE INDEX "JournalEntry_validatedBy_idx" ON "JournalEntry"("validatedBy");

-- CreateIndex
CREATE INDEX "JournalLine_journalEntryId_idx" ON "JournalLine"("journalEntryId");

-- CreateIndex
CREATE INDEX "JournalLine_planComptableId_idx" ON "JournalLine"("planComptableId");

-- CreateIndex
CREATE INDEX "JournalLine_auxiliaryId_idx" ON "JournalLine"("auxiliaryId");

-- CreateIndex
CREATE INDEX "JournalLine_cedanteId_idx" ON "JournalLine"("cedanteId");

-- CreateIndex
CREATE INDEX "JournalLine_reassureurId_idx" ON "JournalLine"("reassureurId");

-- CreateIndex
CREATE INDEX "Lettrage_cedanteId_idx" ON "Lettrage"("cedanteId");

-- CreateIndex
CREATE INDEX "Lettrage_reassureurId_idx" ON "Lettrage"("reassureurId");

-- CreateIndex
CREATE INDEX "Lettrage_assureId_idx" ON "Lettrage"("assureId");

-- CreateIndex
CREATE INDEX "LettrageItem_lettrageId_idx" ON "LettrageItem"("lettrageId");

-- CreateIndex
CREATE INDEX "LettrageItem_bordereauId_idx" ON "LettrageItem"("bordereauId");

-- CreateIndex
CREATE INDEX "LettrageItem_encaissementId_idx" ON "LettrageItem"("encaissementId");

-- CreateIndex
CREATE INDEX "LettrageItem_decaissementId_idx" ON "LettrageItem"("decaissementId");

-- CreateIndex
CREATE INDEX "NonProportionalPlacement_reassureurId_idx" ON "NonProportionalPlacement"("reassureurId");

-- CreateIndex
CREATE INDEX "OrdrePaiement_reassureurId_idx" ON "OrdrePaiement"("reassureurId");

-- CreateIndex
CREATE INDEX "OrdrePaiement_cedanteId_idx" ON "OrdrePaiement"("cedanteId");

-- CreateIndex
CREATE INDEX "OrdrePaiement_coCourtId_idx" ON "OrdrePaiement"("coCourtId");

-- CreateIndex
CREATE INDEX "OrdrePaiement_assureId_idx" ON "OrdrePaiement"("assureId");

-- CreateIndex
CREATE INDEX "OrdrePaiement_bankAccountId_idx" ON "OrdrePaiement"("bankAccountId");

-- CreateIndex
CREATE INDEX "OrdrePaiement_swiftDocumentId_idx" ON "OrdrePaiement"("swiftDocumentId");

-- CreateIndex
CREATE INDEX "OrdrePaiement_validatedByUserId_idx" ON "OrdrePaiement"("validatedByUserId");

-- CreateIndex
CREATE UNIQUE INDEX "PmdInstalment_traiteId_numeroTranche_key" ON "PmdInstalment"("traiteId", "numeroTranche");

-- CreateIndex
CREATE INDEX "RefreshToken_userId_idx" ON "RefreshToken"("userId");

-- CreateIndex
CREATE INDEX "Settlement_affaireId_idx" ON "Settlement"("affaireId");

-- CreateIndex
CREATE INDEX "Settlement_situationId_idx" ON "Settlement"("situationId");

-- CreateIndex
CREATE INDEX "Settlement_validatedByUserId_idx" ON "Settlement"("validatedByUserId");

-- CreateIndex
CREATE INDEX "Sinistre_sectionId_idx" ON "Sinistre"("sectionId");

-- CreateIndex
CREATE INDEX "Sinistre_validatedByUserId_idx" ON "Sinistre"("validatedByUserId");

-- CreateIndex
CREATE INDEX "Sinistre_reglementCedanteVerifiePar_idx" ON "Sinistre"("reglementCedanteVerifiePar");

-- CreateIndex
CREATE INDEX "SinistreAudit_sinistreId_idx" ON "SinistreAudit"("sinistreId");

-- CreateIndex
CREATE INDEX "SinistreAudit_userId_idx" ON "SinistreAudit"("userId");

-- CreateIndex
CREATE INDEX "SinistreEvent_reassureurId_idx" ON "SinistreEvent"("reassureurId");

-- CreateIndex
CREATE INDEX "SinistreEvent_actorId_idx" ON "SinistreEvent"("actorId");

-- CreateIndex
CREATE INDEX "SinistreParticipation_reassureurId_idx" ON "SinistreParticipation"("reassureurId");

-- CreateIndex
CREATE UNIQUE INDEX "SinistreParticipation_sinistreId_reassureurId_key" ON "SinistreParticipation"("sinistreId", "reassureurId");

-- CreateIndex
CREATE INDEX "SinistrePaymentParticipation_reassureurId_idx" ON "SinistrePaymentParticipation"("reassureurId");

-- CreateIndex
CREATE UNIQUE INDEX "SinistrePaymentParticipation_paymentId_reassureurId_key" ON "SinistrePaymentParticipation"("paymentId", "reassureurId");

-- CreateIndex
CREATE INDEX "Situation_cedanteId_idx" ON "Situation"("cedanteId");

-- CreateIndex
CREATE INDEX "Situation_reassureurId_idx" ON "Situation"("reassureurId");

-- CreateIndex
CREATE INDEX "Situation_traiteId_idx" ON "Situation"("traiteId");

-- CreateIndex
CREATE INDEX "SituationLine_situationId_idx" ON "SituationLine"("situationId");

-- CreateIndex
CREATE INDEX "SituationLine_affaireId_idx" ON "SituationLine"("affaireId");

-- CreateIndex
CREATE INDEX "SituationLine_sectionId_idx" ON "SituationLine"("sectionId");

-- CreateIndex
CREATE INDEX "SituationLine_reassureurId_idx" ON "SituationLine"("reassureurId");

-- CreateIndex
CREATE UNIQUE INDEX "TraiteAffaire_affaireId_affaireType_key" ON "TraiteAffaire"("affaireId", "affaireType");

-- CreateIndex
CREATE UNIQUE INDEX "TraiteAffaire_referenceTraite_anneeSouscription_key" ON "TraiteAffaire"("referenceTraite", "anneeSouscription");

-- CreateIndex
CREATE INDEX "TraiteLiquidation_createdByUserId_idx" ON "TraiteLiquidation"("createdByUserId");

-- CreateIndex
CREATE INDEX "TraiteLiquidation_validatedByUserId_idx" ON "TraiteLiquidation"("validatedByUserId");

-- CreateIndex
CREATE INDEX "TreatyAccountRubrique_planComptableId_idx" ON "TreatyAccountRubrique"("planComptableId");

-- CreateIndex
CREATE UNIQUE INDEX "TreatyAccountRubrique_traiteId_rubrique_key" ON "TreatyAccountRubrique"("traiteId", "rubrique");

-- CreateIndex
CREATE INDEX "TreatyParameterVersion_createdByUserId_idx" ON "TreatyParameterVersion"("createdByUserId");

-- CreateIndex
CREATE INDEX "WorkflowTask_affaireId_idx" ON "WorkflowTask"("affaireId");

-- CreateIndex
CREATE INDEX "WorkflowTask_sinistreId_idx" ON "WorkflowTask"("sinistreId");

-- CreateIndex
CREATE INDEX "WorkflowTask_traiteId_idx" ON "WorkflowTask"("traiteId");

-- CreateIndex
CREATE INDEX "WorkflowTask_situationId_idx" ON "WorkflowTask"("situationId");

-- CreateIndex
CREATE INDEX "WorkflowTask_ordrePaiementId_idx" ON "WorkflowTask"("ordrePaiementId");

-- AddForeignKey
ALTER TABLE "CompanyBankAccount" ADD CONSTRAINT "CompanyBankAccount_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExchangeRate" ADD CONSTRAINT "ExchangeRate_currencyCode_fkey" FOREIGN KEY ("currencyCode") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Affaire" ADD CONSTRAINT "Affaire_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Affaire" ADD CONSTRAINT "Affaire_chargeDossierId_fkey" FOREIGN KEY ("chargeDossierId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Affaire" ADD CONSTRAINT "Affaire_renouvelleDeId_fkey" FOREIGN KEY ("renouvelleDeId") REFERENCES "Affaire"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AffaireNegotiation" ADD CONSTRAINT "AffaireNegotiation_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AffaireNegotiation" ADD CONSTRAINT "AffaireNegotiation_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AffaireReassureur" ADD CONSTRAINT "AffaireReassureur_commissionDecaissementId_fkey" FOREIGN KEY ("commissionDecaissementId") REFERENCES "Decaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacultativeAffaire" ADD CONSTRAINT "FacultativeAffaire_affaireId_affaireType_fkey" FOREIGN KEY ("affaireId", "affaireType") REFERENCES "Affaire"("id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TraiteAffaire" ADD CONSTRAINT "TraiteAffaire_affaireId_affaireType_fkey" FOREIGN KEY ("affaireId", "affaireType") REFERENCES "Affaire"("id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatyParameterVersion" ADD CONSTRAINT "TreatyParameterVersion_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TraiteLiquidation" ADD CONSTRAINT "TraiteLiquidation_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TraiteLiquidation" ADD CONSTRAINT "TraiteLiquidation_validatedByUserId_fkey" FOREIGN KEY ("validatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatyAccountRubrique" ADD CONSTRAINT "TreatyAccountRubrique_planComptableId_fkey" FOREIGN KEY ("planComptableId") REFERENCES "PlanComptable"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sinistre" ADD CONSTRAINT "Sinistre_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "TraiteSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sinistre" ADD CONSTRAINT "Sinistre_reglementCedanteVerifiePar_fkey" FOREIGN KEY ("reglementCedanteVerifiePar") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sinistre" ADD CONSTRAINT "Sinistre_validatedByUserId_fkey" FOREIGN KEY ("validatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreEvent" ADD CONSTRAINT "SinistreEvent_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreParticipation" ADD CONSTRAINT "SinistreParticipation_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistrePaymentParticipation" ADD CONSTRAINT "SinistrePaymentParticipation_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashCall" ADD CONSTRAINT "CashCall_encaissementId_fkey" FOREIGN KEY ("encaissementId") REFERENCES "Encaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SinistreAudit" ADD CONSTRAINT "SinistreAudit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Encaissement" ADD CONSTRAINT "Encaissement_sinistreId_fkey" FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Encaissement" ADD CONSTRAINT "Encaissement_assureId_fkey" FOREIGN KEY ("assureId") REFERENCES "Assure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Encaissement" ADD CONSTRAINT "Encaissement_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Encaissement" ADD CONSTRAINT "Encaissement_coCourtId_fkey" FOREIGN KEY ("coCourtId") REFERENCES "CoCourtier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Encaissement" ADD CONSTRAINT "Encaissement_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Encaissement" ADD CONSTRAINT "Encaissement_validatedByUserId_fkey" FOREIGN KEY ("validatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decaissement" ADD CONSTRAINT "Decaissement_sinistreId_fkey" FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decaissement" ADD CONSTRAINT "Decaissement_assureId_fkey" FOREIGN KEY ("assureId") REFERENCES "Assure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decaissement" ADD CONSTRAINT "Decaissement_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decaissement" ADD CONSTRAINT "Decaissement_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decaissement" ADD CONSTRAINT "Decaissement_coCourtId_fkey" FOREIGN KEY ("coCourtId") REFERENCES "CoCourtier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decaissement" ADD CONSTRAINT "Decaissement_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decaissement" ADD CONSTRAINT "Decaissement_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Settlement" ADD CONSTRAINT "Settlement_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Settlement" ADD CONSTRAINT "Settlement_validatedByUserId_fkey" FOREIGN KEY ("validatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Situation" ADD CONSTRAINT "Situation_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Situation" ADD CONSTRAINT "Situation_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Situation" ADD CONSTRAINT "Situation_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SituationLine" ADD CONSTRAINT "SituationLine_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "TraiteSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SituationLine" ADD CONSTRAINT "SituationLine_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdrePaiement" ADD CONSTRAINT "OrdrePaiement_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdrePaiement" ADD CONSTRAINT "OrdrePaiement_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdrePaiement" ADD CONSTRAINT "OrdrePaiement_coCourtId_fkey" FOREIGN KEY ("coCourtId") REFERENCES "CoCourtier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdrePaiement" ADD CONSTRAINT "OrdrePaiement_assureId_fkey" FOREIGN KEY ("assureId") REFERENCES "Assure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdrePaiement" ADD CONSTRAINT "OrdrePaiement_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdrePaiement" ADD CONSTRAINT "OrdrePaiement_swiftDocumentId_fkey" FOREIGN KEY ("swiftDocumentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrdrePaiement" ADD CONSTRAINT "OrdrePaiement_validatedByUserId_fkey" FOREIGN KEY ("validatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lettrage" ADD CONSTRAINT "Lettrage_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lettrage" ADD CONSTRAINT "Lettrage_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lettrage" ADD CONSTRAINT "Lettrage_assureId_fkey" FOREIGN KEY ("assureId") REFERENCES "Assure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LettrageItem" ADD CONSTRAINT "LettrageItem_bordereauId_fkey" FOREIGN KEY ("bordereauId") REFERENCES "Bordereau"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LettrageItem" ADD CONSTRAINT "LettrageItem_decaissementId_fkey" FOREIGN KEY ("decaissementId") REFERENCES "Decaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankMovement" ADD CONSTRAINT "BankMovement_companyBankAccountId_fkey" FOREIGN KEY ("companyBankAccountId") REFERENCES "CompanyBankAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankMovement" ADD CONSTRAINT "BankMovement_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuxiliaryAccount" ADD CONSTRAINT "AuxiliaryAccount_assureId_fkey" FOREIGN KEY ("assureId") REFERENCES "Assure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuxiliaryAccount" ADD CONSTRAINT "AuxiliaryAccount_coCourtId_fkey" FOREIGN KEY ("coCourtId") REFERENCES "CoCourtier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FiscalPeriod" ADD CONSTRAINT "FiscalPeriod_closedByUserId_fkey" FOREIGN KEY ("closedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_encaissementId_fkey" FOREIGN KEY ("encaissementId") REFERENCES "Encaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_decaissementId_fkey" FOREIGN KEY ("decaissementId") REFERENCES "Decaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_situationId_fkey" FOREIGN KEY ("situationId") REFERENCES "Situation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_traiteId_fkey" FOREIGN KEY ("traiteId") REFERENCES "TraiteAffaire"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "JournalEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_validatedBy_fkey" FOREIGN KEY ("validatedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExportBatch" ADD CONSTRAINT "ExportBatch_exportedByUserId_fkey" FOREIGN KEY ("exportedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrationExport" ADD CONSTRAINT "IntegrationExport_exportedByUserId_fkey" FOREIGN KEY ("exportedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bordereau" ADD CONSTRAINT "Bordereau_annulledByUserId_fkey" FOREIGN KEY ("annulledByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bordereau" ADD CONSTRAINT "Bordereau_sinistreId_fkey" FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bordereau" ADD CONSTRAINT "Bordereau_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bordereau" ADD CONSTRAINT "Bordereau_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bordereau" ADD CONSTRAINT "Bordereau_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bordereau" ADD CONSTRAINT "Bordereau_validatedByUserId_fkey" FOREIGN KEY ("validatedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BordereauPayment" ADD CONSTRAINT "BordereauPayment_encaissementId_fkey" FOREIGN KEY ("encaissementId") REFERENCES "Encaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BordereauPayment" ADD CONSTRAINT "BordereauPayment_decaissementId_fkey" FOREIGN KEY ("decaissementId") REFERENCES "Decaissement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BordereauPayment" ADD CONSTRAINT "BordereauPayment_lettrageId_fkey" FOREIGN KEY ("lettrageId") REFERENCES "Lettrage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BordereauPayment" ADD CONSTRAINT "BordereauPayment_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BordereauLine" ADD CONSTRAINT "BordereauLine_sinistreId_fkey" FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BordereauLine" ADD CONSTRAINT "BordereauLine_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "TraiteSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BordereauLine" ADD CONSTRAINT "BordereauLine_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BordereauLine" ADD CONSTRAINT "BordereauLine_currency_fkey" FOREIGN KEY ("currency") REFERENCES "Currency"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_situationId_fkey" FOREIGN KEY ("situationId") REFERENCES "Situation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "Settlement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_bankMovementId_fkey" FOREIGN KEY ("bankMovementId") REFERENCES "BankMovement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "CompanyProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentChecklist" ADD CONSTRAINT "DocumentChecklist_affaireId_fkey" FOREIGN KEY ("affaireId") REFERENCES "Affaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentChecklistItem" ADD CONSTRAINT "DocumentChecklistItem_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentChecklistItem" ADD CONSTRAINT "DocumentChecklistItem_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentShare" ADD CONSTRAINT "DocumentShare_sharedWithUserId_fkey" FOREIGN KEY ("sharedWithUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentAccessLog" ADD CONSTRAINT "DocumentAccessLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowTask" ADD CONSTRAINT "WorkflowTask_sinistreId_fkey" FOREIGN KEY ("sinistreId") REFERENCES "Sinistre"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowTask" ADD CONSTRAINT "WorkflowTask_traiteId_fkey" FOREIGN KEY ("traiteId") REFERENCES "TraiteAffaire"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowTask" ADD CONSTRAINT "WorkflowTask_ordrePaiementId_fkey" FOREIGN KEY ("ordrePaiementId") REFERENCES "OrdrePaiement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BudgetTarget" ADD CONSTRAINT "BudgetTarget_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BudgetTarget" ADD CONSTRAINT "BudgetTarget_reassureurId_fkey" FOREIGN KEY ("reassureurId") REFERENCES "Reassureur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
