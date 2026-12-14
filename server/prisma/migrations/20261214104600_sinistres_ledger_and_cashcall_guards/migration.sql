-- Refuse to infer historical payment amounts or dates. Resolve any invalid
-- paid CashCalls explicitly before applying this migration.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "CashCall"
    WHERE "montantDemande" <= 0
       OR (
         "statut" IN ('PAIEMENT_RECU', 'LETTRE')
         AND (
           "montantRecu" IS NULL
           OR "montantRecu" <= 0
           OR "datePaiement" IS NULL
         )
       )
  ) THEN
    RAISE EXCEPTION
      'CashCall rows violate the positive-paid-amount rule; review and backfill them before applying the Sinistres guard';
  END IF;
END $$;

ALTER TABLE "CashCall"
  DROP CONSTRAINT IF EXISTS chk_cashcall_amounts;

ALTER TABLE "CashCall"
  ADD CONSTRAINT chk_cashcall_amounts CHECK (
    "montantDemande" > 0
    AND ("montantRecu" IS NULL OR "montantRecu" >= 0)
    AND (
      "statut" NOT IN ('PAIEMENT_RECU', 'LETTRE')
      OR ("montantRecu" > 0 AND "datePaiement" IS NOT NULL)
    )
  ) NOT VALID;

ALTER TABLE "SinistrePaymentParticipation"
  DROP CONSTRAINT IF EXISTS "SinistrePaymentParticipation_paymentId_fkey";

ALTER TABLE "SinistrePaymentParticipation"
  ADD CONSTRAINT "SinistrePaymentParticipation_paymentId_fkey"
  FOREIGN KEY ("paymentId") REFERENCES "SinistrePayment"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION ars_sinistre_payment_immutable_v6()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'SinistrePayment % is immutable; record a reversal instead', OLD."id"
      USING ERRCODE = '23514';
  END IF;

  IF NEW."id" IS DISTINCT FROM OLD."id"
    OR NEW."sinistreId" IS DISTINCT FROM OLD."sinistreId"
    OR NEW."montant100" IS DISTINCT FROM OLD."montant100"
    OR NEW."datePaiement" IS DISTINCT FROM OLD."datePaiement"
    OR NEW."exercice" IS DISTINCT FROM OLD."exercice"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR NEW."createdByUserId" IS DISTINCT FROM OLD."createdByUserId"
    OR NEW."reversalOfId" IS DISTINCT FROM OLD."reversalOfId"
    OR NEW."reversalReason" IS DISTINCT FROM OLD."reversalReason" THEN
    RAISE EXCEPTION 'SinistrePayment % is immutable except for notes; use a reversal for financial corrections', OLD."id"
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sin_payment_immutable ON "SinistrePayment";
CREATE TRIGGER trg_sin_payment_immutable
  BEFORE UPDATE OR DELETE ON "SinistrePayment"
  FOR EACH ROW EXECUTE FUNCTION ars_sinistre_payment_immutable_v6();

UPDATE "WorkflowTask" AS wt
SET "sinistreId" = s."id"
FROM "Sinistre" AS s
WHERE wt."type" = 'VALIDATION_SINISTRE'
  AND wt."sinistreId" IS NULL
  AND wt."description" = 'Validation requise pour sinistre ' || s."numero"
  AND (wt."affaireId" IS NULL OR wt."affaireId" = s."affaireId");

UPDATE "WorkflowTask" AS wt
SET "sinistreId" = s."id"
FROM "Sinistre" AS s
WHERE wt."type" = 'CASH_CALL_FOLLOW_UP'
  AND wt."sinistreId" IS NULL
  AND left(
    wt."description",
    length('Suivre le paiement du cash call sinistre ' || s."numero" || ' — ')
  ) = 'Suivre le paiement du cash call sinistre ' || s."numero" || ' — '
  AND (wt."affaireId" IS NULL OR wt."affaireId" = s."affaireId");
