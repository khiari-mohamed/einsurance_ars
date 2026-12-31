-- Finance hardening: actor traceability, idempotency, snapshots and situation sources.
-- Additive only. No columns, tables or constraints are renamed or removed.

ALTER TABLE "Encaissement"
  ADD COLUMN IF NOT EXISTS "createdByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;

ALTER TABLE "Decaissement"
  ADD COLUMN IF NOT EXISTS "createdByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "executedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;

ALTER TABLE "Settlement"
  ADD COLUMN IF NOT EXISTS "createdByUserId" TEXT;

ALTER TABLE "OrdrePaiement"
  ADD COLUMN IF NOT EXISTS "createdByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "companyBankAccountId" TEXT,
  ADD COLUMN IF NOT EXISTS "beneficiaireBanque" TEXT,
  ADD COLUMN IF NOT EXISTS "beneficiaireAgence" TEXT,
  ADD COLUMN IF NOT EXISTS "beneficiaireRib" TEXT,
  ADD COLUMN IF NOT EXISTS "beneficiaireIban" TEXT,
  ADD COLUMN IF NOT EXISTS "beneficiaireSwift" TEXT;

ALTER TABLE "Lettrage"
  ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'TND',
  ADD COLUMN IF NOT EXISTS "createdByUserId" TEXT;

ALTER TABLE "LettrageItem"
  ADD COLUMN IF NOT EXISTS "tauxRealisation" DECIMAL(15,6),
  ADD COLUMN IF NOT EXISTS "tauxReglement" DECIMAL(15,6),
  ADD COLUMN IF NOT EXISTS "ecartChangeTnd" DECIMAL(20,3);

ALTER TABLE "Situation"
  ADD COLUMN IF NOT EXISTS "createdByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "validatedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "validatedByUserId" TEXT;

ALTER TABLE "SituationLine"
  ADD COLUMN IF NOT EXISTS "encaissementId" TEXT,
  ADD COLUMN IF NOT EXISTS "decaissementId" TEXT,
  ADD COLUMN IF NOT EXISTS "sinistrePaymentId" TEXT;

ALTER TABLE "BankMovement"
  ADD COLUMN IF NOT EXISTS "createdByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "reconciledByUserId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Encaissement_idempotencyKey_key"
  ON "Encaissement"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "Encaissement_createdByUserId_idx"
  ON "Encaissement"("createdByUserId");

CREATE UNIQUE INDEX IF NOT EXISTS "Decaissement_idempotencyKey_key"
  ON "Decaissement"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "Decaissement_createdByUserId_idx"
  ON "Decaissement"("createdByUserId");
CREATE INDEX IF NOT EXISTS "Decaissement_executedByUserId_idx"
  ON "Decaissement"("executedByUserId");

CREATE INDEX IF NOT EXISTS "Settlement_createdByUserId_idx"
  ON "Settlement"("createdByUserId");

CREATE INDEX IF NOT EXISTS "OrdrePaiement_createdByUserId_idx"
  ON "OrdrePaiement"("createdByUserId");
CREATE INDEX IF NOT EXISTS "OrdrePaiement_companyBankAccountId_idx"
  ON "OrdrePaiement"("companyBankAccountId");

CREATE INDEX IF NOT EXISTS "Lettrage_createdByUserId_idx"
  ON "Lettrage"("createdByUserId");

CREATE INDEX IF NOT EXISTS "Situation_createdByUserId_idx"
  ON "Situation"("createdByUserId");
CREATE INDEX IF NOT EXISTS "Situation_validatedByUserId_idx"
  ON "Situation"("validatedByUserId");

CREATE INDEX IF NOT EXISTS "SituationLine_encaissementId_idx"
  ON "SituationLine"("encaissementId");
CREATE INDEX IF NOT EXISTS "SituationLine_decaissementId_idx"
  ON "SituationLine"("decaissementId");
CREATE INDEX IF NOT EXISTS "SituationLine_sinistrePaymentId_idx"
  ON "SituationLine"("sinistrePaymentId");

CREATE INDEX IF NOT EXISTS "BankMovement_createdByUserId_idx"
  ON "BankMovement"("createdByUserId");
CREATE INDEX IF NOT EXISTS "BankMovement_reconciledByUserId_idx"
  ON "BankMovement"("reconciledByUserId");

ALTER TABLE "Encaissement"
  ADD CONSTRAINT "Encaissement_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Decaissement"
  ADD CONSTRAINT "Decaissement_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "Decaissement_executedByUserId_fkey"
  FOREIGN KEY ("executedByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Settlement"
  ADD CONSTRAINT "Settlement_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "OrdrePaiement"
  ADD CONSTRAINT "OrdrePaiement_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "OrdrePaiement_companyBankAccountId_fkey"
  FOREIGN KEY ("companyBankAccountId") REFERENCES "CompanyBankAccount"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Lettrage"
  ADD CONSTRAINT "Lettrage_currency_fkey"
  FOREIGN KEY ("currency") REFERENCES "Currency"("code")
  ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Lettrage_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Situation"
  ADD CONSTRAINT "Situation_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "Situation_validatedByUserId_fkey"
  FOREIGN KEY ("validatedByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SituationLine"
  ADD CONSTRAINT "SituationLine_encaissementId_fkey"
  FOREIGN KEY ("encaissementId") REFERENCES "Encaissement"("id")
  ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "SituationLine_decaissementId_fkey"
  FOREIGN KEY ("decaissementId") REFERENCES "Decaissement"("id")
  ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "SituationLine_sinistrePaymentId_fkey"
  FOREIGN KEY ("sinistrePaymentId") REFERENCES "SinistrePayment"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "BankMovement"
  ADD CONSTRAINT "BankMovement_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "BankMovement_reconciledByUserId_fkey"
  FOREIGN KEY ("reconciledByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

UPDATE "Lettrage" l SET "currency" = x.currency
FROM (
  SELECT i."lettrageId", MIN(COALESCE(e."currency", d."currency")) AS currency
  FROM "LettrageItem" i
  LEFT JOIN "Encaissement" e ON e.id = i."encaissementId"
  LEFT JOIN "Decaissement" d ON d.id = i."decaissementId"
  GROUP BY i."lettrageId"
  HAVING COUNT(DISTINCT COALESCE(e."currency", d."currency")) = 1
) x
WHERE l.id = x."lettrageId";
