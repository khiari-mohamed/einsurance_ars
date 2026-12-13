UPDATE "DocumentChecklistItem"
SET "requiredFrom" = 'PLACEMENT_REALISE'::"AffaireStatut"
WHERE "documentType" IN (
  'BORDEREAU_CESSION_CEDANTE'::"DocumentTypeCode",
  'BORDEREAU_CESSION_REASSUREUR'::"DocumentTypeCode"
);

WITH checklist_totals AS (
  SELECT
    c."id",
    COUNT(i."id") FILTER (
      WHERE i."isMandatory"
        AND (
          i."requiredFrom" IS NULL
          OR CASE a."statut"
            WHEN 'EN_COTATION'::"AffaireStatut" THEN 0
            WHEN 'PREVISION'::"AffaireStatut" THEN 1
            WHEN 'PLACEMENT_REALISE'::"AffaireStatut" THEN 2
          END >= CASE i."requiredFrom"
            WHEN 'EN_COTATION'::"AffaireStatut" THEN 0
            WHEN 'PREVISION'::"AffaireStatut" THEN 1
            WHEN 'PLACEMENT_REALISE'::"AffaireStatut" THEN 2
          END
        )
    ) AS required_count,
    COUNT(i."id") FILTER (
      WHERE i."isMandatory"
        AND i."statut" = 'RECU'::"DocumentStatut"
        AND (
          i."requiredFrom" IS NULL
          OR CASE a."statut"
            WHEN 'EN_COTATION'::"AffaireStatut" THEN 0
            WHEN 'PREVISION'::"AffaireStatut" THEN 1
            WHEN 'PLACEMENT_REALISE'::"AffaireStatut" THEN 2
          END >= CASE i."requiredFrom"
            WHEN 'EN_COTATION'::"AffaireStatut" THEN 0
            WHEN 'PREVISION'::"AffaireStatut" THEN 1
            WHEN 'PLACEMENT_REALISE'::"AffaireStatut" THEN 2
          END
        )
    ) AS received_count
  FROM "DocumentChecklist" c
  JOIN "Affaire" a ON a."id" = c."affaireId"
  LEFT JOIN "DocumentChecklistItem" i ON i."checklistId" = c."id"
  GROUP BY c."id"
)
UPDATE "DocumentChecklist" c
SET "completionPct" = CASE
  WHEN t.required_count = 0 THEN 100
  ELSE ROUND(100.0 * t.received_count / t.required_count, 1)::double precision
END
FROM checklist_totals t
WHERE c."id" = t."id";
