ALTER TABLE "Sinistre"
  ADD COLUMN IF NOT EXISTS "xolTermsSnapshot" JSONB;

ALTER TABLE "CashCall"
  DROP CONSTRAINT IF EXISTS chk_cashcall_amounts;

ALTER TABLE "CashCall"
  ADD CONSTRAINT chk_cashcall_amounts CHECK (
    "montantDemande" > 0
    AND ("montantRecu" IS NULL OR "montantRecu" >= 0)
    AND (
      "statut" NOT IN ('PAIEMENT_RECU', 'LETTRE')
      OR (
        "montantRecu" > 0
        AND "datePaiement" IS NOT NULL
        AND "encaissementId" IS NOT NULL
      )
    )
  ) NOT VALID;

ALTER TABLE "CashCall"
  VALIDATE CONSTRAINT chk_cashcall_amounts;
