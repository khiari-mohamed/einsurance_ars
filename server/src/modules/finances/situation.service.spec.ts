import { SituationService } from './situation.service';
import { PrismaClient } from '@prisma/client';

const databaseUrl = process.env.FINANCE_INTEGRATION_TEST_DATABASE_URL;
const databaseName = databaseUrl ? decodeURIComponent(new URL(databaseUrl).pathname.slice(1)) : '';
const allowConfirmedDisposable = process.env.FINANCE_INTEGRATION_ALLOW_CONFIRMED_DISPOSABLE_DB === '1';
const integrationDescribe = databaseUrl ? describe : describe.skip;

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
      situationLine: { findFirst: jest.fn().mockResolvedValue(null) },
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
      situationLine: { findFirst: jest.fn().mockResolvedValue(null) },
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

  it('blocks repeated FAC premium inclusion pending ARS eligibility decision', async () => {
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      cedante: { findUnique: jest.fn().mockResolvedValue({ id: 'ced-1', raisonSociale: 'CED-1' }) },
      situation: { findFirst: jest.fn().mockResolvedValue(null) },
      affaire: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'aff-fac',
          numero: 'AFF-FAC',
          currency: 'TND',
          facultativeData: { primeCedee: '100.125', commissionCedante: '20.125' },
          traiteData: null,
          sinistres: [],
        }]),
      },
      situationLine: { findFirst: jest.fn().mockResolvedValue({ id: 'line-existing' }) },
      pmdInstalment: { findMany: jest.fn() },
      workflowTask: { create: jest.fn() },
    };
    const prisma: any = { $transaction: jest.fn(async (callback: any) => callback(tx)) };
    const service = new SituationService(prisma, { next: jest.fn() } as any, { notifyRole: jest.fn() } as any);
    await expect(service.create({
      cedanteId: 'ced-1',
      dateDebut: '2026-01-01',
      dateFin: '2026-03-31',
      currency: 'TND',
    }, 'user-1')).rejects.toThrow(/inclusion répétée bloquée.*éligibilité ARS/);
  });

  it('uses treaty and currency as separate overlap scope', async () => {
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      cedante: { findUnique: jest.fn().mockResolvedValue({ id: 'ced-1' }) },
      situation: { findFirst: jest.fn().mockResolvedValue(null) },
      affaire: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma: any = { $transaction: jest.fn(async (callback: any) => callback(tx)) };
    const service = new SituationService(prisma, { next: jest.fn() } as any, { notifyRole: jest.fn() } as any);
    await expect(service.create({
      cedanteId: 'ced-1',
      traiteId: 'trait-2',
      dateDebut: '2026-01-01',
      dateFin: '2026-03-31',
      currency: 'TND',
    }, 'user-1')).rejects.toThrow(/Aucune affaire éligible/);
    expect(tx.situation.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        cedanteId: 'ced-1',
        traiteId: 'trait-2',
        currency: 'TND',
      }),
    });

    await service.create({
      cedanteId: 'ced-1',
      dateDebut: '2026-01-01',
      dateFin: '2026-03-31',
      currency: 'EUR',
    }, 'user-1').catch(() => undefined);
    expect(tx.situation.findFirst).toHaveBeenLastCalledWith({
      where: expect.objectContaining({
        cedanteId: 'ced-1',
        currency: 'EUR',
      }),
    });
  });

  it('uses inclusive shared-boundary overlap convention', async () => {
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      cedante: { findUnique: jest.fn().mockResolvedValue({ id: 'ced-1' }) },
      situation: {
        findFirst: jest.fn().mockResolvedValue({
          reference: 'SIT-BOUNDARY',
          dateDebut: new Date('2025-10-01'),
          dateFin: new Date('2026-01-01'),
        }),
      },
    };
    const prisma: any = { $transaction: jest.fn(async (callback: any) => callback(tx)) };
    const service = new SituationService(prisma, { next: jest.fn() } as any, { notifyRole: jest.fn() } as any);
    await expect(service.create({
      cedanteId: 'ced-1',
      dateDebut: '2026-01-01',
      dateFin: '2026-03-31',
      currency: 'TND',
    }, 'user-1')).rejects.toThrow(/Une situation existe déjà/);
  });
});

integrationDescribe('SituationService PostgreSQL concurrency', () => {
  let prisma: PrismaClient;
  let createdSituationIds: string[] = [];

  beforeAll(async () => {
    if (!databaseUrl) throw new Error('FINANCE_INTEGRATION_TEST_DATABASE_URL requis');
    if (!/(test|disposable)/i.test(databaseName) && !allowConfirmedDisposable) {
      throw new Error('La base doit être nommée test/disposable ou explicitement confirmée jetable');
    }
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
  });

  afterEach(async () => {
    if (createdSituationIds.length > 0) {
      await prisma.workflowTask.deleteMany({ where: { situationId: { in: createdSituationIds } } });
      await prisma.situationLine.deleteMany({ where: { situationId: { in: createdSituationIds } } });
      await prisma.situation.deleteMany({ where: { id: { in: createdSituationIds } } });
    }
    createdSituationIds = [];
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('allows exactly one concurrent overlapping Situation creation', async () => {
    const affaire = await prisma.affaire.findFirst({
      where: {
        isActive: true,
        statut: 'PLACEMENT_REALISE',
        modePaiement: 'PAR_SITUATION',
        currency: 'TND',
        traiteData: { isNot: null },
      },
      include: { traiteData: { select: { id: true } } },
    });
    if (!affaire?.traiteData) throw new Error('Aucune affaire traité eligible disponible');
    const user = await prisma.user.findFirst({ select: { id: true } });
    if (!user) throw new Error('Aucun utilisateur disponible');

    const dateDebut = '2099-01-01';
    const dateFin = '2099-03-31';
    const existingOverlap = await prisma.situation.findFirst({
      where: {
        cedanteId: affaire.cedanteId,
        traiteId: affaire.traiteData.id,
        currency: 'TND',
        dateDebut: { lte: new Date(dateFin) },
        dateFin: { gte: new Date(dateDebut) },
      },
    });
    if (existingOverlap) throw new Error('Période 2099 déjà occupée');

    let sequence = 0;
    const sequenceService = { next: jest.fn(async () => `FIN-SIT-${Date.now()}-${++sequence}`) };
    const notification = { notifyRole: jest.fn() };
    const service = new SituationService(prisma as any, sequenceService as any, notification as any);
    const dto = {
      cedanteId: affaire.cedanteId,
      traiteId: affaire.traiteData.id,
      dateDebut,
      dateFin,
      currency: 'TND',
    };
    const results = await Promise.allSettled([
      service.create(dto as any, user.id),
      service.create(dto as any, user.id),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason?.message).toMatch(/Une situation existe déjà/);
    const created = (fulfilled[0] as PromiseFulfilledResult<any>).value;
    createdSituationIds = [created.id];
    expect(await prisma.situation.count({
      where: {
        cedanteId: affaire.cedanteId,
        traiteId: affaire.traiteData.id,
        currency: 'TND',
        dateDebut: { lte: new Date(dateFin) },
        dateFin: { gte: new Date(dateDebut) },
      },
    })).toBe(1);
  });
});
