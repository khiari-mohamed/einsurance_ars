import {
  AffaireStatut,
  ReassuranceType,
  TraiteLiquidationStatut,
} from '@prisma/client';
import { TraitesService } from './traites.service';

describe('TraitesService.update', () => {
  function makeService(traite: Record<string, unknown>) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
      affaire: {
        findUnique: jest.fn().mockResolvedValue({
          statut: AffaireStatut.EN_COTATION,
          isActive: true,
        }),
      },
      traiteAffaire: {
        findUniqueOrThrow: jest.fn().mockResolvedValue(traite),
        update: jest.fn(),
      },
      pmdInstalment: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const service = Object.create(TraitesService.prototype) as any;
    service.prisma = {
      $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
    };
    return { service, tx };
  }

  it('rejects mixed treaty header and section placements before persistence', async () => {
    const { service, tx } = makeService({
      id: 'traite-1',
      affaire: { reassureurs: [{ reassureurId: 'header-1' }] },
      reassuranceType: ReassuranceType.PROPORTIONNEL,
      dateEffet: new Date('2026-01-01T00:00:00.000Z'),
      dateEcheance: new Date('2026-12-31T00:00:00.000Z'),
      sections: [],
    });

    await expect(
      service.update('affaire-1', {
        sections: [{ placements: [{ reassureurId: 'section-1', partPct: 50 }] }],
      }),
    ).rejects.toThrow('ne peut pas mélanger');
    expect(tx.traiteAffaire.update).not.toHaveBeenCalled();
  });

  it('validates date order against the locked treaty dates', async () => {
    const { service, tx } = makeService({
      id: 'traite-1',
      affaire: { reassureurs: [] },
      reassuranceType: ReassuranceType.PROPORTIONNEL,
      dateEffet: new Date('2026-01-01T00:00:00.000Z'),
      dateEcheance: new Date('2026-12-31T00:00:00.000Z'),
      sections: [],
    });

    await expect(
      service.update('affaire-1', { dateEffet: '2027-01-01' }),
    ).rejects.toThrow();
    expect(tx.traiteAffaire.update).not.toHaveBeenCalled();
  });

  it('rejects a PMD change when the persisted schedule no longer matches', async () => {
    const { service, tx } = makeService({
      id: 'traite-1',
      pmd: '100.000',
      affaire: { reassureurs: [] },
      reassuranceType: ReassuranceType.PROPORTIONNEL,
      dateEffet: new Date('2026-01-01T00:00:00.000Z'),
      dateEcheance: new Date('2026-12-31T00:00:00.000Z'),
      sections: [],
    });
    tx.pmdInstalment.findMany.mockResolvedValue([
      { montant: '50.000' },
      { montant: '50.000' },
    ]);

    await expect(
      service.update('affaire-1', { pmd: 120 }),
    ).rejects.toThrow('doit être égal au PMD');
    expect(tx.traiteAffaire.update).not.toHaveBeenCalled();
  });

  it('allows a PMD change when no persisted schedule exists', async () => {
    const { service, tx } = makeService({
      id: 'traite-1',
      pmd: '100.000',
      affaire: { reassureurs: [] },
      reassuranceType: ReassuranceType.PROPORTIONNEL,
      dateEffet: new Date('2026-01-01T00:00:00.000Z'),
      dateEcheance: new Date('2026-12-31T00:00:00.000Z'),
      sections: [],
    });
    tx.pmdInstalment.findMany.mockResolvedValue([]);

    await expect(service.update('affaire-1', { pmd: 120 })).resolves.toBeDefined();
    expect(tx.traiteAffaire.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ pmd: 120 }) }),
    );
  });

  it('allows a PMD change when the persisted schedule still matches', async () => {
    const { service, tx } = makeService({
      id: 'traite-1',
      pmd: '100.000',
      affaire: { reassureurs: [] },
      reassuranceType: ReassuranceType.PROPORTIONNEL,
      dateEffet: new Date('2026-01-01T00:00:00.000Z'),
      dateEcheance: new Date('2026-12-31T00:00:00.000Z'),
      sections: [],
    });
    tx.pmdInstalment.findMany.mockResolvedValue([
      { montant: '60.000' },
      { montant: '60.000' },
    ]);

    await expect(service.update('affaire-1', { pmd: 120 })).resolves.toBeDefined();
    expect(tx.traiteAffaire.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ pmd: 120 }) }),
    );
  });

  it('allows a PMD change with a matching replacement schedule', async () => {
    const initial = {
      id: 'traite-1',
      pmd: '100.000',
      affaire: { reassureurs: [] },
      reassuranceType: ReassuranceType.PROPORTIONNEL,
      dateEffet: new Date('2026-01-01T00:00:00.000Z'),
      dateEcheance: new Date('2026-12-31T00:00:00.000Z'),
      sections: [],
    };
    const { service, tx } = makeService(initial);
    tx.traiteAffaire.findUniqueOrThrow
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({ pmd: '120.000' })
      .mockResolvedValueOnce(initial);

    await expect(
      service.update('affaire-1', {
        pmd: 120,
        pmdInstalments: [
          { numeroTranche: 1, dateEcheance: '2026-04-01', montant: 60 },
          { numeroTranche: 2, dateEcheance: '2026-10-01', montant: 60 },
        ],
      }),
    ).resolves.toBeDefined();
    expect(tx.pmdInstalment.deleteMany).toHaveBeenCalled();
    expect(tx.pmdInstalment.createMany).toHaveBeenCalled();
  });
});

