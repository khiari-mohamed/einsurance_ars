UPDATE "Affaire" a
SET "nom" = f."numeroPoliceCedante"
FROM "FacultativeAffaire" f
WHERE f."affaireId" = a."id"
  AND NULLIF(BTRIM(a."nom"), '') IS NULL
  AND NULLIF(BTRIM(f."numeroPoliceCedante"), '') IS NOT NULL;
