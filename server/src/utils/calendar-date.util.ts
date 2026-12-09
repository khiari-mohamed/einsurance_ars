import { BadRequestException } from "@nestjs/common";

const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !CALENDAR_DATE_PATTERN.test(value))
    return false;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(timestamp) &&
    new Date(timestamp).toISOString().slice(0, 10) === value
  );
}

export function parseCalendarDate(value: string): Date {
  if (!isCalendarDate(value)) {
    throw new BadRequestException(
      "La date doit être une date calendaire valide au format AAAA-MM-JJ",
    );
  }
  return new Date(`${value}T00:00:00.000Z`);
}

export function calendarDateInTimeZone(now: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: "year" | "month" | "day") => {
    const value = parts.find((item) => item.type === type)?.value;
    if (!value) {
      throw new RangeError(`Unable to determine ${type} in timezone ${timeZone}`);
    }
    return Number(value);
  };
  return new Date(Date.UTC(part("year"), part("month") - 1, part("day")));
}
