import { CommissionMode } from '@prisma/client';
import { CommissionCalculatorService } from './commission-calculator.service';

describe('CommissionCalculatorService client fixtures', () => {
  const calculator = new CommissionCalculatorService();

  it('matches the LANDOR reinsurer bordereau deduction and net', () => {
    const [result] = calculator.calculate({
      prime100Pct: 183145.92,
      reassureurs: [{
        reassureurId: 'aveni-re',
        partPct: 10,
        commissionMode: CommissionMode.CALCULABLE,
        tauxCommissionCedante: 30,
        tauxCommissionArs: 7.5,
      }],
    });

    expect(result.primeBrute).toBe(18314.592);
    expect(result.commissionCedante + result.commissionArs).toBe(6867.972);
    expect(result.primeNetteReassureur).toBe(11446.62);
  });

  it('matches the GAT reinsurer and RE4 net-premium fixtures', () => {
    const [gat] = calculator.calculate({
      prime100Pct: 532.12,
      reassureurs: [{
        reassureurId: 'gat',
        partPct: 12,
        commissionMode: CommissionMode.CALCULABLE,
        tauxCommissionCedante: 30,
        tauxCommissionArs: 5,
      }],
    });
    const [re4] = calculator.calculate({
      prime100Pct: 569335.494,
      reassureurs: [{
        reassureurId: 're4',
        partPct: 3,
        commissionMode: CommissionMode.CALCULABLE,
        tauxCommissionCedante: 30,
        tauxCommissionArs: 5,
      }],
    });

    expect(gat.primeBrute).toBe(63.854);
    expect(gat.commissionCedante + gat.commissionArs).toBe(22.349);
    expect(gat.primeNetteReassureur).toBe(41.505);
    expect(re4.primeNetteReassureur).toBe(11102.042);
  });

  it("uses one global premium 100% with each reinsurer's cedante commission rate", () => {
    const results = calculator.calculate({
      prime100Pct: 1000,
      reassureurs: [
        {
          reassureurId: 'reinsurer-30',
          partPct: 10,
          commissionMode: CommissionMode.CALCULABLE,
          tauxCommissionCedante: 30,
          tauxCommissionArs: 5,
        },
        {
          reassureurId: 'reinsurer-35',
          partPct: 15,
          commissionMode: CommissionMode.CALCULABLE,
          tauxCommissionCedante: 35,
          tauxCommissionArs: 5,
        },
      ],
    });

    expect(results.map((result) => result.primeBrute)).toEqual([100, 150]);
    expect(results.map((result) => result.commissionCedante)).toEqual([30, 52.5]);
  });

  it('rejects fixed brokerage above the facultative reinsurer gross premium', () => {
    expect(() => calculator.calculate({
      prime100Pct: 100,
      reassureurs: [{
        reassureurId: 'reinsurer-1',
        partPct: 10,
        commissionMode: CommissionMode.FORFAITAIRE,
        commissionForfait: 10.001,
      }],
    })).toThrow('Les commissions dépassent la prime brute');
  });

  it('splits the XOL fixture into equally weighted dated instalments when no rates are supplied', () => {
    const dates = [
      { dateEcheance: '2024-01-01' },
      { dateEcheance: '2024-07-01' },
    ];
    const cargo = calculator.calculateNonProportionalPlacement(112000 * 3 / 100, {
      partPct: 100,
      tauxCommissionCedante: 5,
      tauxCommissionArs: 5,
    }, dates);
    const hull = calculator.calculateNonProportionalPlacement(8800 * 2 / 100, {
      partPct: 100,
      tauxCommissionCedante: 5,
      tauxCommissionArs: 5,
    }, dates);

    expect(cargo.installments[1].primeNette + hull.installments[1].primeNette).toBe(1591.2);
  });

  it('rejects an XOL premium calculation without a positive PMD', () => {
    expect(() => calculator.calculateNonProportionalLine({
      priorite: 500,
      pmd: 0,
      portee: 1000,
      epi: 10000,
      tauxPrime: 5,
    })).toThrow('Un PMD positif est obligatoire pour chaque couche XOL');
  });

  it('uses EPI × premium rate or the agreed annual amount, never PMD as an annual-premium fallback', () => {
    expect(calculator.nonProportionalPremiumBase({
      pmd: 125,
      epi: 2500,
      tauxPrime: 10,
      primeAnnuelle: null,
    })).toBe(250);
    expect(calculator.nonProportionalPremiumBase({
      pmd: 125,
      epi: null,
      tauxPrime: null,
      primeAnnuelle: 190,
    })).toBe(190);
    expect(() => calculator.nonProportionalPremiumBase({
      pmd: 125,
      epi: null,
      tauxPrime: null,
      primeAnnuelle: null,
    })).toThrow('le PMD ne remplace pas la prime annuelle');
  });

  it('uses manual brokerage and applies supplied installment rates and numbers', () => {
    const result = calculator.calculateNonProportionalPlacement(
      1000,
      {
        partPct: 50,
        tauxCommissionCedante: 10,
        commissionMode: CommissionMode.FORFAITAIRE,
        commissionForfait: 20,
      },
      [
        { dateEcheance: '2026-03-01', numeroTranche: 2, tauxTranche: 60 },
        { dateEcheance: '2026-06-01', numeroTranche: 7, tauxTranche: 40 },
      ],
    );

    expect(result).toMatchObject({
      primePourOrdre: 500,
      commissionCedante: 50,
      commissionArs: 20,
      primeNette: 430,
      installments: [
        { numeroTranche: 2, primeBrute: 300, commissionCedante: 30, commissionArs: 12, primeNette: 258 },
        { numeroTranche: 7, primeBrute: 200, commissionCedante: 20, commissionArs: 8, primeNette: 172 },
      ],
    });
  });

  it('treats null installment rates as absent and allocates equally', () => {
    const result = calculator.calculateNonProportionalPlacement(
      100,
      { partPct: 100 },
      [
        { dateEcheance: '2026-03-01', tauxTranche: null },
        { dateEcheance: '2026-06-01', tauxTranche: null },
      ],
    );
    expect(result.installments.map((item) => item.primeBrute)).toEqual([50, 50]);
  });
});
