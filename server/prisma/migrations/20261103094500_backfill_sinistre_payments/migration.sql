-- Preserve legacy claim settlement totals as dated payment rows.
-- Existing columns remain for backward compatibility and are recalculated by
-- the payment API after any subsequent payment change.
INSERT INTO "SinistrePayment" ("id", "sinistreId", "montant100", "datePaiement", "exercice", "notes")
SELECT
  md5(random()::text || clock_timestamp()::text || s."id"),
  s."id",
  s."reglementExerciceN",
  s."dateDeclaration",
  EXTRACT(YEAR FROM s."dateDeclaration")::integer,
  'Migration depuis reglementExerciceN'
FROM "Sinistre" s
WHERE COALESCE(s."reglementExerciceN", 0) > 0
  AND NOT EXISTS (
    SELECT 1 FROM "SinistrePayment" p
    WHERE p."sinistreId" = s."id"
  );

INSERT INTO "SinistrePayment" ("id", "sinistreId", "montant100", "datePaiement", "exercice", "notes")
SELECT
  md5(random()::text || clock_timestamp()::text || s."id"),
  s."id",
  s."cumulReglementAnterieurs",
  s."dateDeclaration",
  EXTRACT(YEAR FROM s."dateDeclaration")::integer - 1,
  'Migration depuis cumulReglementAnterieurs'
FROM "Sinistre" s
WHERE COALESCE(s."cumulReglementAnterieurs", 0) > 0
  AND NOT EXISTS (
    SELECT 1 FROM "SinistrePayment" p
    WHERE p."sinistreId" = s."id"
      AND p."notes" = 'Migration depuis cumulReglementAnterieurs'
  );
