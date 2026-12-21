import { AccountingEngineService } from './accounting-engine.service';
import { toTndMillimes } from './journal-integrity.util';

const engine = () => new AccountingEngineService({} as never, {} as never, {} as never, {} as never, {} as never) as any;
const cash = (montantTnd: string, currency = 'USD', taux = '3.100000', montant = '1000.000') =>
  engine().cashAmounts({ currency, montant, montantTnd, tauxReglement: taux }, 'le reçu');

describe('V3 FX reconciliation', () => {
  it('accepts an exact TND equivalent (USD and EUR)', () => {
    expect(cash('3100.000').tnd).toBe(3100000n);
    expect(cash('3400.500', 'EUR', '3.400500').tnd).toBe(3400500n);
  });
  it('rejects an inconsistent amount, down to one millime', () => {
    expect(() => cash('3500.000')).toThrow('incohérent');
    expect(() => cash('3100.001')).toThrow('incohérent');
  });
  it('rounds half a millime away from zero and stays exact on large values', () => {
    expect(toTndMillimes(1n, '0.500000')).toBe(1n);
    expect(toTndMillimes(999999999999n, '3.123456')).toBe(3123455999997n);
  });
  it('rejects a TND movement whose TND amount differs', () => {
    expect(() => cash('999.999', 'TND', '1', '1000.000')).toThrow('diffère');
  });
});

const COMPONENTS = [
  'commissionCedante', 'commissionLiquidationArs', 'sinistresPayes', 'recConstitues', 'recLiberes',
  'reservesConstituees', 'reservesLibereesAnterieur', 'participationsBenefRecues', 'interetsSurDepots',
  'courtage', 'taxes', 'pmdDeductible',
];

function liquidationService(overrides: Record<string, string>) {
  const liquidation = {
    statut: 'VALIDEE', soldeDirection: 'CEDANTE_DOIT', soldeNet: '100.000', primesCedees: '100.000',
    periodeDebut: new Date('2026-01-01'),
    ...Object.fromEntries(COMPONENTS.map((c) => [c, '0.000'])),
    ...overrides,
    traite: { affaire: { numero: 'AFF-1', reassureurs: [] }, sections: [] },
  };
  return new AccountingEngineService(
    { traiteLiquidation: { findUniqueOrThrow: async () => liquidation } } as never,
    {} as never, {} as never, {} as never, {} as never,
  );
}

describe('V3 treaty liquidation fails closed', () => {
  for (const component of COMPONENTS) {
    for (const value of ['5.000', '-5.000']) {
      it(`blocks ${component} = ${value}`, async () => {
        await expect(liquidationService({ [component]: value }).generateForTraiteLiquidation('l')).rejects.toThrow('sans compte comptable confirmé');
      });
    }
  }
  it('blocks a balance that is not the ceded premium', async () => {
    await expect(liquidationService({ primesCedees: '90.000' }).generateForTraiteLiquidation('l')).rejects.toThrow('ne correspond pas aux primes cédées');
  });
  it('lets all-zero components through to the placement check', async () => {
    await expect(liquidationService({}).generateForTraiteLiquidation('l')).rejects.toThrow('Aucun placement');
  });
});
