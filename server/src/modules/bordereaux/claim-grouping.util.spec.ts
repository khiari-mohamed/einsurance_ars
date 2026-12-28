import { buildClaimHeaderKey, claimOccurrenceYear } from './claim-grouping.util';

describe('claim grouping', () => {
  it('extracts occurrence year from date-only and UTC Date values', () => {
    expect(claimOccurrenceYear('2026-12-31')).toBe(2026);
    expect(claimOccurrenceYear(new Date('2026-12-31T23:30:00Z'))).toBe(2026);
  });

  it('creates distinct keys for incompatible underwriting and header values', () => {
    const base = {
      reinsurerId: 're-a',
      occurrenceYear: 2026,
      currency: 'TND',
      underwritingYear: 2024,
      reference: 'CLM-1',
      inception: '2024-01-01',
      business: 'Marine',
      claimClass: 'TDS',
    };
    expect(buildClaimHeaderKey(base)).not.toBe(buildClaimHeaderKey({
      ...base,
      underwritingYear: 2025,
    }));
  });

  it.each([
    ['reinsurerId', 're-b'],
    ['occurrenceYear', 2027],
    ['currency', 'EUR'],
    ['underwritingYear', 2025],
    ['reference', 'CLM-2'],
    ['inception', '2025-01-01'],
    ['business', 'Cargo'],
    ['claimClass', 'XOL'],
  ])('creates a separate key when %s changes', (dimension, changedValue) => {
    const base = {
      reinsurerId: 're-a',
      occurrenceYear: 2026,
      currency: 'TND',
      underwritingYear: 2024,
      reference: 'CLM-1',
      inception: '2024-01-01',
      business: 'Marine',
      claimClass: 'TDS',
    };
    expect(buildClaimHeaderKey(base)).not.toBe(buildClaimHeaderKey({
      ...base,
      [dimension]: changedValue,
    }));
  });

  it('groups identical headers deterministically', () => {
    const identity = {
      reinsurerId: 're-a',
      occurrenceYear: 2026,
      currency: 'TND',
      underwritingYear: 2024,
      reference: 'CLM-1',
      inception: '2024-01-01',
      business: 'Marine',
      claimClass: 'TDS',
    };
    expect(buildClaimHeaderKey(identity)).toBe(buildClaimHeaderKey({ ...identity }));
  });

  it('does not collide when text fields contain delimiters', () => {
    const base = {
      reinsurerId: 're-a',
      occurrenceYear: 2026,
      currency: 'TND',
      underwritingYear: 2024,
      reference: 'CLM-1',
      inception: '2024-01-01',
      business: 'A:B',
      claimClass: 'C',
    };
    expect(buildClaimHeaderKey(base)).not.toBe(buildClaimHeaderKey({
      ...base,
      business: 'A',
      claimClass: 'B:C',
    }));
  });
});
