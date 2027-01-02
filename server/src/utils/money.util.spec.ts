import {
  fxDifferenceMillimes, fxToTndMillimes, MoneyError, formatAmountFr, formatPercentFr, millimesToString, percentOf, quantize, roundDiv,
  sumMillimes, toMillimes,
} from './money.util';

describe('money.util', () => {
  it('parses decimals exactly (no float drift)', () => {
    expect(toMillimes('18314.592')).toBe(18314592n);
    expect(toMillimes(0.1)).toBe(100n);
    expect(toMillimes(0.1 + 0.2)).toBe(300n);
    expect(toMillimes({ toFixed: () => '12.3450000000' })).toBe(12345n);
    expect(toMillimes(null)).toBe(0n);
  });

  it('rejects meaningful fractional precision beyond millimes', () => {
    expect(toMillimes('100.123')).toBe(100123n);
    expect(toMillimes('100.123000')).toBe(100123n);
    expect(() => toMillimes('100.1234')).toThrow(MoneyError);
    expect(() => toMillimes('100.1239')).toThrow(MoneyError);
    expect(() => toMillimes('1.0005')).toThrow(MoneyError);
    expect(() => toMillimes('-1.0005')).toThrow(MoneyError);
  });

  it('rejects meaningful FX precision beyond six decimals', () => {
    expect(millimesToString(fxToTndMillimes('10000.000', '3.123456'))).toBe('31234.560');
    expect(() => fxToTndMillimes('10000.000', '3.1234567')).toThrow(MoneyError);
    expect(() => fxToTndMillimes('10000.000', '3.1234569')).toThrow(MoneyError);
    expect(millimesToString(fxToTndMillimes('10000.000', '3.123456000'))).toBe('31234.560');
  });

  it('rejects garbage, NaN, Infinity and exponent notation', () => {
    for (const bad of ['abc', '1e5', '1,5', '1 000', NaN, Infinity, '--1', '1.']) {
      expect(() => toMillimes(bad as never)).toThrow(MoneyError);
    }
  });

  it('rejects out-of-range amounts', () => {
    expect(() => toMillimes('1000000000000.000')).toThrow(MoneyError);
  });

  it('sums without drift: ten payments of 0.100 are exactly 1.000', () => {
    const total = sumMillimes(Array.from({ length: 10 }, () => toMillimes(0.1)));
    expect(millimesToString(total)).toBe('1.000');
  });

  it('quantizes to the document scale (half away from zero)', () => {
    expect(quantize(18314592n, 2)).toBe(18314590n);
    expect(quantize(6867972n, 2)).toBe(6867970n);
    expect(quantize(5n, 2)).toBe(10n);
    expect(quantize(-5n, 2)).toBe(-10n);
    expect(quantize(4n, 2)).toBe(0n);
    expect(quantize(123n, 3)).toBe(123n);
    expect(() => quantize(1n, 4)).toThrow(MoneyError);
  });

  it('computes percentages with 4-decimal rates', () => {
    // client scan: 10% of 183 145,92 and 37,5% of that
    const due = percentOf(toMillimes('183145.92'), '10');
    expect(millimesToString(due)).toBe('18314.592');
    expect(millimesToString(percentOf(due, '37.5'))).toBe('6867.972');
    expect(percentOf(1000n, '12.3456')).toBe(123n);
  });

  it('roundDiv is symmetric around zero', () => {
    expect(roundDiv(5n, 2n)).toBe(3n);
    expect(roundDiv(-5n, 2n)).toBe(-3n);
    expect(roundDiv(4n, 3n)).toBe(1n);
    expect(() => roundDiv(1n, 0n)).toThrow(MoneyError);
  });

  it('formats French amounts like the client documents', () => {
    expect(formatAmountFr('18314.592', 2)).toBe('18 314,59');
    expect(formatAmountFr('11446.620', 2)).toBe('11 446,62');
    expect(formatAmountFr('1026', 3)).toBe('1 026,000');
    expect(formatAmountFr('0.5', 3)).toBe('0,500');
    expect(formatAmountFr('-1234.5', 2)).toBe('-1 234,50');
    expect(formatAmountFr('1234567.891', 3)).toBe('1 234 567,891');
  });

  it('formats percentages', () => {
    expect(formatPercentFr(10)).toBe('10%');
    expect(formatPercentFr('37.5')).toBe('37,5%');
    expect(formatPercentFr('12.3456')).toBe('12,3456%');
    expect(formatPercentFr('32.5678')).toBe('32,5678%');
    expect(formatPercentFr(0)).toBe('0%');
    expect(formatPercentFr('100')).toBe('100%');
    expect(formatPercentFr('12.000')).toBe('12%');
    expect(formatPercentFr('99.9999')).toBe('99,9999%');
  });

  it('converts foreign-currency amounts at exact 6-decimal rates', () => {
    expect(millimesToString(fxToTndMillimes('10000.000', '3.100000'))).toBe('31000.000');
    expect(millimesToString(fxToTndMillimes('10000.000', '3.150000'))).toBe('31500.000');
  });

  it('calculates exact signed FX differences', () => {
    expect(millimesToString(fxDifferenceMillimes('10000.000', '3.100000', '3.150000'))).toBe('500.000');
    expect(millimesToString(fxDifferenceMillimes('10000.000', '3.100000', '3.050000'))).toBe('-500.000');
  });
});
