import { randomUUID } from 'crypto';
import { PrismaClient, Prisma } from '@prisma/client';

const databaseUrl = process.env.COMPTABILITE_INTEGRITY_TEST_DATABASE_URL;
const databaseName = databaseUrl ? decodeURIComponent(new URL(databaseUrl).pathname.slice(1)) : '';
const prisma = databaseUrl
  ? new PrismaClient({ datasources: { db: { url: databaseUrl } } })
  : null;

class RollbackFixture extends Error {}

const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('JournalEntry fiscal period V4 guard (PostgreSQL)', () => {
  beforeAll(async () => {
    if (!/(test|disposable)/i.test(databaseName)) {
      throw new Error('COMPTABILITE_INTEGRITY_TEST_DATABASE_URL must point to a dedicated test/disposable database');
    }
    await prisma!.$connect();
    const [trigger] = await prisma!.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgname = 'trg_00_journal_entry_period_guard_v4'
          AND NOT tgisinternal
      ) AS "exists"`;
    if (!trigger?.exists) throw new Error('V4 migration must be applied to the dedicated test database before running these tests');
    const [currency] = await prisma!.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (SELECT 1 FROM "Currency" WHERE "code" = 'TND') AS "exists"`;
    if (!currency?.exists) throw new Error('The dedicated test database must contain the TND currency seed');
    const triggers = await prisma!.$queryRaw<Array<{ name: string }>>`
      SELECT tgname AS name FROM pg_trigger
      WHERE tgrelid = '"JournalEntry"'::regclass AND NOT tgisinternal
      ORDER BY tgname`;
    const periodGuardPosition = triggers.findIndex((trigger) => trigger.name === 'trg_00_journal_entry_period_guard_v4');
    const validationGuardPosition = triggers.findIndex((trigger) => trigger.name === 'trg_journal_entry_guard_v2');
    if (periodGuardPosition < 0 || validationGuardPosition < 0 || periodGuardPosition >= validationGuardPosition) {
      throw new Error('V4 period locks must run before the V2 validation trigger period-row lock');
    }
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function withPeriods(run: (tx: Prisma.TransactionClient, periods: {
    year: number; annualId: string; januaryId: string; februaryId: string;
  }) => Promise<void>) {
    try {
      await prisma!.$transaction(async (tx) => {
        const year = 2190 + Math.floor(Math.random() * 500);
        const annualId = randomUUID();
        const januaryId = randomUUID();
        const februaryId = randomUUID();
        const insertPeriod = (id: string, month: number | null, start: string, end: string) => tx.$executeRaw`
          INSERT INTO "FiscalPeriod" ("id", "annee", "mois", "dateDebut", "dateFin")
          VALUES (${id}, ${year}, ${month}, ${start}::timestamp, ${end}::timestamp)`;

        await insertPeriod(annualId, null, `${year}-01-01 00:00:00`, `${year}-12-31 23:59:59.999`);
        await insertPeriod(januaryId, 1, `${year}-01-01 00:00:00`, `${year}-01-31 23:59:59.999`);
        await insertPeriod(februaryId, 2, `${year}-02-01 00:00:00`, `${year}-02-28 23:59:59.999`);
        await run(tx, { year, annualId, januaryId, februaryId });
        throw new RollbackFixture();
      });
    } catch (error) {
      if (!(error instanceof RollbackFixture)) throw error;
    }
  }

  async function insertEntry(tx: Prisma.TransactionClient, fiscalPeriodId: string | null, date: string) {
    await tx.$executeRaw`
      INSERT INTO "JournalEntry" ("id", "numero", "statut", "type", "fiscalPeriodId", "dateEcriture", "currency", "updatedAt")
      VALUES (${randomUUID()}, ${`V4-${randomUUID()}`}, 'BROUILLON', 'ENCAISSEMENT_PRIME_CEDEE',
        ${fiscalPeriodId}, ${date}::date, 'TND', CURRENT_TIMESTAMP)`;
  }

  it('accepts a matching monthly period', async () => {
    await withPeriods((tx, p) => insertEntry(tx, p.januaryId, `${p.year}-01-15`));
  });

  it('rejects a date in another month or year', async () => {
    await expect(withPeriods((tx, p) => insertEntry(tx, p.januaryId, `${p.year}-02-15`)))
      .rejects.toThrow('does not belong to referenced fiscal period');
    await expect(withPeriods((tx, p) => insertEntry(tx, p.annualId, `${p.year + 1}-01-15`)))
      .rejects.toThrow('does not belong to referenced fiscal period');
  });

  it('accepts an annual period for dates in the same year and rejects a different year', async () => {
    await withPeriods((tx, p) => insertEntry(tx, p.annualId, `${p.year}-01-15`));
    await expect(withPeriods((tx, p) => insertEntry(tx, p.annualId, `${p.year + 1}-01-15`)))
      .rejects.toThrow('does not belong to referenced fiscal period');
  });

  it('rejects missing fiscal periods', async () => {
    await expect(withPeriods((tx, p) => insertEntry(tx, 'missing-period-id', `${p.year}-01-15`)))
      .rejects.toThrow('does not exist');
    await expect(withPeriods((tx, p) => insertEntry(tx, null, `${p.year}-01-15`)))
      .rejects.toThrow('must reference a fiscal period');
  });

  it('fails closed when the annual or monthly closure row is missing', async () => {
    await expect(withPeriods(async (tx, p) => {
      await tx.fiscalPeriod.delete({ where: { id: p.annualId } });
      await insertEntry(tx, p.januaryId, `${p.year}-01-15`);
    })).rejects.toThrow('Fiscal year');

    await expect(withPeriods(async (tx, p) => {
      await tx.fiscalPeriod.delete({ where: { id: p.januaryId } });
      await insertEntry(tx, p.annualId, `${p.year}-01-15`);
    })).rejects.toThrow('does not exist');
  });

  it('rejects updates that move the date or fiscalPeriodId out of alignment', async () => {
    await expect(withPeriods(async (tx, p) => {
      const id = randomUUID();
      await tx.$executeRaw`
        INSERT INTO "JournalEntry" ("id", "numero", "statut", "type", "fiscalPeriodId", "dateEcriture", "currency", "updatedAt")
        VALUES (${id}, ${`V4-${randomUUID()}`}, 'BROUILLON', 'ENCAISSEMENT_PRIME_CEDEE',
          ${p.januaryId}, ${`${p.year}-01-15`}::date, 'TND', CURRENT_TIMESTAMP)`;
      await tx.$executeRaw`UPDATE "JournalEntry" SET "dateEcriture" = ${`${p.year}-02-15`}::date WHERE "id" = ${id}`;
    })).rejects.toThrow('does not belong to referenced fiscal period');

    await expect(withPeriods(async (tx, p) => {
      const id = randomUUID();
      await tx.$executeRaw`
        INSERT INTO "JournalEntry" ("id", "numero", "statut", "type", "fiscalPeriodId", "dateEcriture", "currency", "updatedAt")
        VALUES (${id}, ${`V4-${randomUUID()}`}, 'BROUILLON', 'ENCAISSEMENT_PRIME_CEDEE',
          ${p.januaryId}, ${`${p.year}-01-15`}::date, 'TND', CURRENT_TIMESTAMP)`;
      await tx.$executeRaw`UPDATE "JournalEntry" SET "fiscalPeriodId" = ${p.februaryId} WHERE "id" = ${id}`;
    })).rejects.toThrow('does not belong to referenced fiscal period');
  });

  it('rejects entries in closed months and closed years', async () => {
    await expect(withPeriods(async (tx, p) => {
      await tx.$executeRaw`UPDATE "FiscalPeriod" SET "isClosed" = true WHERE "id" = ${p.januaryId}`;
      await insertEntry(tx, p.januaryId, `${p.year}-01-15`);
    })).rejects.toThrow('is closed');

    await expect(withPeriods(async (tx, p) => {
      await tx.$executeRaw`UPDATE "FiscalPeriod" SET "isClosed" = true WHERE "id" = ${p.annualId}`;
      await insertEntry(tx, p.januaryId, `${p.year}-01-15`);
    })).rejects.toThrow('is closed');
  });
});
