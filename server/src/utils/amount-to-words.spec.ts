import { amountToWords, amountToWordsTND } from './amount-to-words.util';

describe('amountToWords', () => {
  const cases: Array<[number | string, string]> = [
    [0, 'ZÉRO DINAR'],
    [1, 'UN DINAR'],
    [2, 'DEUX DINARS'],
    [21, 'VINGT-ET-UN DINARS'],
    [61, 'SOIXANTE-ET-UN DINARS'],
    [71, 'SOIXANTE-ET-ONZE DINARS'],
    [72, 'SOIXANTE-DOUZE DINARS'],
    [77, 'SOIXANTE-DIX-SEPT DINARS'],
    [80, 'QUATRE-VINGTS DINARS'],
    [81, 'QUATRE-VINGT-UN DINARS'],
    [91, 'QUATRE-VINGT-ONZE DINARS'],
    [99, 'QUATRE-VINGT-DIX-NEUF DINARS'],
    [100, 'CENT DINARS'],
    [101, 'CENT UN DINARS'],
    [180, 'CENT QUATRE-VINGTS DINARS'],
    [200, 'DEUX CENTS DINARS'],
    [201, 'DEUX CENT UN DINARS'],
    [1000, 'MILLE DINARS'],
    [1001, 'MILLE UN DINARS'],
    [2100, 'DEUX MILLE CENT DINARS'],
    [80000, 'QUATRE-VINGT MILLE DINARS'],
    [80080, 'QUATRE-VINGT MILLE QUATRE-VINGTS DINARS'],
    [200000, 'DEUX CENT MILLE DINARS'],
    [200200, 'DEUX CENT MILLE DEUX CENTS DINARS'],
    [1_000_000, 'UN MILLION DE DINARS'],
    [2_000_000, 'DEUX MILLIONS DE DINARS'],
    [2_500_000, 'DEUX MILLIONS CINQ CENT MILLE DINARS'],
    [80_000_000, 'QUATRE-VINGTS MILLIONS DE DINARS'],
    [200_000_000, 'DEUX CENTS MILLIONS DE DINARS'],
    [1_000_000_000, 'UN MILLIARD DE DINARS'],
    [2_000_000_001, 'DEUX MILLIARDS UN DINARS'],
    ['148.994', 'CENT QUARANTE-HUIT DINARS, NEUF CENT QUATRE-VINGT-QUATORZE MILLIMES'],
    ['11446.620', 'ONZE MILLE QUATRE CENT QUARANTE-SIX DINARS, SIX CENT VINGT MILLIMES'],
    ['0.500', 'ZÉRO DINAR, CINQ CENTS MILLIMES'],
    ['0.001', 'ZÉRO DINAR, UN MILLIME'],
    ['135.624', 'CENT TRENTE-CINQ DINARS, SIX CENT VINGT-QUATRE MILLIMES'],
  ];

  it.each(cases)('%s → %s', (input, expected) => {
    expect(amountToWords(input)).toBe(expected);
  });

  it('carries rounding instead of printing "MILLE MILLIMES" (was a bug)', () => {
    expect(amountToWords(1.9996)).toBe('DEUX DINARS');
    expect(amountToWords('2.9995')).toBe('TROIS DINARS');
  });

  it('never prints "undefined" for very large amounts, and rejects out-of-range', () => {
    expect(amountToWords('999999999999.999')).not.toContain('undefined');
    expect(() => amountToWords('1000000000000')).toThrow();
  });

  it('handles negatives explicitly', () => {
    expect(amountToWords('-5')).toBe('MOINS CINQ DINARS');
  });

  it('spells foreign currencies and elides "DE" before a vowel', () => {
    expect(amountToWords('1250.50', 'EUR')).toBe('MILLE DEUX CENT CINQUANTE EUROS, CINQUANTE CENTIMES');
    expect(amountToWords(1_000_000, 'EUR')).toBe("UN MILLION D'EUROS");
    expect(amountToWords(2_000_000, 'USD')).toBe('DEUX MILLIONS DE DOLLARS');
  });

  it('refuses unknown currencies instead of printing digits on a legal document', () => {
    expect(() => amountToWords(10, 'XYZ')).toThrow();
  });

  it('can print the sub-unit in digits like the CDC example', () => {
    expect(amountToWords('148.994', 'TND', { subUnitAsDigits: true })).toBe(
      'CENT QUARANTE-HUIT DINARS, 994 MILLIMES',
    );
  });

  it('keeps the legacy TND export', () => {
    expect(amountToWordsTND('3')).toBe('TROIS DINARS');
  });

  it('rejects NaN / Infinity', () => {
    expect(() => amountToWords(NaN)).toThrow();
    expect(() => amountToWords(Infinity)).toThrow();
  });
});
