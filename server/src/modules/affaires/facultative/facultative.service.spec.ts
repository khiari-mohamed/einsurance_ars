import { FacultativeService } from './facultative.service';

describe('FacultativeService.update', () => {
  it('calculates aggregate values from the locked current terms', async () => {
    const lockedFacultative = {
      id: 'fac-1',
      affaireId: 'affaire-1',
      assureId: 'assure-1',
      dateEffet: new Date('2026-01-01T00:00:00.000Z'),
      dateEcheance: new Date('2026-12-31T00:00:00.000Z'),
      prime100Pct: '400.000',
      tauxCession: '25.0000',
      tauxCommissionCedante: '10.0000',
      reassuranceType: 'NON_PROPORTIONNEL',
      affaire: { reassureurs: [] },
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
      affaire: {
        findUnique: jest.fn().mockResolvedValue({ statut: 'EN_COTATION', isActive: true }),
      },
      facultativeAffaire: {
        findUniqueOrThrow: jest.fn()
          .mockResolvedValueOnce(lockedFacultative)
          .mockResolvedValueOnce(lockedFacultative),
        update: jest.fn().mockResolvedValue(undefined),
      },
    };
    const prisma = {
      $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
    };
    const service = Object.create(FacultativeService.prototype) as any;
    service.prisma = prisma;

    await service.update('affaire-1', { tauxCommissionCedante: 20 });

    expect(tx.facultativeAffaire.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          primeCedee: 100,
          commissionCedante: 20,
        }),
      }),
    );
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.facultativeAffaire.findUniqueOrThrow.mock.invocationCallOrder[0],
    );
  });
});

describe('FacultativeService.getRenewalsAlert', () => {
  afterEach(() => jest.useRealTimers());
  it('includes today and the last calendar day in the window', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2024-02-28T12:30:00.000Z'));
    const findMany = jest.fn().mockResolvedValue([]);
    const service = Object.create(FacultativeService.prototype) as any;
    service.prisma = { facultativeAffaire: { findMany } };
    await service.getRenewalsAlert(2);
    expect(findMany.mock.calls[0][0].where.dateEcheance).toEqual({
      gte: new Date('2024-02-28T00:00:00.000Z'),
      lte: new Date('2024-03-01T00:00:00.000Z'),
    });
  });

  it('uses the Tunisia calendar date across UTC year-end', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T23:30:00.000Z'));
    const findMany = jest.fn().mockResolvedValue([]);
    const service = Object.create(FacultativeService.prototype) as any;
    service.prisma = { facultativeAffaire: { findMany } };

    await service.getRenewalsAlert(1);

    expect(findMany.mock.calls[0][0].where.dateEcheance).toEqual({
      gte: new Date('2027-01-01T00:00:00.000Z'),
      lte: new Date('2027-01-02T00:00:00.000Z'),
    });
  });
});
