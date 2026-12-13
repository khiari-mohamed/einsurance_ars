import { AffaireStatut, DocumentStatut } from '@prisma/client';
import {
  getChecklistCompletionPct,
  getRequiredChecklistItems,
} from './document-checklist.utils';

describe('document checklist stages', () => {
  const items = [
    {
      isMandatory: true,
      requiredFrom: null,
      statut: DocumentStatut.RECU,
    },
    {
      isMandatory: true,
      requiredFrom: AffaireStatut.PLACEMENT_REALISE,
      statut: DocumentStatut.MANQUANT,
    },
    {
      isMandatory: false,
      requiredFrom: null,
      statut: DocumentStatut.MANQUANT,
    },
  ];

  it('excludes post-placement documents from pre-placement completion', () => {
    expect(
      getChecklistCompletionPct(items, AffaireStatut.PREVISION),
    ).toBe(100);
    expect(
      getRequiredChecklistItems(items, AffaireStatut.PREVISION),
    ).toHaveLength(1);
  });

  it('requires post-placement documents once the affair is placed', () => {
    expect(
      getChecklistCompletionPct(items, AffaireStatut.PLACEMENT_REALISE),
    ).toBe(50);
    expect(
      getRequiredChecklistItems(items, AffaireStatut.PLACEMENT_REALISE),
    ).toHaveLength(2);
  });
});
