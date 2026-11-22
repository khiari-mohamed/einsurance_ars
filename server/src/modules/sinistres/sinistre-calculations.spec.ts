import {
  calculateIncrementalXolRecovery,
  calculateProportionalClaimShare,
} from './sinistre-calculations';

describe('calculateIncrementalXolRecovery', () => {
  it('applies priority and limit cumulatively across separate claim payments', () => {
    const priority = 500;
    const limit = 800;
    const first = calculateIncrementalXolRecovery(0, 1000, priority, limit);
    const second = calculateIncrementalXolRecovery(1000, 1000, priority, limit);
    const third = calculateIncrementalXolRecovery(2000, 1000, priority, limit);

    expect([first, second, third]).toEqual([500, 300, 0]);
    expect(first + second + third).toBe(800);
  });

  it('matches the client proportional claim payment figures', () => {
    const shares = [
      calculateProportionalClaimShare(951.282, 6),
      calculateProportionalClaimShare(2032.051, 6),
      calculateProportionalClaimShare(1695.294, 8),
    ];

    expect(shares).toEqual([57.077, 121.923, 135.624]);
    expect(shares[0] + shares[1]).toBe(179);
  });
});
