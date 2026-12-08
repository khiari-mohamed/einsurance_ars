import { CommissionMode } from '@prisma/client';
import { TreatyCalculatorService } from './treaty-calculator.service';

describe('TreatyCalculatorService', () => {
  const calculator = new TreatyCalculatorService();

  it('rejects fixed brokerage above the premium allocated after cedante commission', () => {
    expect(() => calculator.calculateTreatyDistribution({
      primeNetteCedante: 100,
      reassureurs: [{
        reassureurId: 'reinsurer-1',
        partPct: 10,
        commissionMode: CommissionMode.FORFAITAIRE,
        tauxCommissionArs: 0,
        commissionForfait: 10.001,
      }],
    })).toThrow('Le courtage dépasse la prime attribuée au réassureur');
  });

  it('allows fixed brokerage equal to the allocated premium without a negative net', () => {
    const [result] = calculator.calculateTreatyDistribution({
      primeNetteCedante: 100,
      reassureurs: [{
        reassureurId: 'reinsurer-1',
        partPct: 10,
        commissionMode: CommissionMode.FORFAITAIRE,
        tauxCommissionArs: 0,
        commissionForfait: 10,
      }],
    });

    expect(result.primeNetteReassureur).toBe(0);
  });
});
