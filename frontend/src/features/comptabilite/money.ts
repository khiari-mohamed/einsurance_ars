export type MoneyValue = string | null | undefined;

const ZERO = 0n;
const MILLIMES_PER_UNIT = 1000n;
const currencyNames: Record<string, string> = { TND: 'DT', EUR: 'EUR', USD: 'USD' };

/** Missing monetary values are zero for arithmetic; non-decimal strings fail closed. */
export function toMillimes(value: MoneyValue): bigint {
  if (value === null || value === undefined) return ZERO;
  const match = /^(-?)(\d+)(?:\.(\d{1,3}))?$/.exec(value);
  if (!match) throw new Error(`Montant invalide: ${value}`);
  const scaled = BigInt(match[2] + (match[3] ?? '').padEnd(3, '0'));
  return match[1] ? -scaled : scaled;
}

export function fromMillimes(value: bigint): string {
  const absolute = value < ZERO ? -value : value;
  return `${value < ZERO ? '-' : ''}${absolute / MILLIMES_PER_UNIT}.${String(absolute % MILLIMES_PER_UNIT).padStart(3, '0')}`;
}

export function addAmounts(a: MoneyValue, b: MoneyValue): string {
  return fromMillimes(toMillimes(a) + toMillimes(b));
}

export function subtractAmounts(a: MoneyValue, b: MoneyValue): string {
  return fromMillimes(toMillimes(a) - toMillimes(b));
}

export function compareAmounts(a: MoneyValue, b: MoneyValue): -1 | 0 | 1 {
  const left = toMillimes(a);
  const right = toMillimes(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

export function sumAmounts(values: readonly MoneyValue[]): string {
  return fromMillimes(values.reduce((sum, value) => sum + toMillimes(value), ZERO));
}

/** Null means "not provided" for display, while arithmetic treats it as zero. */
export function formatExactCurrency(value: MoneyValue, currency = 'TND'): string {
  if (value === null || value === undefined) return '—';

  const millimes = toMillimes(value);
  const absolute = millimes < ZERO ? -millimes : millimes;
  const integerPart = absolute / MILLIMES_PER_UNIT;
  const fraction = String(absolute % MILLIMES_PER_UNIT).padStart(3, '0');
  const parts = new Intl.NumberFormat('fr-TN', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).formatToParts(-1.1);
  const decimalSeparator = parts.find((part) => part.type === 'decimal')?.value ?? ',';
  const minusSign = parts.find((part) => part.type === 'minusSign')?.value ?? '-';
  const integer = new Intl.NumberFormat('fr-TN', { maximumFractionDigits: 0 }).format(integerPart);
  const symbol = currencyNames[currency] ?? currency;

  return `${millimes < ZERO ? minusSign : ''}${integer}${decimalSeparator}${fraction} ${symbol}`;
}
