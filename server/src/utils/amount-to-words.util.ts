// Amount → French words. Legal requirement on bordereaux / notes de débit:
//   148.994 TND → "CENT QUARANTE-HUIT DINARS, NEUF CENT QUATRE-VINGT-QUATORZE MILLIMES"
//
// This is the single source of truth (the AmountToWordsService delegates here;
// the duplicate in the frontend should be removed and the stored
// `Bordereau.montantEnLettres` used instead).
//
// French agreement rules implemented (all were wrong or missing before):
//   * 71 → "SOIXANTE ET ONZE"            (was "SOIXANTE-ONZE")
//   * "QUATRE-VINGT" / "CENT" take an S only when final or before a noun
//     (million/milliard): 80 000 → "QUATRE-VINGT MILLE", 80 → "QUATRE-VINGTS",
//     200 000 → "DEUX CENT MILLE", 200 000 000 → "DEUX CENTS MILLIONS"
//   * exact (milli)ons take "DE": "UN MILLION DE DINARS", "DEUX MILLIONS D'EUROS"
//   * rounding carries correctly (1.9996 → "DEUX DINARS", was "UN DINAR, MILLE MILLIMES")
//   * ≥ 10^9 no longer produces "undefined"; ≥ 10^12 is rejected
//   * exact arithmetic on millimes, no floating point

import { MoneyError, MoneyInput, toMillimes } from './money.util';

const ONES = [
  '', 'UN', 'DEUX', 'TROIS', 'QUATRE', 'CINQ', 'SIX', 'SEPT', 'HUIT', 'NEUF',
  'DIX', 'ONZE', 'DOUZE', 'TREIZE', 'QUATORZE', 'QUINZE', 'SEIZE',
  'DIX-SEPT', 'DIX-HUIT', 'DIX-NEUF',
];
const TENS = ['', '', 'VINGT', 'TRENTE', 'QUARANTE', 'CINQUANTE', 'SOIXANTE'];

interface CurrencyWords {
  unit: string;
  units: string;
  sub: string;
  subs: string;
  subDigits: 2 | 3;
}

const CURRENCIES: Record<string, CurrencyWords> = {
  TND: { unit: 'DINAR', units: 'DINARS', sub: 'MILLIME', subs: 'MILLIMES', subDigits: 3 },
  EUR: { unit: 'EURO', units: 'EUROS', sub: 'CENTIME', subs: 'CENTIMES', subDigits: 2 },
  USD: { unit: 'DOLLAR', units: 'DOLLARS', sub: 'CENT', subs: 'CENTS', subDigits: 2 },
  GBP: { unit: 'LIVRE STERLING', units: 'LIVRES STERLING', sub: 'PENNY', subs: 'PENCE', subDigits: 2 },
  CHF: { unit: 'FRANC SUISSE', units: 'FRANCS SUISSES', sub: 'CENTIME', subs: 'CENTIMES', subDigits: 2 },
};

export const SUPPORTED_WORD_CURRENCIES = Object.keys(CURRENCIES);

/** 1..99. `plural` = the number is final / followed by a noun (matters for 80). */
function below100(n: number, plural: boolean): string {
  if (n < 20) return ONES[n];
  const ten = Math.floor(n / 10);
  const one = n % 10;
  if (ten <= 6) {
    if (one === 0) return TENS[ten];
    return `${TENS[ten]}${one === 1 ? '-ET-' : '-'}${ONES[one]}`;
  }
  if (ten === 7) {
    return one === 1 ? 'SOIXANTE-ET-ONZE' : `SOIXANTE-${ONES[10 + one]}`;
  }
  if (ten === 8) {
    return one === 0 ? `QUATRE-VINGT${plural ? 'S' : ''}` : `QUATRE-VINGT-${ONES[one]}`;
  }
  return `QUATRE-VINGT-${ONES[10 + one]}`; // 90..99
}

/** 1..999. */
function below1000(n: number, plural: boolean): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (h === 1) parts.push('CENT');
  else if (h > 1) parts.push(`${ONES[h]} CENT${r === 0 && plural ? 'S' : ''}`);
  if (r > 0) parts.push(below100(r, plural));
  return parts.join(' ');
}

/** Whole number 0 ≤ n < 10^12. */
function integerToWords(n: bigint): string {
  if (n < 0n || n >= 1_000_000_000_000n) throw new MoneyError('Montant hors limites pour la conversion en lettres');
  if (n === 0n) return 'ZÉRO';

  const milliards = Number(n / 1_000_000_000n);
  const millions = Number((n / 1_000_000n) % 1000n);
  const milliers = Number((n / 1000n) % 1000n);
  const reste = Number(n % 1000n);

  const parts: string[] = [];
  if (milliards > 0) {
    parts.push(milliards === 1 ? 'UN MILLIARD' : `${below1000(milliards, true)} MILLIARDS`);
  }
  if (millions > 0) {
    parts.push(millions === 1 ? 'UN MILLION' : `${below1000(millions, true)} MILLIONS`);
  }
  if (milliers > 0) {
    // "mille" is invariable and does NOT trigger the plural of vingt/cent.
    parts.push(milliers === 1 ? 'MILLE' : `${below1000(milliers, false)} MILLE`);
  }
  if (reste > 0) parts.push(below1000(reste, true));
  return parts.join(' ');
}

const startsWithVowel = (word: string) => /^[AEIOUHÉÈ]/.test(word);

export interface AmountToWordsOptions {
  /** Print the sub-unit as digits ("994 MILLIMES") instead of words. Default: words. */
  subUnitAsDigits?: boolean;
}

/**
 * @param amount   number | numeric string | Prisma.Decimal (exact; floats are tolerated but
 *                 should be avoided — pass the stored Decimal).
 * @param currency ISO code. TND/EUR/USD/GBP/CHF are spelled out; any other code throws a
 *                 clear error rather than silently printing digits on a legal document.
 */
export function amountToWords(
  amount: MoneyInput,
  currency = 'TND',
  options: AmountToWordsOptions = {},
): string {
  const words = CURRENCIES[currency?.toUpperCase?.() ?? ''];
  if (!words) {
    throw new MoneyError(`Devise non prise en charge pour le montant en lettres: "${currency}"`);
  }

  let millimes = toMillimes(amount);
  const negative = millimes < 0n;
  if (negative) millimes = -millimes;

  // millimes is always scaled by 1000; for 2-digit currencies the last digit is zero
  // in practice, but round to centimes so "0,005" cannot print a phantom sub-unit.
  if (words.subDigits === 2) millimes = ((millimes + 5n) / 10n) * 10n;

  const whole = millimes / 1000n;
  const subRaw = Number(millimes % 1000n);
  const sub = words.subDigits === 2 ? Math.floor(subRaw / 10) : subRaw;

  const wholeText = integerToWords(whole);
  const exactBig = whole >= 1_000_000n && whole % 1_000_000n === 0n;
  const unitWord = whole < 2n ? words.unit : words.units;
  const connector = exactBig ? (startsWithVowel(unitWord) ? " D'" : ' DE ') : ' ';
  let text = `${wholeText}${connector}${unitWord}`;

  if (sub > 0) {
    const subWord = sub < 2 ? words.sub : words.subs;
    const subText = options.subUnitAsDigits
      ? String(sub).padStart(words.subDigits, '0')
      : integerToWords(BigInt(sub));
    text += `, ${subText} ${subWord}`;
  }
  return negative ? `MOINS ${text}` : text;
}

/** Back-compat export (old name). */
export const amountToWordsTND = (amount: MoneyInput): string => amountToWords(amount, 'TND');
