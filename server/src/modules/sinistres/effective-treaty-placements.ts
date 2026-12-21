type TreatyPlacement = {
  reassureurId: string;
  partPct: unknown;
};

export function resolveEffectiveTreatyPlacements<
  TSection extends TreatyPlacement,
  THeader extends TreatyPlacement,
>(
  sectionPlacements: readonly TSection[] | null | undefined,
  headerPlacements: readonly THeader[] | null | undefined,
): readonly (TSection | THeader)[] {
  return sectionPlacements?.length
    ? sectionPlacements
    : (headerPlacements ?? []);
}
