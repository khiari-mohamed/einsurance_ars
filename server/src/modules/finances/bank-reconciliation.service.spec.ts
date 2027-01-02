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

  it('scopes duplicate lookup by bank account and allows the same reference on another account', async () => {
    const prisma: any = {
      bankMovement: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'bm-1' }),
      },
      companyBankAccount: {
        findUnique: jest.fn().mockResolvedValue({ id: 'acct-2', currency: 'TND' }),
      },
    };
    const service = new BankReconciliationService(prisma);
    await service.importBankMovements([{
      type: 'ENCAISSEMENT',
      montant: '100.000',
      currency: 'TND',
      dateValeur: '2026-01-01',
      reference: 'BANK-1',
      companyBankAccountId: 'acct-2',
    }], 'user-1');

    expect(prisma.bankMovement.findFirst).toHaveBeenCalledWith({
      where: { reference: 'BANK-1', companyBankAccountId: 'acct-2' },
    });
    expect(prisma.bankMovement.create).toHaveBeenCalled();
  });

  it('rejects same reference on the same account', async () => {
    const prisma: any = {
      bankMovement: {
        findFirst: jest.fn().mockResolvedValue({ id: 'bm-existing' }),
        create: jest.fn(),
      },
    };
    const service = new BankReconciliationService(prisma);
    const result = await service.importBankMovements([{
      type: 'ENCAISSEMENT',
      montant: '100.000',
      currency: 'TND',
      dateValeur: '2026-01-01',
      reference: 'BANK-1',
      companyBankAccountId: 'acct-1',
    }], 'user-1');

    expect(result.imported).toBe(0);
    expect(prisma.bankMovement.create).not.toHaveBeenCalled();
  });

  it('retains null-account duplicate lookup', async () => {
    const prisma: any = {
      bankMovement: {
        findFirst: jest.fn().mockResolvedValue({ id: 'bm-existing' }),
        create: jest.fn(),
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

    expect(prisma.bankMovement.findFirst).toHaveBeenCalledWith({
      where: { reference: 'BANK-1', companyBankAccountId: null },
    });
    expect(result.imported).toBe(0);
  });

  it('allows only one concurrent same-account import when the database conflicts', async () => {
    let createCalls = 0;
    const prisma: any = {
      bankMovement: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(async () => {
          createCalls += 1;
          if (createCalls === 1) return { id: 'bm-1' };
          throw { code: 'P2002' };
        }),
      },
      companyBankAccount: {
        findUnique: jest.fn().mockResolvedValue({ id: 'acct-1', currency: 'TND' }),
      },
    };
    const service = new BankReconciliationService(prisma);
    const movement = {
      type: 'ENCAISSEMENT',
      montant: '100.000',
      currency: 'TND',
      dateValeur: '2026-01-01',
      reference: 'BANK-CONCURRENT',
      companyBankAccountId: 'acct-1',
    } as any;
    const [a, b] = await Promise.all([
      service.importBankMovements([movement], 'user-1'),
      service.importBankMovements([movement], 'user-1'),
    ]);
    expect(a.imported + b.imported).toBe(1);
    expect(a.failed + b.failed).toBe(1);
  });
});
