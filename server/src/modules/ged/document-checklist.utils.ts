import { AffaireStatut, DocumentStatut } from '@prisma/client';

export interface ChecklistStageItem {
  isMandatory: boolean;
  requiredFrom: AffaireStatut | null;
  statut: DocumentStatut;
}

const STATUT_ORDER: Record<AffaireStatut, number> = {
  [AffaireStatut.EN_COTATION]: 0,
  [AffaireStatut.PREVISION]: 1,
  [AffaireStatut.PLACEMENT_REALISE]: 2,
};

export function getRequiredChecklistItems<T extends ChecklistStageItem>(
  items: readonly T[],
  affaireStatut: AffaireStatut,
): T[] {
  return items.filter(
    (item) =>
      item.isMandatory &&
      (item.requiredFrom === null ||
        STATUT_ORDER[affaireStatut] >= STATUT_ORDER[item.requiredFrom]),
  );
}

export function getChecklistCompletionPct(
  items: readonly ChecklistStageItem[],
  affaireStatut: AffaireStatut,
): number {
  const requiredItems = getRequiredChecklistItems(items, affaireStatut);
  if (requiredItems.length === 0) return 100;

  const received = requiredItems.filter(
    (item) => item.statut === DocumentStatut.RECU,
  ).length;
  return Math.round((received / requiredItems.length) * 1000) / 10;
}
