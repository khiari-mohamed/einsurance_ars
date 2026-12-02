import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from './sequence.service';

describe('SequenceService', () => {
  it('uses the caller transaction when one is provided', async () => {
    const upsert = jest.fn().mockResolvedValue({ lastValue: 42, prefix: 'JNL' });
    const tx = { sequence: { upsert } } as unknown as Prisma.TransactionClient;
    const prisma = {
      sequence: { upsert: jest.fn() },
      $transaction: jest.fn(),
    } as unknown as PrismaService;
    const service = new SequenceService(prisma);

    await expect(service.next('JOURNAL_ENTRY', tx)).resolves.toBe('JNL-0042');

    expect(upsert).toHaveBeenCalledWith({
      where: { entityType: 'JOURNAL_ENTRY' },
      update: { lastValue: { increment: 1 }, prefix: 'JNL' },
      create: { entityType: 'JOURNAL_ENTRY', lastValue: 1, prefix: 'JNL' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('opens its own transaction when no caller transaction is provided', async () => {
    const upsert = jest.fn().mockResolvedValue({ lastValue: 1, prefix: 'JNL' });
    const db = { sequence: { upsert } };
    const prisma = {
      sequence: { upsert: jest.fn() },
      $transaction: jest.fn((callback: (tx: typeof db) => Promise<unknown>) => callback(db)),
    } as unknown as PrismaService;
    const service = new SequenceService(prisma);

    await expect(service.next('JOURNAL_ENTRY')).resolves.toBe('JNL-0001');

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledTimes(1);
  });
});
