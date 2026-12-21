import { resolveEffectiveTreatyPlacements } from "./effective-treaty-placements";

describe("resolveEffectiveTreatyPlacements", () => {
  const header = [{ reassureurId: "header-1", partPct: 20 }];
  const section = [{ reassureurId: "section-1", partPct: 100 }];

  it("uses explicit section placements instead of header placements", () => {
    expect(resolveEffectiveTreatyPlacements(section, header)).toBe(section);
  });

  it("falls back to header placements when the section list is empty", () => {
    expect(resolveEffectiveTreatyPlacements([], header)).toBe(header);
  });

  it("falls back to header placements when the section list is absent", () => {
    expect(resolveEffectiveTreatyPlacements(undefined, header)).toBe(header);
  });

  it("returns an empty list when neither source has placements", () => {
    expect(resolveEffectiveTreatyPlacements([], [])).toEqual([]);
    expect(resolveEffectiveTreatyPlacements(undefined, undefined)).toEqual([]);
  });
});
