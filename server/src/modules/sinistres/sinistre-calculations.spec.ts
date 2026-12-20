import {
  calculateXolPaymentAllocations,
  calculatePaymentExerciseSummary,
  calculateIncrementalXolRecovery,
  calculateProportionalClaimShare,
} from "./sinistre-calculations";

describe("calculatePaymentExerciseSummary", () => {
  it("uses all exercises outside the selected exercise in the cumulative column", () => {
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

  it("adds an aggregate opening balance only after its recorded cutoff exercise", () => {
    expect(
      calculatePaymentExerciseSummary(
        [{ exercice: 2027, montant100: "10.000" }],
        2025,
        { montant: "20.000", jusquaExercice: 2024 },
      ),
    ).toEqual({
      reglementExerciceN: 0,
      cumulReglementAnterieurs: 30,
    });
  });

  it("marks a historical cumulative amount unavailable at or before an opening-balance cutoff", () => {
    expect(
      calculatePaymentExerciseSummary(
        [{ exercice: 2027, montant100: "10.000" }],
        2025,
        { montant: "20000.000", jusquaExercice: 2025 },
      ),
    ).toEqual({
      reglementExerciceN: 0,
      cumulReglementAnterieurs: null,
    });
  });

  it("marks an opening balance without a known cutoff as unavailable", () => {
    expect(
      calculatePaymentExerciseSummary(
        [{ exercice: 2027, montant100: "10.000" }],
        2025,
        { montant: "20000.000", jusquaExercice: null },
      ).cumulReglementAnterieurs,
    ).toBeNull();
  });
});

describe("calculateIncrementalXolRecovery", () => {
  it("allocates a partial reversal by the change in cumulative layer recovery, not pro rata", () => {
    const layer = {
      layerId: "layer-1",
      priority: "500.000",
      limit: "800.000",
      placements: [{ reassureurId: "re-1", partPct: "100.0000" }],
    };
    const rows = calculateXolPaymentAllocations(
      [
        { paymentId: "original", montant100: "1000.000" },
        { paymentId: "reversal", montant100: "-250.000" },
      ],
      [layer],
    );
    expect(rows.map((row) => row.montantPart)).toEqual(["500.000", "-250.000"]);
    expect(rows.reduce((sum, row) => sum + Number(row.montantPart), 0)).toBe(
      250,
    );
  });

  it("reverses only the remaining layer recovery after later payments consume the limit", () => {
    const rows = calculateXolPaymentAllocations(
      [
        { paymentId: "first", montant100: "1000.000" },
        { paymentId: "second", montant100: "1000.000" },
        { paymentId: "reversal", montant100: "-250.000" },
      ],
      [
        {
          layerId: "layer-1",
          priority: "500.000",
          limit: "800.000",
          placements: [{ reassureurId: "re-1", partPct: "100.0000" }],
        },
      ],
    );
    expect(rows.map((row) => row.montantPart)).toEqual([
      "500.000",
      "300.000",
      "0.000",
    ]);
  });

  it("applies successive partial reversals cumulatively", () => {
    const rows = calculateXolPaymentAllocations(
      [
        { paymentId: "original", montant100: "1000.000" },
        { paymentId: "reversal-1", montant100: "-250.000" },
        { paymentId: "reversal-2", montant100: "-250.000" },
      ],
      [
        {
          layerId: "layer-1",
          priority: "500.000",
          limit: "800.000",
          placements: [{ reassureurId: "re-1", partPct: "100.0000" }],
        },
      ],
    );
    expect(rows.map((row) => row.montantPart)).toEqual([
      "500.000",
      "-250.000",
      "-250.000",
    ]);
  });

  it("full reversal removes the full incremental recovery", () => {
    const rows = calculateXolPaymentAllocations(
      [
        { paymentId: "original", montant100: "1000.000" },
        { paymentId: "full-reversal", montant100: "-1000.000" },
      ],
      [
        {
          layerId: "layer-1",
          priority: "500.000",
          limit: "800.000",
          placements: [{ reassureurId: "re-1", partPct: "100.0000" }],
        },
      ],
    );
    expect(rows.map((row) => row.montantPart)).toEqual(["500.000", "-500.000"]);
  });

  it("keeps multiple reinsurers and multiple layers separate during reversal", () => {
    const rows = calculateXolPaymentAllocations(
      [
        { paymentId: "original", montant100: "2000.000" },
        { paymentId: "reversal", montant100: "-333.333" },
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
    expect(rows.some((row) => row.layerId === "layer-a")).toBe(true);
    expect(rows.some((row) => row.layerId === "layer-b")).toBe(true);
    expect(
      rows.find(
        (row) =>
          row.paymentId === "reversal" &&
          row.reassureurId === "shared" &&
          row.layerId === "layer-a",
      )?.montantPart,
    ).toBe("0.000");
  });

  it("handles millime rounding without floating-point drift", () => {
    const rows = calculateXolPaymentAllocations(
      [
        { paymentId: "original", montant100: "951.282" },
        { paymentId: "reversal", montant100: "-951.282" },
      ],
      [
        {
          layerId: "layer-1",
          priority: "0.000",
          limit: "100000.000",
          placements: [{ reassureurId: "re-1", partPct: "6.0000" }],
        },
      ],
    );
    expect(rows.map((row) => row.montantPart)).toEqual(["57.077", "-57.077"]);
  });

  it("allocates a proportional reversal to the claim part percentage", () => {
    const original = calculateProportionalClaimShare(951.282, 6);
    const reversal = calculateProportionalClaimShare(-951.282, 6);
    expect(original).toBe(57.077);
    expect(reversal).toBe(-57.077);
  });

  it("uses payment array order for chronological XOL reversal recalculation", () => {
    const rows = calculateXolPaymentAllocations(
      [
        { paymentId: "older", montant100: "1000.000" },
        { paymentId: "reversal", montant100: "-250.000" },
        { paymentId: "later", montant100: "1000.000" },
      ],
      [
        {
          layerId: "layer-1",
          priority: "500.000",
          limit: "800.000",
          placements: [{ reassureurId: "re-1", partPct: "100.0000" }],
        },
      ],
    );
    expect(rows.map((row) => `${row.paymentId}:${row.montantPart}`)).toEqual([
      "older:500.000",
      "reversal:-250.000",
      "later:550.000",
    ]);
  });

  it("applies priority and limit cumulatively across separate claim payments", () => {
    const priority = 500;
    const limit = 800;
    const first = calculateIncrementalXolRecovery(0, 1000, priority, limit);
    const second = calculateIncrementalXolRecovery(1000, 1000, priority, limit);
    const third = calculateIncrementalXolRecovery(2000, 1000, priority, limit);

    expect([first, second, third]).toEqual([500, 300, 0]);
    expect(first + second + third).toBe(800);
  });

  it("starts XOL layer accumulation from opening cumulative losses", () => {
    const layer = {
      layerId: "layer-opening",
      priority: "500.000",
      limit: "800.000",
      placements: [{ reassureurId: "re-1", partPct: "100.0000" }],
    };

    const aboveLimit = calculateXolPaymentAllocations(
      [{ paymentId: "new", montant100: "1000.000" }],
      [layer],
      "1000.000",
    );
    expect(aboveLimit.map((row) => row.montantPart)).toEqual(["300.000"]);

    const belowPriority = calculateXolPaymentAllocations(
      [{ paymentId: "new", montant100: "200.000" }],
      [layer],
      "400.000",
    );
    expect(belowPriority.map((row) => row.montantPart)).toEqual(["100.000"]);
  });

  it("allocates successive payments incrementally from the opening balance", () => {
    const allocations = calculateXolPaymentAllocations(
      [
        { paymentId: "first", montant100: "250.000" },
        { paymentId: "second", montant100: "500.000" },
        { paymentId: "third", montant100: "500.000" },
      ],
      [
        {
          layerId: "layer-opening-multiple",
          priority: "500.000",
          limit: "800.000",
          placements: [{ reassureurId: "re-1", partPct: "100.0000" }],
        },
      ],
      "400.000",
    );
    expect(allocations.map((row) => row.montantPart)).toEqual([
      "150.000",
      "500.000",
      "150.000",
    ]);
    expect(
      allocations.reduce((sum, row) => sum + Number(row.montantPart), 0),
    ).toBe(800);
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
