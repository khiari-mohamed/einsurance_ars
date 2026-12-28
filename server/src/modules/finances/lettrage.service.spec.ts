import { BadRequestException } from '@nestjs/common';
import { LettrageService } from './lettrage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';

function createService(encaissement: any) {
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    encaissement: {
      findUnique: jest.fn().mockResolvedValue(encaissement),
    },
    bordereauPayment: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'payment-1' }),
    },
    lettrageItem: { findMany: jest.fn().mockResolvedValue([]) },
    bordereau: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'bord-1', numero: 'BDR-1', statut: 'EMIS', montantTotal: '100.000', montantRegle: '0.000', cedanteId: 'ced-1', currency: 'TND' },
      ]),
      findUnique: jest.fn().mockResolvedValue({
        id: 'bord-1', numero: 'BDR-1', statut: 'EMIS', montantTotal: '100.000', montantRegle: '0.000', cedanteId: 'ced-1', currency: 'TND',
      }),
      update: jest.fn().mockResolvedValue({ montantRegle: '50.000', montantTotal: '100.000' }),
    },
    reassureur: { findUnique: jest.fn().mockResolvedValue(null) },
    lettrage: {
      create: jest.fn().mockResolvedValue({
        id: 'lettrage-1',
        items: [{ id: 'item-1', bordereauId: 'bord-1' }],
      }),
    },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: jest.fn((callback) => callback(tx)),
  } as unknown as PrismaService;
  const sequence = { next: jest.fn().mockResolvedValue('LET-1') } as unknown as SequenceService;
  return { service: new LettrageService(prisma, sequence), tx };
}

