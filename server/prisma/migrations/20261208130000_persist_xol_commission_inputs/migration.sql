-- Preserve the source inputs for calculated and fixed XOL brokerage.
-- Existing rows remain NULL because their original calculation mode cannot be inferred safely.
ALTER TABLE "NonProportionalPlacement"
  ADD COLUMN "commissionMode" "CommissionMode",
  ADD COLUMN "commissionForfait" DECIMAL(20,3);
