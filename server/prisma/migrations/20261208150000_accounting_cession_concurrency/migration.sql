CREATE UNIQUE INDEX "Bordereau_active_cession_cedante_affaire_key"
  ON "Bordereau" ("affaireId")
  WHERE "type" = 'CESSION_CEDANTE'
    AND "affaireId" IS NOT NULL
    AND "reassureurId" IS NULL
    AND "statut" <> 'ANNULE';

CREATE UNIQUE INDEX "Bordereau_active_cession_reassureur_affaire_key"
  ON "Bordereau" ("affaireId", "reassureurId")
  WHERE "type" = 'CESSION_REASSUREUR'
    AND "affaireId" IS NOT NULL
    AND "reassureurId" IS NOT NULL
    AND "statut" <> 'ANNULE';

CREATE UNIQUE INDEX "JournalEntry_passation_facultative_unlinked_affaire_key"
  ON "JournalEntry" ("affaireId")
  WHERE "type" = 'PASSATION_CA_FACULTATIVE'
    AND "affaireId" IS NOT NULL
    AND "bordereauId" IS NULL;

CREATE UNIQUE INDEX "JournalEntry_passation_traite_situation_key"
  ON "JournalEntry" ("situationId")
  WHERE "type" = 'PASSATION_CA_TRAITE'
    AND "situationId" IS NOT NULL;