describe('TraitesService.getRenewalsAlert', () => {
  afterEach(() => jest.useRealTimers());
  it('includes today and the last calendar day in the window', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2024-02-28T12:30:00.000Z'));
    const findMany = jest.fn().mockResolvedValue([]);
    const service = Object.create(TraitesService.prototype) as any;
    service.prisma = { traiteAffaire: { findMany } };
    await service.getRenewalsAlert(2);
    expect(findMany.mock.calls[0][0].where.dateEcheance).toEqual({
      gte: new Date('2024-02-28T00:00:00.000Z'),
      lte: new Date('2024-03-01T00:00:00.000Z'),
    });
  });

  it('uses the Tunisia calendar year across UTC year-end for renewal reminders', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T23:30:00.000Z'));
    const findMany = jest.fn().mockResolvedValue([{
      id: 'traite-1',
      dernierRappelRenouvellementAnnee: 2026,
      dateEcheance: new Date('2027-01-01T00:00:00.000Z'),
      affaire: {
        id: 'affaire-1',
        numero: 'TRAITE-001',
        cedante: { raisonSociale: 'Cédante' },
      },
    }]);
    const updateMany = jest.fn().mockResolvedValue({});
    const createTask = jest.fn().mockResolvedValue({});
    const service = Object.create(TraitesService.prototype) as any;
    service.prisma = {
      traiteAffaire: { findMany, updateMany },
      workflowTask: { create: createTask },
      $transaction: jest.fn((operations: Promise<unknown>[]) => Promise.all(operations)),
    };
    service.logger = { log: jest.fn() };

    await service.getRenewalsAlert(0);

    expect(findMany.mock.calls[0][0].where.dateEcheance).toEqual({
      gte: new Date('2027-01-01T00:00:00.000Z'),
      lte: new Date('2027-01-01T00:00:00.000Z'),
    });
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { dernierRappelRenouvellementAnnee: 2027 },
    }));
    expect(createTask).toHaveBeenCalled();
  });

});

