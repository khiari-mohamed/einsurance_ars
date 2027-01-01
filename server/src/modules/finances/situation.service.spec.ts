import { SituationService } from './situation.service';

describe('SituationService exact cédante balance', () => {
  it('uses exact millimes for debit, credit and balance', async () => {
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      cedante: { findUnique: jest.fn().mockResolvedValue({ id: 'ced-1', raisonSociale: 'CED-1' }) },
      situation: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      affaire: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'aff-1',
          numero: 'AFF-1',
          currency: 'TND',
          facultativeData: {
            primeCedee: '100.125',
            commissionCedante: '20.125',
          },
          traiteData: null,
          sinistres: [{ partReassureurs: '10.000' }],
        }]),
      },
      pmdInstalment: { findMany: jest.fn().mockResolvedValue([]) },
      workflowTask: { create: jest.fn().mockResolvedValue({}) },
    };
    tx.situation.create.mockImplementation(({ data }) => Promise.resolve({
      id: 'sit-1',
      reference: 'SIT-0001',
      ...data,
      cedante: { id: 'ced-1', raisonSociale: 'CED-1' },
      lines: { id: 'line-1', affaireId: 'aff-1', debit: data.lines.create[0].debit, credit: data.lines.create[0].credit, solde: data.lines.create[0].solde },
    }));
    const prisma: any = {
      $transaction: jest.fn(async (callback) => callback(tx)),
      cedante: { findUnique: jest.fn().mockResolvedValue({ id: 'ced-1', raisonSociale: 'CED-1' }) },
      situation: { findFirst: jest.fn(), create: jest.fn() },
      affaire: { findMany: jest.fn() },
      workflowTask: { create: jest.fn() },
    };
    const sequence: any = { next: jest.fn().mockResolvedValue('SIT-0001') };
    const notification: any = { notifyRole: jest.fn() };
    const service = new SituationService(prisma, sequence, notification);

    const result = await service.create({
      cedanteId: 'ced-1',
      dateDebut: '2026-01-01',
      dateFin: '2026-03-31',
      currency: 'TND',
    }, 'user-1');

    expect(result.totalDebit).toBe('80.000');
    expect(result.totalCredit).toBe('10.000');
    expect(result.soldeNet).toBe('70.000');
    expect(tx.situation.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        totalDebit: '80.000',
        totalCredit: '10.000',
        soldeNet: '70.000',
        createdByUserId: 'user-1',
      }),
    }));
  });

  it('rejects an affair in a different currency', async () => {
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      cedante: { findUnique: jest.fn().mockResolvedValue({ id: 'ced-1', raisonSociale: 'CED-1' }) },
      situation: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
      affaire: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'aff-1',
          numero: 'AFF-1',
          currency: 'EUR',
          facultativeData: { primeCedee: '100.125', commissionCedante: '20.125' },
          traiteData: null,
          sinistres: [],
        }]),
      },
      pmdInstalment: { findMany: jest.fn().mockResolvedValue([]) },
      workflowTask: { create: jest.fn() },
    };
    const prisma: any = {
      $transaction: jest.fn(async (callback) => callback(tx)),
      cedante: { findUnique: jest.fn().mockResolvedValue({ id: 'ced-1', raisonSociale: 'CED-1' }) },
      situation: { findFirst: jest.fn().mockResolvedValue(null) },
      affaire: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'aff-1',
          numero: 'AFF-1',
          currency: 'EUR',
          facultativeData: { primeCedee: '100.125', commissionCedante: '20.125' },
          traiteData: null,
          sinistres: [],
        }]),
      },
    };
    const service = new SituationService(prisma, { next: jest.fn() } as any, { notifyRole: jest.fn() } as any);
    await expect(service.create({
      cedanteId: 'ced-1',
      dateDebut: '2026-01-01',
      dateFin: '2026-03-31',
      currency: 'TND',
    }, 'user-1')).rejects.toThrow(/devise EUR.*incompatible/);
  });

  it('rejects a concurrent overlap after the cédante row lock', async () => {
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      cedante: { findUnique: jest.fn().mockResolvedValue({ id: 'ced-1', raisonSociale: 'CED-1' }) },
      situation: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'sit-existing',
          reference: 'SIT-0001',
          dateDebut: new Date('2026-01-01'),
          dateFin: new Date('2026-03-31'),
        }),
      },
    };
    const prisma: any = { $transaction: jest.fn(async (callback: any) => callback(tx)) };
    const service = new SituationService(prisma, { next: jest.fn() } as any, { notifyRole: jest.fn() } as any);
    await expect(service.create({
      cedanteId: 'ced-1',
      dateDebut: '2026-01-15',
      dateFin: '2026-02-15',
      currency: 'TND',
    }, 'user-1')).rejects.toThrow(/Une situation existe déjà/);
  });
});