describe('LettrageService settlement integrity', () => {
  it('rejects an unreconciled Encaissement', async () => {
    const { service } = createService({
      id: 'enc-1',
      montant: '100.000',
      isValidated: true,
      validatedAt: new Date(),
      validatedByUserId: 'user-1',
      bankMovementId: 'bank-1',
      bankMovement: { isReconciled: false },
      cedanteId: 'ced-1',
      currency: 'TND',
    });

    await expect(service.lettre({
      encaissementId: 'enc-1',
      matches: [{ bordereauId: 'bord-1', montant: '50.000' }],
    })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts exact millime allocation for a reconciled Encaissement', async () => {
    const { service, tx } = createService({
      id: 'enc-1',
      montant: '100.000',
      isValidated: true,
      validatedAt: new Date(),
      validatedByUserId: 'user-1',
      bankMovementId: 'bank-1',
      bankMovement: { isReconciled: true },
      dateEncaissement: new Date('2026-01-01T00:00:00Z'),
      reference: 'ENC-1',
      partyType: 'CEDANTE',
      cedanteId: 'ced-1',
      currency: 'TND',
    });

    await expect(service.lettre({
      encaissementId: 'enc-1',
      matches: [{ bordereauId: 'bord-1', montant: '50.000' }],
    })).resolves.toBeDefined();
    expect(tx.lettrage.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ montantLettre: '50.000', residuel: '50.000', isComplete: false }),
    }));
  });

  it('rejects an Encaissement owned by another cédante', async () => {
    const { service } = createService({
      id: 'enc-1',
      montant: '100.000',
      partyType: 'CEDANTE',
      cedanteId: 'ced-other',
      currency: 'TND',
      isValidated: true,
      validatedAt: new Date(),
      validatedByUserId: 'user-1',
      bankMovementId: 'bank-1',
      bankMovement: { isReconciled: true },
    });

    await expect(service.lettre({
      encaissementId: 'enc-1',
      cedanteId: 'ced-1',
      matches: [{ bordereauId: 'bord-1', montant: '50.000' }],
    })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a currency mismatch', async () => {
    const { service, tx } = createService({
      id: 'enc-1',
      montant: '100.000',
      partyType: 'CEDANTE',
      cedanteId: 'ced-1',
      currency: 'EUR',
      isValidated: true,
      validatedAt: new Date(),
      validatedByUserId: 'user-1',
      bankMovementId: 'bank-1',
      bankMovement: { isReconciled: true },
    });
    tx.bordereau.findMany.mockResolvedValue([
      { id: 'bord-1', numero: 'BDR-1', statut: 'EMIS', montantTotal: '100.000', montantRegle: '0.000', cedanteId: 'ced-1', currency: 'TND' },
    ]);
    tx.bordereau.findUnique.mockResolvedValue({
      id: 'bord-1', numero: 'BDR-1', statut: 'EMIS', montantTotal: '100.000', montantRegle: '0.000', cedanteId: 'ced-1', currency: 'TND',
    });

    await expect(service.lettre({
      encaissementId: 'enc-1',
      cedanteId: 'ced-1',
      matches: [{ bordereauId: 'bord-1', montant: '50.000' }],
    })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('counts a historical unprojected LettrageItem against Encaissement availability', async () => {
    const { service, tx } = createService({
      id: 'enc-1',
      montant: '100.000',
      partyType: 'CEDANTE',
      cedanteId: 'ced-1',
      currency: 'TND',
      isValidated: true,
      validatedAt: new Date(),
      validatedByUserId: 'user-1',
      bankMovementId: 'bank-1',
      bankMovement: { isReconciled: true },
    });
    tx.lettrageItem.findMany.mockResolvedValue([
      { id: 'item-old', montant: '60.000', bordereauPayments: [] },
    ]);

    await expect(service.lettre({
      encaissementId: 'enc-1',
      cedanteId: 'ced-1',
      matches: [{ bordereauId: 'bord-1', montant: '50.000' }],
    })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('LettrageService historical allocation diagnostic', () => {
  function createDiagnosticService(rows: any[] = [], duplicateRows: any[] = []) {
    const tx: any = {
      lettrageItem: {
        count: jest.fn()
          .mockResolvedValueOnce(rows.length)
          .mockResolvedValueOnce(rows.filter((row) => row.bordereauPayments?.length > 0).length)
          .mockResolvedValueOnce(rows.length)
          .mockResolvedValueOnce(0)
          .mockResolvedValueOnce(rows.filter((row) => !row.encaissementId && !row.decaissementId).length),
        aggregate: jest.fn().mockResolvedValue({
          _sum: { montant: rows.length ? '75.123' : null },
        }),
        groupBy: jest.fn()
          .mockResolvedValueOnce([
            { encaissementId: 'enc-1', _sum: { montant: '50.123' } },
          ])
          .mockResolvedValueOnce([
            { decaissementId: 'dec-1', _sum: { montant: '25.000' } },
          ]),
        findMany: jest.fn().mockResolvedValue(rows),
      },
      bordereauPayment: {
        count: jest.fn()
          .mockResolvedValueOnce(2)
          .mockResolvedValueOnce(rows.length),
        groupBy: jest.fn().mockResolvedValue(duplicateRows),
      },
    };
    const prisma = {
      $transaction: jest.fn((callback) => callback(tx)),
    } as unknown as PrismaService;
    const sequence = { next: jest.fn() } as unknown as SequenceService;
    return new LettrageService(prisma, sequence);
  }

  it('returns separate total and page counts and exact page data', async () => {
    const service = createDiagnosticService([
      {
        id: 'item-1',
        lettrageId: 'let-1',
        bordereauId: 'bord-1',
        encaissementId: 'enc-1',
        decaissementId: null,
        montant: '50.123',
        isLettre: true,
        lettreAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);

    const result = await service.diagnoseHistoricalAllocations(1, 100);

    expect(result.totalUnresolved).toBe(1);
    expect(result.pageResultCount).toBe(1);
    expect(result.unprojectedAmount).toBe('75.123');
    expect(result.hasNextPage).toBe(false);
  });

  it('reports duplicate projections and movement grouping', async () => {
    const service = createDiagnosticService([], [
      { lettrageItemId: 'item-1', _count: { _all: 2 } },
    ]);

    const result = await service.diagnoseHistoricalAllocations();

    expect(result.duplicateProjectionCount).toBe(1);
    expect(result.duplicateProjectionItemIds).toEqual(['item-1']);
    expect(result.byEncaissement).toEqual([
      { movementId: 'enc-1', amount: '50.123' },
    ]);
    expect(result.byDecaissement).toEqual([
      { movementId: 'dec-1', amount: '25.000' },
    ]);
  });

  it('bounds invalid page and limit values safely', async () => {
    const service = createDiagnosticService([]);
    await expect(service.diagnoseHistoricalAllocations(-10, 5000)).resolves.toMatchObject({
      page: 1,
      limit: 1000,
      totalPages: 0,
    });
  });

  it('does not mutate records while producing the diagnostic', async () => {
    const service = createDiagnosticService([]);
    const result = await service.diagnoseHistoricalAllocations();
    expect(result.unresolved).toEqual([]);
  });
});
