import { BankReconciliationService } from './bank-reconciliation.service';

describe('BankReconciliationService import uniqueness', () => {
  it('reports a concurrent unique-reference conflict without creating a duplicate', async () => {
    const prisma: any = {
      bankMovement: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockRejectedValue({ code: 'P2002' }),
      },
    };
    const service = new BankReconciliationService(prisma);
    const result = await service.importBankMovements([{
      type: 'ENCAISSEMENT',
      montant: '100.000',
      currency: 'TND',
      dateValeur: '2026-01-01',
      reference: 'BANK-1',
    }], 'user-1');

    expect(result).toMatchObject({ total: 1, imported: 0, failed: 1 });
    expect(result.results[0].error).toMatch(/déjà importée/);
  });

  it('rejects a zero movement import before persistence', async () => {
    const prisma: any = {
      bankMovement: { findFirst: jest.fn(), create: jest.fn() },
    };
    const service = new BankReconciliationService(prisma);
    const result = await service.importBankMovements([{
      type: 'ENCAISSEMENT',
      montant: '0.000',
      currency: 'TND',
      dateValeur: '2026-01-01',
      reference: 'BANK-ZERO',
    }], 'user-1');
    expect(result.imported).toBe(0);
    expect(prisma.bankMovement.create).not.toHaveBeenCalled();
  });
});
