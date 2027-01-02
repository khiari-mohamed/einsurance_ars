import { BadRequestException } from '@nestjs/common';
import { SettlementService } from './settlement.service';
import { FxSens, PrismaClient, SettlementMode } from '@prisma/client';

const databaseUrl = process.env.FINANCE_INTEGRATION_TEST_DATABASE_URL;
const databaseName = databaseUrl ? decodeURIComponent(new URL(databaseUrl).pathname.slice(1)) : '';
const allowConfirmedDisposable = process.env.FINANCE_INTEGRATION_ALLOW_CONFIRMED_DISPOSABLE_DB === '1';
const integrationDescribe = databaseUrl ? describe : describe.skip;

describe('SettlementService financial integrity', () => {
  it('rejects a zero settlement before sequence or persistence', async () => {
    const prisma: any = {};
    const service = new SettlementService(prisma, { next: jest.fn() } as any, {} as any, { resolve: jest.fn() } as any);
    await expect(service.create({
      mode: SettlementMode.PAR_AFFAIRE,
      affaireId: 'aff-1',
      montant: '0.000',
      currency: 'TND',
    }, 'user-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  integrationDescribe('SettlementService PostgreSQL concurrency', () => {
    let prisma: PrismaClient;
    let situationId: string | undefined;

    beforeAll(async () => {
      if (!databaseUrl) throw new Error('FINANCE_INTEGRATION_TEST_DATABASE_URL requis');
      if (!/(test|disposable)/i.test(databaseName) && !allowConfirmedDisposable) {
        throw new Error('La base doit être nommée test/disposable ou explicitement confirmée jetable');
      }
      prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
      await prisma.$connect();
    });

    afterEach(async () => {
      if (situationId) {
        await prisma.settlement.deleteMany({ where: { situationId } });
        await prisma.situation.delete({ where: { id: situationId } }).catch(() => undefined);
      }
      situationId = undefined;
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it('allows exactly one concurrent settlement for the same Situation', async () => {
      const cedante = await prisma.cedante.findFirst({ select: { id: true } });
      if (!cedante) throw new Error('Aucune cédante disponible sur la base jetable');
      const openPeriod = await prisma.fiscalPeriod.findFirst({
        where: { isClosed: false },
        orderBy: { dateDebut: 'desc' },
        select: { dateDebut: true },
      });
      if (!openPeriod) throw new Error('Aucun exercice ouvert sur la base jetable');

      const situation = await prisma.situation.create({
        data: {
          reference: `FIN-CONC-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          cedanteId: cedante.id,
          dateDebut: new Date('2098-01-01'),
          dateFin: new Date('2098-03-31'),
          currency: 'TND',
          soldeNet: '1.000',
          soldeDirection: 'CEDANTE_DOIT',
          validatedAt: new Date(),
        },
      });
      situationId = situation.id;

      let sequence = 0;
      const sequenceService = {
        next: jest.fn(async () => `FIN-SET-${Date.now()}-${++sequence}`),
      };
      const fx = { compute: jest.fn() };
      const exchangeRates = {
        resolve: jest.fn(async (_currency: string, explicit?: string) => explicit ?? '1.000000'),
      };
      const service = new SettlementService(prisma as any, sequenceService as any, fx as any, exchangeRates as any);
      const dto = {
        mode: SettlementMode.PAR_SITUATION,
        situationId: situation.id,
        montant: '1.000',
        currency: 'TND',
        dateSettlement: openPeriod.dateDebut.toISOString(),
      };

      const results = await Promise.allSettled([
        service.create(dto as any),
        service.create(dto as any),
      ]);
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason?.message).toMatch(/déjà un règlement|possède déjà/);
      expect(await prisma.settlement.count({ where: { situationId: situation.id } })).toBe(1);
      expect(fx.compute).not.toHaveBeenCalled();
    });
  });

  it('creates foreign Settlement and FX in the same transaction', async () => {
    const tx: any = {
      settlement: {
        create: jest.fn().mockResolvedValue({ id: 'settlement-1' }),
      },
      fiscalPeriod: { findFirst: jest.fn().mockResolvedValue({ id: 'period-1' }) },
    };
    const prisma: any = {
      $transaction: jest.fn(async (callback: any) => callback(tx)),
      affaire: { findUnique: jest.fn().mockResolvedValue({ roe: '3.100000' }) },
    };
    const sequence: any = { next: jest.fn().mockResolvedValue('SET-0001') };
    const exchangeRates: any = {
      resolve: jest.fn(async (_currency: string, rate?: string) => rate === '3.100000' ? 3.1 : 3.15),
    };
    const fx: any = { compute: jest.fn().mockResolvedValue({ fxGainLossId: 'fx-1' }) };
    const service = new SettlementService(prisma, sequence, fx, exchangeRates);

    await service.create({
      mode: SettlementMode.PAR_AFFAIRE,
      affaireId: 'aff-1',
      montant: '10000.000',
      currency: 'EUR',
      tauxRealisation: '3.100000',
      tauxReglement: '3.150000',
      sens: FxSens.CREANCE,
    }, 'user-1');

    expect(tx.settlement.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        montant: '10000.000',
        montantTnd: '31000.000',
        createdByUserId: 'user-1',
      }),
    }));
    expect(fx.compute).toHaveBeenCalledWith(expect.objectContaining({
      sourceId: 'settlement-1',
      montantDevise: '10000.000',
    }), tx);
  });
});
