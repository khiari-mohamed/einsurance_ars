// Exact money arithmetic on integer millimes (1 TND = 1000 millimes).
//
// WHY: the previous code did `Number(a) + Number(b)` on Decimal(20,3) values.
// IEEE-754 floats cannot represent 0.1, so 10 payments of 0.100 sum to
// 0.9999999999999999 and `>= montantTotal` never became true (bordereau never
// closed), and `Math.round(x * 1000) / 1000` mis-rounds values such as 1.0005.
// Everything here uses BigInt, so it is exact and deterministic.
//
// All monetary values are stored with 3 decimals (Prisma Decimal(20,3)); the
// *display* scale (2 or 3) is a separate concern — see quantize().

export type MoneyInput =
  | string
  | number
  | bigint
  | { toFixed(dp: number): string }
  | null
  | undefined;

export const STORAGE_SCALE = 3;
const MILLIMES_PER_UNIT = 1000n;
// Hard ceiling (999 999 999 999,999) — matches the words generator and keeps
// every value far below Decimal(20,3).
export const MAX_MILLIMES = 999_999_999_999_999n;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

const DECIMAL_RE = /^([+-])?(\d+)(?:\.(\d+))?$/;

/** Divide with round-half-away-from-zero (the rule used on paper documents). */
export function roundDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new MoneyError('Division par zéro');
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const q = (2n * n + d) / (2n * d);
  return negative ? -q : q;
}

function parseScaled(value: MoneyInput, scale: number, round: boolean): bigint {
  if (value === null || value === undefined || value === '') return 0n;
  if (!Number.isInteger(scale) || scale < 0) throw new MoneyError(`Échelle invalide: ${scale}`);
  let text: string;
  if (typeof value === 'bigint') {
    text = value.toString();
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new MoneyError('Montant invalide (NaN/Infini)');
    text = value.toFixed(10); // toFixed never uses exponent notation below 1e21
  } else if (typeof value === 'string') {
    text = value.trim();
  } else if (typeof value === 'object' && typeof value.toFixed === 'function') {
    text = value.toFixed(10);
  } else {
    throw new MoneyError('Montant invalide');
  }

  const match = DECIMAL_RE.exec(text);
  if (!match) throw new MoneyError(`Montant invalide: "${text}"`);
  const [, sign, intPart, fracPart = ''] = match;
  const meaningfulFrac = fracPart.replace(/0+$/, '');
  if (!round && meaningfulFrac.length > scale) {
    throw new MoneyError(`Précision décimale excessive: ${scale} décimales maximum`);
  }
  const frac = fracPart.padEnd(scale + 1, '0');
  let scaled = BigInt(intPart + frac.slice(0, scale));
  // Round half up on the first dropped digit (we have trimmed beyond scale+1,
  // which is safe because rounding only ever looks at one digit here only if
  // the remaining digits are all zero or not — half-up uses the first digit).
  if (frac.charCodeAt(scale) - 48 >= 5) scaled += 1n;
  return sign === '-' ? -scaled : scaled;
}

/**
 * Strict decimal parsing. Trailing zeros beyond `scale` are accepted, but
 * any meaningful fractional digit beyond `scale` is rejected.
 */
export function toScaled(value: MoneyInput, scale: number): bigint {
  return parseScaled(value, scale, false);
}

/** Explicit intentional rounding, half away from zero. */
export function roundScaled(value: MoneyInput, scale: number): bigint {
  return parseScaled(value, scale, true);
}

export function toMillimes(value: MoneyInput): bigint {
  const m = toScaled(value, STORAGE_SCALE);
  if (m > MAX_MILLIMES || m < -MAX_MILLIMES) throw new MoneyError('Montant hors limites');
  return m;
}

/** Round millimes to `scale` decimals (2 → nearest 10 millimes), half away from 0. */
export function quantize(millimes: bigint, scale: number): bigint {
  if (!Number.isInteger(scale) || scale < 0 || scale > STORAGE_SCALE) {
    throw new MoneyError(`Échelle invalide: ${scale}`);
  }
  if (scale === STORAGE_SCALE) return millimes;
  const step = 10n ** BigInt(STORAGE_SCALE - scale);
  return roundDiv(millimes, step) * step;
}

/** amount × pct / 100, pct may carry up to 4 decimals (Decimal(7,4) columns). */
export function percentOf(millimes: bigint, pct: MoneyInput): bigint {
  const pct1e4 = toScaled(pct, 4);
  return roundDiv(millimes * pct1e4, 1_000_000n);
}

/** Convert a 3-decimal foreign-currency amount to TND millimes using a 6-decimal rate. */
export function fxToTndMillimes(amount: MoneyInput, rate: MoneyInput): bigint {
  const amountMillimes = toMillimes(amount);
  const rate1e6 = toScaled(rate, 6);
  if (rate1e6 <= 0n) throw new MoneyError('Taux de change invalide');
  return roundDiv(amountMillimes * rate1e6, 1_000_000n);
}

/** Signed TND millime difference: settlement TND minus realization TND. */
export function fxDifferenceMillimes(
  amount: MoneyInput,
  realizationRate: MoneyInput,
  settlementRate: MoneyInput,
): bigint {
  const realization = fxToTndMillimes(amount, realizationRate);
  const settlement = fxToTndMillimes(amount, settlementRate);
  return settlement - realization;
}

/** Canonical string for Prisma Decimal(20,3): always exactly 3 decimals. */
export function millimesToString(m: bigint): string {
  const negative = m < 0n;
  const abs = negative ? -m : m;
  const units = abs / MILLIMES_PER_UNIT;
  const frac = (abs % MILLIMES_PER_UNIT).toString().padStart(3, '0');
  return `${negative ? '-' : ''}${units}.${frac}`;
}

export function scaledToString(value: bigint, scale: number): string {
  if (!Number.isInteger(scale) || scale < 0) throw new MoneyError(`Échelle invalide: ${scale}`);
  if (scale === 0) return value.toString();
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const divisor = 10n ** BigInt(scale);
  const units = abs / divisor;
  const fraction = (abs % divisor).toString().padStart(scale, '0');
  return `${negative ? '-' : ''}${units}.${fraction}`;
}

export function rate6ToString(rate: MoneyInput): string {
  return scaledToString(toScaled(rate, 6), 6);
}

export const sumMillimes = (values: bigint[]): bigint => values.reduce((a, b) => a + b, 0n);
export const absMillimes = (m: bigint): bigint => (m < 0n ? -m : m);

/**
 * French display: "18 314,59" — NBSP thousands separator, comma decimal.
 * `decimals` (2 or 3) is applied with half-away rounding.
 */
export function formatAmountFr(value: MoneyInput, decimals = STORAGE_SCALE): string {
  const q = quantize(roundScaled(value, STORAGE_SCALE), decimals);
  const negative = q < 0n;
  const abs = negative ? -q : q;
  const units = (abs / MILLIMES_PER_UNIT).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const fracFull = (abs % MILLIMES_PER_UNIT).toString().padStart(3, '0');
  const frac = fracFull.slice(0, decimals);
  return `${negative ? '-' : ''}${units}${decimals > 0 ? ',' + frac : ''}`;
}

/** Percentage display: 10 → "10%", 37.5 → "37,5%", 12.3456 → "12,3456%". */
export function formatPercentFr(value: MoneyInput): string {
  const p = toScaled(value, 4);
  const negative = p < 0n;
  const abs = negative ? -p : p;
  const whole = abs / 10_000n;
  const frac = (abs % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${frac ? ',' + frac : ''}%`;
}
