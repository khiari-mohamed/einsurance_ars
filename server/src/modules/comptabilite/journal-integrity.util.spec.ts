import { BadRequestException } from '@nestjs/common';
import { assertJournalBalanced, rateToString, toCalendarDay, toTndMillimes } from './journal-integrity.util';

describe('assertJournalBalanced', () => {
  it('accepts an exactly balanced entry (CDC style: 411 debit, 705 + 401 credits)', () => {
    const totals = assertJournalBalanced([
      { debit: '5474.214' }, { credit: '324.398' }, { credit: '5149.816' },
    ]);
    expect(totals.debit).toBe(5474214n);
    expect(totals.credit).toBe(5474214n);
  });

  it('rejects a ONE millime imbalance (old code accepted it)', () => {
    expect(() => assertJournalBalanced([{ debit: '100.001' }, { credit: '100.000' }])).toThrow(/déséquilibrée/);
  });

  it('rejects a line with both sides, negatives, single-line and empty entries', () => {
    expect(() => assertJournalBalanced([{ debit: '1', credit: '1' }, { credit: '1' }])).toThrow(BadRequestException);
    expect(() => assertJournalBalanced([{ debit: '-1' }, { credit: '-1' }])).toThrow(/négatif/);
    expect(() => assertJournalBalanced([{ debit: '10' }])).toThrow(/au moins deux/);
    expect(() => assertJournalBalanced([])).toThrow(/au moins deux/);
  });

  it('ignores zero lines (AUDIT-042 stays open) but they do not count', () => {
    expect(() => assertJournalBalanced([{ debit: '10' }, { credit: '10' }, { debit: null, credit: null }])).not.toThrow();
    expect(() => assertJournalBalanced([{ debit: '10' }, { debit: null, credit: null }])).toThrow(/au moins deux/);
  });
});

describe('FX and dates', () => {
  it('converts with half-away rounding on millimes', () => {
    expect(toTndMillimes(1000000n, '3.123456')).toBe(3123456n); // 1000.000 USD x 3.123456
    expect(toTndMillimes(1n, '0.500000')).toBe(1n);              // 0.001 x 0.5 = 0.0005 -> 0.001
  });
  it('formats a rate with 6 decimals', () => expect(rateToString('3.1')).toBe('3.100000'));
  it('keeps the calendar day of an ISO string', () => {
    expect(toCalendarDay('2026-12-20T23:30:00.000Z').toISOString()).toBe('2026-12-20T00:00:00.000Z');
  });
});