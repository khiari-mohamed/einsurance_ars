// Shared helpers for the Affaire DTOs.
// Conventions come from schema v4: money = Decimal(20,3), percentages = Decimal(7,4) stored AS PERCENT
// (32.5 = 32.5 %), FX rate = Decimal(15,6).

export const emptyToNull = ({ value }: { value: unknown }) => (value === '' ? null : value);

/** Trim strings; leave every other type untouched (class-validator then rejects it). */
export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Trim, and turn an empty / blank string into null (optional free-text inputs). */
export const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const t = value.trim();
  return t === '' ? null : t;
};

export const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

/** Money: Decimal(20,3). More than 3 decimals would be silently rounded by the DB, so reject them. */
export const MONEY = { maxDecimalPlaces: 3 } as const;
/** Largest amount a JS number can carry with 3 decimals without losing precision (2^53 / 1000). */
export const MONEY_MAX = 9_000_000_000_000;
/** Percentages: Decimal(7,4). */
export const PCT = { maxDecimalPlaces: 4 } as const;
/** FX rate (ROE): Decimal(15,6). */
export const RATE = { maxDecimalPlaces: 6 } as const;

/** Tolerance used for "sum of shares" comparisons (4 decimals, same as the Decimal(7,4) column). */
export const PCT_TOLERANCE = 0.0001;

export const isNil = (v: unknown): v is null | undefined => v === null || v === undefined;
export const isBlankArray = (v: unknown) => isNil(v) || (Array.isArray(v) && v.length === 0);

export function duplicates<T>(values: T[]): T[] {
  const seen = new Set<T>();
  const dup = new Set<T>();
  for (const v of values) (seen.has(v) ? dup : seen).add(v);
  return [...dup];
}

export function sum(values: Array<number | null | undefined>): number {
  return values.reduce<number>((a, b) => a + (typeof b === 'number' ? b : 0), 0);
}
