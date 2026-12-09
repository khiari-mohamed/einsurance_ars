import {
  calendarDateInTimeZone,
  isCalendarDate,
  parseCalendarDate,
} from "./calendar-date.util";

describe("calendar date conversion", () => {
  it("accepts valid date-only values and rejects timestamps or invalid calendar days", () => {
    expect(isCalendarDate("2026-01-01")).toBe(true);
    expect(isCalendarDate("2024-02-29")).toBe(true);
    expect(isCalendarDate("2025-02-29")).toBe(false);
    expect(isCalendarDate("2026-01-01T00:00:00.000Z")).toBe(false);
  });

  it("preserves the calendar day through the persisted UTC instant and JSON serialization", () => {
    const stored = parseCalendarDate("2026-01-01");
    const serialized = JSON.parse(JSON.stringify(stored)) as string;

    expect(stored.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(new Date(serialized).toISOString().slice(0, 10)).toBe("2026-01-01");
  });

  it("uses the requested timezone across midnight and year boundaries", () => {
    expect(
      calendarDateInTimeZone(
        new Date("2026-12-31T22:59:00.000Z"),
        "Africa/Tunis",
      ).toISOString(),
    ).toBe("2026-12-31T00:00:00.000Z");
    expect(
      calendarDateInTimeZone(
        new Date("2026-12-31T23:00:00.000Z"),
        "Africa/Tunis",
      ).toISOString(),
    ).toBe("2027-01-01T00:00:00.000Z");
  });
});
