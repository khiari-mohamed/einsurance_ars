import {
  calculateXolPaymentAllocations,
  calculatePaymentExerciseSummary,
  calculateIncrementalXolRecovery,
  calculateProportionalClaimShare,
} from "./sinistre-calculations";

describe("calculatePaymentExerciseSummary", () => {
  it("uses the selected reference year and includes both prior and later exercises in the cumulative prior column", () => {
    expect(
      calculatePaymentExerciseSummary(
        [
          { exercice: 2024, montant100: "100.125" },
          { exercice: 2025, montant100: "250.500" },
          { exercice: 2027, montant100: "10.375" },
        ],
        2025,
      ),
    ).toEqual({
      reglementExerciceN: 250.5,
      cumulReglementAnterieurs: 110.5,
    });
  });
});

describe("calculateIncrementalXolRecovery", () => {
  it("applies priority and limit cumulatively across separate claim payments", () => {
    const priority = 500;
    const limit = 800;
    const first = calculateIncrementalXolRecovery(0, 1000, priority, limit);
    const second = calculateIncrementalXolRecovery(1000, 1000, priority, limit);
    const third = calculateIncrementalXolRecovery(2000, 1000, priority, limit);

    expect([first, second, third]).toEqual([500, 300, 0]);
    expect(first + second + third).toBe(800);
  });

  it("allocates payments by layer and retains shares for a reinsurer repeated across layers", () => {
    const allocations = calculateXolPaymentAllocations(
      [
        { paymentId: "p1", montant100: "1000.000" },
        { paymentId: "p2", montant100: "1000.000" },
        { paymentId: "p3", montant100: "1000.000" },
      ],
      [
        {
          layerId: "layer-a",
          priority: "500.000",
          limit: "800.000",
          placements: [
            { reassureurId: "shared", partPct: "40.0000" },
            { reassureurId: "re-a", partPct: "60.0000" },
          ],
        },
        {
          layerId: "layer-b",
          priority: "1500.000",
          limit: "1000.000",
          placements: [
            { reassureurId: "shared", partPct: "25.0000" },
            { reassureurId: "re-b", partPct: "75.0000" },
          ],
        },
      ],
    );

    expect(
      allocations
        .filter((allocation) => allocation.reassureurId === "shared")
        .map(({ paymentId, layerId, partPct, montantPart }) => ({
          paymentId,
          layerId,
          partPct,
          montantPart,
        })),
    ).toEqual([
      {
        paymentId: "p1",
        layerId: "layer-a",
        partPct: "40.0000",
        montantPart: "200.000",
      },
      {
        paymentId: "p1",
        layerId: "layer-b",
        partPct: "25.0000",
        montantPart: "0.000",
      },
      {
        paymentId: "p2",
        layerId: "layer-a",
        partPct: "40.0000",
        montantPart: "120.000",
      },
      {
        paymentId: "p2",
        layerId: "layer-b",
        partPct: "25.0000",
        montantPart: "125.000",
      },
      {
        paymentId: "p3",
        layerId: "layer-a",
        partPct: "40.0000",
        montantPart: "0.000",
      },
      {
        paymentId: "p3",
        layerId: "layer-b",
        partPct: "25.0000",
        montantPart: "125.000",
      },
    ]);
  });

  it("matches the client proportional claim payment figures", () => {
    const shares = [
      calculateProportionalClaimShare(951.282, 6),
      calculateProportionalClaimShare(2032.051, 6),
      calculateProportionalClaimShare(1695.294, 8),
    ];

    expect(shares).toEqual([57.077, 121.923, 135.624]);
    expect(shares[0] + shares[1]).toBe(179);
  });
});
