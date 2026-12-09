import { CommissionMode } from "@prisma/client";
import { CommissionCalculatorService } from "./commission-calculator.service";

describe("CDC calculation examples", () => {
  const commissionCalculator = new CommissionCalculatorService();

  it("matches the five visible rows of the CDC p.10 facultative table", () => {
    const reinsurers = [
      { reassureurId: "CICA RE", partPct: 8 },
      { reassureurId: "SEN RE", partPct: 3 },
      { reassureurId: "NCA RE", partPct: 3 },
      { reassureurId: "GHANA RE", partPct: 3 },
    ];
    const results = commissionCalculator.calculate({
      prime100Pct: 47705.565,
      tauxCommissionCedante: 32.5,
      reassureurs: reinsurers.map((reassureur) => ({
        ...reassureur,
        commissionMode: CommissionMode.CALCULABLE,
        tauxCommissionArs: 4,
      })),
    });

    expect(
      results.map((result) => [
        result.primeBrute,
        result.commissionCedante,
        result.commissionArs,
        result.primeNetteCedante,
        result.primeNetteReassureur,
      ]),
    ).toEqual([
      [3816.445, 1240.345, 152.658, 2576.101, 2423.443],
      [1431.167, 465.129, 57.247, 966.038, 908.791],
      [1431.167, 465.129, 57.247, 966.038, 908.791],
      [1431.167, 465.129, 57.247, 966.038, 908.791],
    ]);
    expect(results.reduce((sum, result) => sum + result.primeBrute, 0)).toBe(
      8109.946,
    );
    expect(
      results.reduce((sum, result) => sum + result.commissionCedante, 0),
    ).toBe(2635.732);
    expect(results.reduce((sum, result) => sum + result.commissionArs, 0)).toBe(
      324.399,
    );
  });

  it("matches the CDC p.17 debit-note and reinsurer-bordereau gross and net amounts", () => {
    const [debitNote] = commissionCalculator.calculate({
      prime100Pct: 532.12,
      reassureurs: [
        {
          reassureurId: "CEDANTE",
          partPct: 40,
          commissionMode: CommissionMode.CALCULABLE,
          tauxCommissionCedante: 30,
          tauxCommissionArs: 0,
        },
      ],
    });
    const [reinsurerBordereau] = commissionCalculator.calculate({
      prime100Pct: 532.12,
      reassureurs: [
        {
          reassureurId: "CONTINENTAL RE",
          partPct: 12,
          commissionMode: CommissionMode.CALCULABLE,
          tauxCommissionCedante: 0,
          tauxCommissionArs: 35,
        },
      ],
    });

    expect(debitNote.primeBrute).toBe(212.848);
    expect(debitNote.commissionCedante).toBe(63.854);
    expect(debitNote.primeNetteCedante).toBe(148.994);
    expect(reinsurerBordereau.primeBrute).toBe(63.854);
    expect(reinsurerBordereau.primeNetteReassureur).toBe(41.505);
  });

  it("matches the CDC p.21 XOL annual premium and second-installment net", () => {
    const cargoPremium = (112000 * 3) / 100;
    const hullPremium = (8800 * 2) / 100;
    expect([cargoPremium, hullPremium]).toEqual([3360, 176]);

    const dates = [
      { dateEcheance: "2014-04-01" },
      { dateEcheance: "2014-10-01" },
    ];
    const cargo = commissionCalculator.calculateNonProportionalPlacement(
      cargoPremium,
      { partPct: 100, tauxCommissionCedante: 5, tauxCommissionArs: 5 },
      dates,
    );
    const hull = commissionCalculator.calculateNonProportionalPlacement(
      hullPremium,
      { partPct: 100, tauxCommissionCedante: 5, tauxCommissionArs: 5 },
      dates,
    );

    expect(
      cargo.installments[1].primeBrute + hull.installments[1].primeBrute,
    ).toBe(1768);
    expect(
      cargo.installments[1].primeNette + hull.installments[1].primeNette,
    ).toBe(1591.2);
  });
});