describe('TraitesService.persistLiquidation', () => {
  it('defaults omitted REC values to zero in the calculation and stored row', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'liquidation-1' });
    const calculateLiquidation = jest.fn().mockReturnValue({
      totalDebit: 0,
      totalCredit: 0,
      soldeNet: 0,
      soldeDirection: 'EQUILIBRE',
      lines: [],
    });
    const service = Object.create(TraitesService.prototype) as any;
    service.findOne = jest.fn().mockResolvedValue({ id: 'traite-1' });
    service.calculator = { calculateLiquidation };
    service.prisma = { traiteLiquidation: { create } };
    const input = {
      primesCedees: 0,
      participationsBenefRecues: 0,
      interetsSurDepots: 0,
      sinistresPayes: 0,
      reservesConstituees: 0,
      reservesLibereesAnterieur: 0,
      commissionCedante: 0,
      commissionLiquidationArs: 0,
      courtage: 0,
      taxes: 0,
      pmdDeductible: 0,
      periodeDebut: '2026-01-01',
      periodeFin: '2026-03-31',
    };

    await service.persistLiquidation('affaire-1', input, 'user-1');

    expect(calculateLiquidation).toHaveBeenCalledWith(input);
    expect(create.mock.calls[0][0].data).toMatchObject({
      traiteId: 'traite-1',
      recConstitues: 0,
      recLiberes: 0,
    });
  });
});

describe('TraitesService.calculateDistribution', () => {
  it('uses the locked stored premium, including zero, and persists the resulting values', async () => {
    const distribution = [{
      reassureurId: 'reassureur-1',
      primeBrute: 0,
      commissionCedante: 0,
      primeNetteCedante: 0,
      commissionArs: 0,
      primeNetteReassureur: 0,
    }];
    const calculateTreatyDistribution = jest.fn().mockReturnValue(distribution);
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
      affaire: {
        findUnique: jest.fn().mockResolvedValue({
          statut: AffaireStatut.EN_COTATION,
          isActive: true,
        }),
      },
      traiteAffaire: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          primePrevisionnelle: '0.000',
          tauxCommissionCedante: '10.0000',
          affaire: {
            reassureurs: [{
              reassureurId: 'reassureur-1',
              partPct: '100.0000',
              tauxCommissionCedante: null,
              commissionMode: 'CALCULABLE',
              tauxCommissionArs: '5.0000',
              commissionForfait: null,
            }],
          },
        }),
      },
      affaireReassureur: { updateMany },
    };
    const service = Object.create(TraitesService.prototype) as any;
    service.prisma = {
      $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
    };
    service.calculator = { calculateTreatyDistribution };
    service.logger = { log: jest.fn() };

    await expect(service.calculateDistribution('affaire-1')).resolves.toEqual(distribution);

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

describe('TraitesService.validateLiquidation', () => {
  it.each([
    'participationsBenefRecues',
    'recConstitues',
    'recLiberes',
  ])('blocks validation when provisional field %s is nonzero', async (field) => {
    const update = jest.fn();
    const liquidation = {
      id: 'liquidation-1',
      traiteId: 'traite-1',
      statut: TraiteLiquidationStatut.SIMULATION,
      participationsBenefRecues: 0,
      recConstitues: 0,
      recLiberes: 0,
      [field]: '1.000',
    };
    const service = Object.create(TraitesService.prototype) as any;
    service.prisma = {
      traiteAffaire: {
        findUnique: jest.fn().mockResolvedValue({ id: 'traite-1' }),
      },
      traiteLiquidation: {
        findFirst: jest.fn().mockResolvedValue(liquidation),
        update,
      },
    };

    await expect(
      service.validateLiquidation('affaire-1', 'liquidation-1', 'user-1'),
    ).rejects.toThrow('attend la confirmation d\'ARS');
    expect(update).not.toHaveBeenCalled();
  });

  it('allows validation when provisional accounting fields are zero', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'liquidation-1' });
    const service = Object.create(TraitesService.prototype) as any;
    service.prisma = {
      traiteAffaire: {
        findUnique: jest.fn().mockResolvedValue({ id: 'traite-1' }),
      },
      traiteLiquidation: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'liquidation-1',
          traiteId: 'traite-1',
          statut: TraiteLiquidationStatut.SIMULATION,
          participationsBenefRecues: '0.000',
          recConstitues: '0.000',
          recLiberes: '0.000',
        }),
        update,
      },
    };

    await expect(
      service.validateLiquidation('affaire-1', 'liquidation-1', 'user-1'),
    ).resolves.toEqual({ id: 'liquidation-1' });
    expect(update).toHaveBeenCalled();
  });
});
