import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { AccountingEngineService } from './accounting-engine.service';

const databaseUrl = process.env.COMPTABILITE_INTEGRITY_TEST_DATABASE_URL;
const databaseName = databaseUrl ? decodeURIComponent(new URL(databaseUrl).pathname.slice(1)) : '';
const prisma = databaseUrl
  ? new PrismaClient({ datasources: { db: { url: databaseUrl } } })
  : null;
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('cash source revalidation (PostgreSQL)', () => {
  beforeAll(async () => {
    if (!/(test|disposable)/i.test(databaseName)) {
      throw new Error('COMPTABILITE_INTEGRITY_TEST_DATABASE_URL must point to a dedicated test/disposable database');
    }
    await prisma!.$connect();
    const [currency] = await prisma!.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (SELECT 1 FROM "Currency" WHERE "code" = 'TND') AS "exists"`;
    if (!currency?.exists) throw new Error('The dedicated test database must contain the TND currency seed');
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function createReceipt() {
    const suffix = randomUUID();
    const date = new Date(Date.UTC(2280 + Math.floor(Math.random() * 500), 2, 10));
    const cedante = await prisma!.cedante.create({
      data: { code: `V4-${suffix}`, compteComptable: `V4-${suffix}`, raisonSociale: 'Cédante V4 test' },
    });
    const receipt = await prisma!.encaissement.create({
      data: {
        reference: `V4-${suffix}`,
        partyType: 'CEDANTE',
        cedanteId: cedante.id,
        montant: '100.000',
        currency: 'TND',
        isValidated: true,
        dateEncaissement: date,
      },
    });
    return { cedante, receipt, date };
  }

  async function cleanup(ids: { cedanteId: string; receiptId: string; movementId?: string }) {
    await prisma!.$transaction(async (tx) => {
      const entries = await tx.journalEntry.findMany({
        where: { encaissementId: ids.receiptId },
        select: { id: true },
      });
      await tx.journalLine.deleteMany({ where: { journalEntryId: { in: entries.map((entry) => entry.id) } } });
      await tx.journalEntry.deleteMany({ where: { id: { in: entries.map((entry) => entry.id) } } });
      await tx.encaissement.deleteMany({ where: { id: ids.receiptId } });
      if (ids.movementId) await tx.bankMovement.deleteMany({ where: { id: ids.movementId } });
      await tx.cedante.deleteMany({ where: { id: ids.cedanteId } });
    });
  }

  function serviceWithSourceMutation(mutate: () => Promise<void>) {
    const prismaFacade = {
      encaissement: prisma!.encaissement,
      journalEntry: {
        findMany: async () => {
          await mutate();
          return [];
        },
      },
      $transaction: prisma!.$transaction.bind(prisma),
    };
    return new AccountingEngineService(
      prismaFacade as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  it('rejects a receipt whose accounting date changes after initial selection', async () => {
    const { cedante, receipt, date } = await createReceipt();
    try {
      const service = serviceWithSourceMutation(async () => {
        await prisma!.encaissement.update({
          where: { id: receipt.id },
          data: { dateEncaissement: new Date(date.getTime() + 86400000) },
        });
      });
      await expect(service.generateForEncaissement(receipt.id)).rejects.toThrow('modifié pendant la génération');
      await expect(prisma!.journalEntry.count({ where: { encaissementId: receipt.id } })).resolves.toBe(0);
    } finally {
      await cleanup({ cedanteId: cedante.id, receiptId: receipt.id });
    }
  });

  it('rejects a receipt whose bank-movement relationship changes after initial selection', async () => {
    const { cedante, receipt, date } = await createReceipt();
    const movement = await prisma!.bankMovement.create({
      data: { type: 'ENCAISSEMENT', montant: '100.000', currency: 'TND', dateValeur: date },
    });
    try {
      const service = serviceWithSourceMutation(async () => {
        await prisma!.encaissement.update({
          where: { id: receipt.id },
          data: { bankMovementId: movement.id },
        });
      });
      await expect(service.generateForEncaissement(receipt.id)).rejects.toThrow('modifié pendant la génération');
      await expect(prisma!.journalEntry.count({ where: { encaissementId: receipt.id } })).resolves.toBe(0);
    } finally {
      await cleanup({ cedanteId: cedante.id, receiptId: receipt.id, movementId: movement.id });
    }
  });

  it('rejects a receipt that becomes unvalidated before the locked re-read', async () => {
    const { cedante, receipt } = await createReceipt();
    try {
      const service = serviceWithSourceMutation(async () => {
        await prisma!.encaissement.update({ where: { id: receipt.id }, data: { isValidated: false } });
      });
      await expect(service.generateForEncaissement(receipt.id)).rejects.toThrow("n'est plus validé");
      await expect(prisma!.journalEntry.count({ where: { encaissementId: receipt.id } })).resolves.toBe(0);
    } finally {
      await cleanup({ cedanteId: cedante.id, receiptId: receipt.id });
    }
  });

  it('serializes concurrent generation and keeps one journal entry per source', async () => {
    const suffix = randomUUID();
    const year = 2280 + Math.floor(Math.random() * 500);
    const date = new Date(Date.UTC(year, 2, 10));
    const annual = await prisma!.fiscalPeriod.create({
      data: { annee: year, mois: null, dateDebut: new Date(Date.UTC(year, 0, 1)), dateFin: new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999)) },
    });
    const month = await prisma!.fiscalPeriod.create({
      data: { annee: year, mois: 3, dateDebut: new Date(Date.UTC(year, 2, 1)), dateFin: new Date(Date.UTC(year, 3, 0, 23, 59, 59, 999)) },
    });
    const bankAccount = await prisma!.planComptable.create({
      data: { compte: `5320${suffix.slice(0, 8)}`, libelle: 'Banque V4 test', type: 'DEBIT_NORMAL', classe: '5' },
    });
    const cedanteAccount = await prisma!.planComptable.create({
      data: { compte: '41130000', libelle: 'Cédantes V4 test', type: 'DEBIT_NORMAL', classe: '4' },
    });
    const cedante = await prisma!.cedante.create({
      data: { code: `V4-${suffix}`, compteComptable: `V4-${suffix}`, raisonSociale: 'Cédante V4 test' },
    });
    const receipt = await prisma!.encaissement.create({
      data: {
        reference: `V4-${suffix}`,
        partyType: 'CEDANTE',
        cedanteId: cedante.id,
        montant: '100.000',
        currency: 'TND',
        isValidated: true,
        dateEncaissement: date,
      },
    });
    try {
      const service = new AccountingEngineService(
        prisma as never,
        { lockOpenPeriod: jest.fn().mockResolvedValue(month.id) } as never,
        { next: jest.fn(async () => `JNL-${randomUUID()}`) } as never,
        { createForCedante: jest.fn().mockResolvedValue(null) } as never,
        {} as never,
      );
      const results = await Promise.allSettled([
        service.generateForEncaissement(receipt.id),
        service.generateForEncaissement(receipt.id),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
      await expect(prisma!.journalEntry.count({ where: { encaissementId: receipt.id } })).resolves.toBe(1);
    } finally {
      await cleanup({ cedanteId: cedante.id, receiptId: receipt.id });
      await prisma!.planComptable.deleteMany({ where: { id: { in: [bankAccount.id, cedanteAccount.id] } } });
      await prisma!.fiscalPeriod.deleteMany({ where: { id: { in: [month.id, annual.id] } } });
    }
  });
});
