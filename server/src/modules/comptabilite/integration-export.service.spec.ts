import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';
import { IntegrationExportService } from './integration-export.service';
import * as XLSX from 'xlsx';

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

  it('creates a genuine XLSX workbook with monetary cells preserved as exact text', async () => {
    const { service, batchCreate } = createService(1, 1, 'Facture été', '999999999999.999');

    await service.generate({ format: 'EXCEL' });

    const content = batchCreate.mock.calls[0][0].data.content as string;
    const workbook = XLSX.read(content, { type: 'base64' });
    const rows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets['Écritures'], { header: 1, raw: true });

    expect(rows[0]).toEqual(['Journal', 'Pièce', 'Date comptable', 'Compte général', 'Compte auxiliaire', 'Libellé', 'Débit TND', 'Crédit TND', 'Devise']);
    expect(rows[1][5]).toBe('Facture été');
    expect(rows[1][6]).toBe('999999999999.999');
    expect(rows[1][7]).toBe('0.000');
  });
});

describe('IntegrationExportService.listBatches', () => {
  it('returns export actor names with the stored export period and format metadata', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(0);
    const prisma = { exportBatch: { findMany, count } } as unknown as PrismaService;
    const service = new IntegrationExportService(prisma, {} as SequenceService);

    await service.listBatches();

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({
        dateFrom: true,
        dateTo: true,
        format: true,
        exportedByUser: { select: { prenom: true, nom: true } },
      }),
    }));
  });
});
