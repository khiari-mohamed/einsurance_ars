ALTER TABLE "Sinistre"
  ADD COLUMN "cumulReglementAnterieursInitial" DECIMAL(20,3) NOT NULL DEFAULT 0,
  ADD COLUMN "cumulReglementAnterieursJusquaExercice" INTEGER;

ALTER TABLE "Sinistre"
  ADD CONSTRAINT "Sinistre_initial_cumulative_nonnegative"
  CHECK ("cumulReglementAnterieursInitial" >= 0);