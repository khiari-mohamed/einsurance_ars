import {
  calculatePaymentExerciseSummary,
  calculateIncrementalXolRecovery,
  calculateProportionalClaimShare,
} from './sinistre-calculations';

describe('calculatePaymentExerciseSummary', () => {
  it('uses the selected reference year and counts later exercises in the other-exercises total', () => {
    expect(calculatePaymentExerciseSummary([
      { exercice: 2024, montant100: '100.125' },
      { exercice: 2025, montant100: '250.500' },
      { exercice: 2027, montant100: '10.375' },
    ], 2025)).toEqual({
      reglementExerciceN: 250.5,
      cumulReglementAnterieurs: 110.5,
    });
  });
});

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
