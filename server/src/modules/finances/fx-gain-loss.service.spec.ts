import { FxGainLossService } from './fx-gain-loss.service';
import { FxSens } from '@prisma/client';

describe('FxGainLossService exact FX calculations', () => {
  it('creates an exact 500.000 TND gain for a CREANCE at 3.150 vs 3.100', async () => {
    const gainAccount = { id: 'gain-account' };
    const bankAccount = { id: 'bank-account' };
    const prisma: any = {
      fxGainLoss: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
      planComptable: {
        findFirst: jest.fn()
          .mockResolvedValueOnce(gainAccount)
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(bankAccount),
      },
      fiscalPeriod: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(),
    };
    const tx: any = {
      journalEntry: { create: jest.fn().mockResolvedValue({ id: 'j-1' }) },
      fxGainLoss: { create: jest.fn().mockResolvedValue({ id: 'fx-1', journalEntryId: 'j-1' }) },
      settlement: { findUnique: jest.fn().mockResolvedValue({ dateSettlement: new Date('2026-01-01') }) },
      fiscalPeriod: { findFirst: jest.fn().mockResolvedValue({ id: 'period-1' }) },
    };
    prisma.$transaction.mockImplementation(async (callback: any) => callback(tx));
    const sequence: any = { next: jest.fn().mockResolvedValue('JNL-0001') };
    const service = new FxGainLossService(prisma, sequence);

    const result = await service.compute({
      montantDevise: '10000.000',
      currency: 'EUR',
      tauxRealisation: '3.100000',
      tauxReglement: '3.150000',
      sourceType: 'settlement',
      sourceId: 'settlement-1',
      sens: FxSens.CREANCE,
    });

    expect(result?.montantDiff).toBe('500.000');
    expect(tx.fxGainLoss.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        montantDevise: '10000.000',
        montantDiff: '500.000',
      }),
    }));
  });

  it('returns the existing FX record without duplicate journal creation', async () => {
    const prisma: any = {
      fxGainLoss: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'fx-1',
          journalEntryId: 'j-1',
          type: 'GAIN',
          montantDiff: '500.000',
        }),
      },
      $transaction: jest.fn(),
    };
    const service = new FxGainLossService(prisma, { next: jest.fn() } as any);
    const result = await service.compute({
      montantDevise: '10000.000',
      currency: 'EUR',
      tauxRealisation: '3.100000',
      tauxReglement: '3.150000',
      sourceType: 'settlement',
      sourceId: 'settlement-1',
      sens: FxSens.CREANCE,
    });
    expect(result?.fxGainLossId).toBe('fx-1');
  });
});
