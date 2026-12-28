import { requireHistoricalParticipationSnapshot } from './claim-participation.util';

describe('historical claim participation snapshot', () => {
  it('rejects a payment without a persisted snapshot', () => {
    expect(() => requireHistoricalParticipationSnapshot('pay-1', [])).toThrow(/aucune participation historique/);
  });

  it('accepts a complete snapshot and preserves its explicit values', () => {
    const snapshot = [{
      reassureurId: 'rea-1',
      layerId: null,
      partPct: '40.0000',
      montantPart: '100.000',
      reassureur: { code: 'REA' },
    }];
    expect(requireHistoricalParticipationSnapshot('pay-1', snapshot)).toBe(snapshot);
  });

  it('rejects incomplete snapshot fields instead of falling back', () => {
    expect(() => requireHistoricalParticipationSnapshot('pay-1', [{
      reassureurId: 'rea-1',
      layerId: null,
      partPct: null,
      montantPart: '100.000',
      reassureur: { code: 'REA' },
    }])).toThrow(/participation historique incomplète/);
  });
});
