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

  it('splits the XOL fixture into dated instalments and applies the line order shares', () => {
    const dates = ['2024-01-01', '2024-07-01'];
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
});
