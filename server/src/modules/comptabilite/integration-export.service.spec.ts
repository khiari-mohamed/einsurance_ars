import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';
import { IntegrationExportService } from './integration-export.service';

function createService(claimCount: number, linkCount: number, libelle = 'Test line', debit = '10.000') {
  const entries = [{
    id: 'entry-1',
    statut: 'VALIDE',
    createdAt: new Date('2026-12-08T10:00:00.000Z'),
    dateEcriture: new Date('2026-12-08T00:00:00.000Z'),
    codeJournal: 'VTE',
    pieceComptable: 'P-1',
    numero: 'JNL-1',
    currency: 'TND',
    description: 'Test',
    lines: [{
      ordre: 1,
      debit,
      credit: null,
      libelle,
      planComptable: { compte: '411000' },
      auxiliary: null,
    }],
  }];
  const updateMany = jest.fn()
    .mockResolvedValueOnce({ count: claimCount })
    .mockResolvedValueOnce({ count: linkCount });
  const batchCreate = jest.fn().mockResolvedValue({
    id: 'batch-1',
    reference: 'EXP-1',
    format: 'SAGE',
    entryCount: 1,
  });
  const tx = {
    journalEntry: { updateMany },
    exportBatch: { create: batchCreate },
  };
  const prisma = {
    journalEntry: { findMany: jest.fn().mockResolvedValue(entries) },
    $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
  } as unknown as PrismaService;
  const sequence = { next: jest.fn().mockResolvedValue('EXP-1') };
  return {
    service: new IntegrationExportService(prisma, sequence as unknown as SequenceService),
    updateMany,
    batchCreate,
  };
}

describe('IntegrationExportService.generate', () => {
  it('creates a batch only after atomically claiming all selected entries', async () => {
    const { service, updateMany, batchCreate } = createService(1, 1);

    await expect(service.generate({})).resolves.toMatchObject({ id: 'batch-1', entryCount: 1 });

    expect(updateMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({
        id: { in: ['entry-1'] },
        statut: 'VALIDE',
        exportedAt: null,
        exportBatchId: null,
      }),
    }));
    expect(batchCreate).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledTimes(2);
  });

  it('rolls back the batch when another export already claimed a selected entry', async () => {
    const { service, updateMany, batchCreate } = createService(0, 0);

    await expect(service.generate({})).rejects.toBeInstanceOf(ConflictException);

    expect(batchCreate).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('escapes SAGE CSV fields and preserves exact monetary strings', async () => {
    const { service, batchCreate } = createService(1, 1, 'Cédante; "Été"\r\nTunisie', '1234.567');

    await service.generate({});

    const content = batchCreate.mock.calls[0][0].data.content as string;
    expect(content).toContain('"Cédante; ""Été""\r\nTunisie"');
    expect(content).toContain(';1234.567;0.000;TND');
  });

  it('escapes generic CSV fields without changing exact negative decimal strings', async () => {
    const { service, batchCreate } = createService(1, 1, 'Facture, créditée "été"', '-0.001');

    await service.generate({ format: 'CSV_GENERIC' });

    const content = batchCreate.mock.calls[0][0].data.content as string;
    expect(content).toContain('"Facture, créditée ""été"""');
    expect(content).toContain(';-0.001;0.000;TND');
  });
});
