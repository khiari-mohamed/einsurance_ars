-- Storage-only fields. Their presence does not approve REC accounting direction.
ALTER TABLE "TraiteLiquidation"
  ADD COLUMN "recConstitues" DECIMAL(20,3) NOT NULL DEFAULT 0,
  ADD COLUMN "recLiberes" DECIMAL(20,3) NOT NULL DEFAULT 0;
