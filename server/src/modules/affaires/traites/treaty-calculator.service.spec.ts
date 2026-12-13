import { CommissionMode, Periodicite } from "@prisma/client";
import { TreatyCalculatorService } from "./treaty-calculator.service";

describe("TreatyCalculatorService", () => {
  const calculator = new TreatyCalculatorService();

  it("rejects fixed brokerage above the premium allocated after cedante commission", () => {
    expect(() =>
      calculator.calculateTreatyDistribution({
        primeCede: 100,
        tauxCommissionCedante: 10,
        reassureurs: [
          {
            reassureurId: "reinsurer-1",
            partPct: 10,
            commissionMode: CommissionMode.FORFAITAIRE,
            tauxCommissionArs: 0,
            commissionForfait: 10.001,
          },
        ],
      }),
    ).toThrow("Le courtage dépasse la prime attribuée au réassureur");
  });

  it("allows fixed brokerage equal to the allocated premium without a negative net", () => {
    const [result] = calculator.calculateTreatyDistribution({
      primeCede: 100,
      reassureurs: [
        {
          reassureurId: "reinsurer-1",
          partPct: 10,
          commissionMode: CommissionMode.FORFAITAIRE,
          tauxCommissionArs: 0,
          commissionForfait: 10,
        },
      ],
    });

    expect(result.primeNetteReassureur).toBe(0);
  });

  it("calculates cedante and ARS commissions from gross allocated ceded premium", () => {
    const [result] = calculator.calculateTreatyDistribution({
      primeCede: 100,
      tauxCommissionCedante: 10,
      reassureurs: [
        {
          reassureurId: "reinsurer-1",
          partPct: 50,
          commissionMode: CommissionMode.CALCULABLE,
          tauxCommissionArs: 5,
        },
      ],
    });

    expect(result).toEqual({
      reassureurId: "reinsurer-1",
      primeBrute: 50,
      commissionCedante: 5,
      primeNetteCedante: 45,
      commissionArs: 2.5,
      primeNetteReassureur: 42.5,
    });
  });

  it("currently places participations bénéficiaires on the provisional debit side", () => {
    const result = calculator.calculateLiquidation({
      primesCedees: 0,
      participationsBenefRecues: 100,
      interetsSurDepots: 0,
      sinistresPayes: 0,
      reservesConstituees: 0,
      reservesLibereesAnterieur: 0,
      commissionCedante: 0,
      commissionLiquidationArs: 0,
      courtage: 0,
      taxes: 0,
      pmdDeductible: 0,
    });

    expect(result.lines).toContainEqual({
      libelle: "Participations bénéficiaires reçues",
      debit: 100,
      credit: 0,
    });
    expect(result.totalDebit).toBe(100);
    expect(result.totalCredit).toBe(0);
    expect(result.soldeNet).toBe(-100);
  });

  it("currently places REC constitutions and releases on provisional statement sides", () => {
    const result = calculator.calculateLiquidation({
      primesCedees: 0,
      participationsBenefRecues: 0,
      interetsSurDepots: 0,
      sinistresPayes: 0,
      recConstitues: 30,
      recLiberes: 20,
      reservesConstituees: 0,
      reservesLibereesAnterieur: 0,
      commissionCedante: 0,
      commissionLiquidationArs: 0,
      courtage: 0,
      taxes: 0,
      pmdDeductible: 0,
    });

    expect(result.lines).toContainEqual({
      libelle: "REC constituées",
      debit: 30,
      credit: 0,
    });
    expect(result.lines).toContainEqual({
      libelle: "REC libérées",
      debit: 0,
      credit: 20,
    });
    expect(result.totalDebit).toBe(30);
    expect(result.totalCredit).toBe(20);
    expect(result.soldeNet).toBe(-10);
  });

  it("calculates signed liquidation values without dropping negative lines", () => {
    const result = calculator.calculateLiquidation({
      primesCedees: -59.772,
      participationsBenefRecues: 0,
      interetsSurDepots: 0.232,
      sinistresPayes: 126.784,
      reservesConstituees: 0,
      reservesLibereesAnterieur: 11.59,
      commissionCedante: -23.909,
      commissionLiquidationArs: 0,
      courtage: -1.494,
      taxes: 0.046,
      pmdDeductible: 0,
    });

    expect(result.totalDebit).toBe(101.427);
    expect(result.totalCredit).toBe(-47.95);
    expect(result.soldeNet).toBe(-149.377);
  });
});

describe("PMD instalment generation", () => {
  const calculator = new TreatyCalculatorService();
  // Values in the generated schedule are represented in millimes.
  it("preserves the total when quarterly instalments do not divide evenly", () => {
    const items = calculator.generatePmdInstalments(
      1,
      "TRIMESTRIELLE" as any,
      new Date("2024-01-01T00:00:00Z"),
    );
    expect(items.map((item) => item.montantBrut)).toEqual([
      0.25, 0.25, 0.25, 0.25,
    ]);
    const uneven = calculator.generatePmdInstalments(
      1.001,
      "TRIMESTRIELLE" as any,
      new Date("2024-01-01T00:00:00Z"),
    );
    expect(uneven.map((item) => Math.round(item.montantBrut * 1000))).toEqual([
      251, 250, 250, 250,
    ]);
  });

  it("does not create negative instalments for very small amounts", () => {
    const items = calculator.generatePmdInstalments(
      0.002,
      "TRIMESTRIELLE" as any,
      new Date("2024-01-01T00:00:00Z"),
    );
    expect(items.map((item) => Math.round(item.montantBrut * 1000))).toEqual([
      1, 1, 0, 0,
    ]);
  });

  it("keeps dates at UTC midnight over a daylight-saving boundary", () => {
    const items = calculator.generatePmdInstalments(
      1,
      "TRIMESTRIELLE" as any,
      new Date("2024-01-01T00:00:00Z"),
    );
    expect(items.map((item) => item.dateEcheance.toISOString())).toEqual([
      "2024-01-01T00:00:00.000Z",
      "2024-04-01T00:00:00.000Z",
      "2024-07-01T00:00:00.000Z",
      "2024-10-01T00:00:00.000Z",
    ]);
  });

  it("clamps month-end PMD dates instead of overflowing into the next month", () => {
    const items = calculator.generatePmdInstalments(
      4,
      Periodicite.TRIMESTRIELLE,
      new Date("2024-01-31T00:00:00.000Z"),
    );

    expect(items.map((item) => item.dateEcheance.toISOString())).toEqual([
      "2024-01-31T00:00:00.000Z",
      "2024-04-30T00:00:00.000Z",
      "2024-07-31T00:00:00.000Z",
      "2024-10-31T00:00:00.000Z",
    ]);
  });

  it("rejects unsupported runtime periodicity instead of silently using quarterly", () => {
    expect(() =>
      calculator.generatePmdInstalments(
        4,
        "MENSUELLE" as Periodicite,
        new Date("2024-01-01T00:00:00.000Z"),
      ),
    ).toThrow("Périodicité non prise en charge");
  });
});
