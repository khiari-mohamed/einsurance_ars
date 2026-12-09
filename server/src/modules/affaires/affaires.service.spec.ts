import { AffaireStatut, AffaireType, ReassuranceType } from '@prisma/client';
import { AffairesService } from './affaires.service';

describe('AffairesService.update', () => {
  it('calculates facultative aggregates from the locked current terms', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      affaire: {
        findUnique: jest.fn().mockResolvedValue({
          statut: AffaireStatut.EN_COTATION,
          isActive: true,
        }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'affaire-fac',
          type: AffaireType.FACULTATIVE,
          statut: AffaireStatut.EN_COTATION,
          reassureurs: [],
          facultativeData: {
            id: 'fac-1',
            reassuranceType: ReassuranceType.PROPORTIONNEL,
            prime100Pct: '400.000',
            tauxCession: '25.0000',
            tauxCommissionCedante: '10.0000',
          },
          traiteData: null,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const service = Object.create(AffairesService.prototype) as any;
    service.prisma = {
      $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
      auditLog: { create: jest.fn() },
    };
    service.recalculateCommissions = jest.fn();
    service.findOne = jest.fn().mockResolvedValue({ id: 'affaire-fac' });

    await service.update('affaire-fac', {
      facultativeData: { prime100Pct: 200 },
    }, 'user-1');

    expect(tx.affaire.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          facultativeData: {
            update: expect.objectContaining({
              primeCedee: 50,
              commissionCedante: 5,
            }),
          },
        }),
      }),
    );
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.affaire.findUniqueOrThrow.mock.invocationCallOrder[0],
    );
  });

  it('rejects mixed treaty header and section placements before persisting', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      affaire: {
        findUnique: jest.fn().mockResolvedValue({
          statut: AffaireStatut.EN_COTATION,
          isActive: true,
        }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'affaire-1',
          type: AffaireType.TRAITE,
          statut: AffaireStatut.EN_COTATION,
          reassureurs: [{ reassureurId: 'reassureur-header', partPct: '50' }],
          facultativeData: null,
          traiteData: {
            reassuranceType: ReassuranceType.PROPORTIONNEL,
            sections: [],
          },
        }),
      },
    };
    const service = Object.create(AffairesService.prototype) as any;
    service.prisma = {
      $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
    };

    await expect(
      service.update('affaire-1', {
        traiteData: {
          sections: [{ placements: [{ reassureurId: 'reassureur-section', partPct: 50 }] }],
        },
      }, 'user-1'),
    ).rejects.toThrow('ne peut pas mélanger');
  });
});

describe('AffairesService.recalculateTreatyDistribution', () => {
  it('persists zero distribution values when the forecast premium is zero', async () => {
    const calculateTreatyDistribution = jest.fn().mockReturnValue([{
      reassureurId: 'reassureur-1',
      primeBrute: 0,
      commissionCedante: 0,
      primeNetteCedante: 0,
      commissionArs: 0,
      primeNetteReassureur: 0,
    }]);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = {
      affaire: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'affaire-1',
          type: AffaireType.TRAITE,
          traiteData: {
            reassuranceType: ReassuranceType.PROPORTIONNEL,
            primePrevisionnelle: '0.000',
            tauxCommissionCedante: '10.0000',
          },
          reassureurs: [{
            reassureurId: 'reassureur-1',
            partPct: '100.0000',
            tauxCommissionCedante: null,
            commissionMode: 'CALCULABLE',
            tauxCommissionArs: '5.0000',
            commissionForfait: null,
          }],
        }),
      },
      affaireReassureur: { updateMany },
    };
    const service = Object.create(AffairesService.prototype) as any;
    service.treatyCalc = { calculateTreatyDistribution };

    await service.recalculateTreatyDistribution('affaire-1', tx);

    expect(calculateTreatyDistribution).toHaveBeenCalledWith(expect.objectContaining({
      primeCede: 0,
    }));
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        primeBrute: 0,
        commissionCedante: 0,
        primeNetteCedante: 0,
        commissionArs: 0,
        primeNetteReassureur: 0,
      }),
    }));
  });
});
