ALTER TABLE "BordereauLine"
  ADD COLUMN "priorite" DECIMAL(20,3),
  ADD COLUMN "portee" DECIMAL(20,3),
  ADD COLUMN "installments" JSONB;
