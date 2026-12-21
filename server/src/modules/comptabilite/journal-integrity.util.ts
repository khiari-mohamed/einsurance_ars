import { BadRequestException } from '@nestjs/common';
import { MoneyInput, millimesToString, roundDiv, toMillimes, toScaled } from '../../utils/money.util';
import { parseCalendarDate } from '../../utils/calendar-date.util';

export interface JournalLineAmounts {
  debit?: MoneyInput;
  credit?: MoneyInput;
}

export interface JournalTotals {
  debit: bigint;
  credit: bigint;
  /** number of lines carrying a non-zero amount */
  meaningfulLines: number;
}

/**
 * Exact (integer millime) journal check. Replaces the old `Math.abs(d - c) > 0.001` float test that
 * accepted a 1-millime imbalance.
 * Rules: every amount >= 0; a line carries a debit OR a credit, never both; zero lines are tolerated
 * (AUDIT-042 stays OPEN) but do not count; at least 2 meaningful lines; total debit === total credit > 0.
 */
export function assertJournalBalanced(lines: JournalLineAmounts[]): JournalTotals {
  let debit = 0n;
  let credit = 0n;
  let meaningfulLines = 0;
  lines.forEach((line, index) => {
    const d = toMillimes(line.debit);
    const c = toMillimes(line.credit);
    if (d < 0n || c < 0n) {
      throw new BadRequestException(`Ligne ${index + 1}: un montant ne peut pas être négatif`);
    }
    if (d > 0n && c > 0n) {
      throw new BadRequestException(`Ligne ${index + 1}: une ligne ne peut pas porter à la fois un débit et un crédit`);
    }
    if (d > 0n || c > 0n) meaningfulLines += 1;
    debit += d;
    credit += c;
  });
  if (meaningfulLines < 2) {
    throw new BadRequestException('Une écriture doit contenir au moins deux lignes avec un montant');
  }
  if (debit !== credit) {
    throw new BadRequestException(
      `Écriture déséquilibrée: débit ${millimesToString(debit)} ≠ crédit ${millimesToString(credit)}`,
    );
  }
  if (debit === 0n) throw new BadRequestException('Écriture sans montant');
  return { debit, credit, meaningfulLines };
}

/** amount (millimes) x rate (TND per 1 unit, 6 decimals), half away from zero. */
export function toTndMillimes(foreignMillimes: bigint, rate: MoneyInput): bigint {
  const scaledRate = toScaled(rate, 6);
  if (scaledRate <= 0n) throw new BadRequestException('Taux de change invalide');
  return roundDiv(foreignMillimes * scaledRate, 1_000_000n);
}

/** "1.234560" style rendering of a 6-decimal rate. */
export function rateToString(rate: MoneyInput): string {
  const scaled = toScaled(rate, 6);
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  return `${negative ? '-' : ''}${abs / 1_000_000n}.${(abs % 1_000_000n).toString().padStart(6, '0')}`;
}

/** Accepts "2026-12-20" or a full ISO string; keeps the calendar day only (DATE columns, no timezone shift). */
export function toCalendarDay(value: string): Date {
  return parseCalendarDate(value.slice(0, 10));
}

/** Exact sums of Decimal-like values (used by ledger / trial balance instead of JS floats). */
export function sumDecimals(values: MoneyInput[]): bigint {
  return values.reduce<bigint>((acc, v) => acc + toMillimes(v), 0n);
}

/** Number for JSON responses, derived from exact millimes (no float accumulation). */
export function millimesToNumber(m: bigint): number {
  return Number(millimesToString(m));
}