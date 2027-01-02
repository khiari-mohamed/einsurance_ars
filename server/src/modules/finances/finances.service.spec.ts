import { BadRequestException } from '@nestjs/common';
import { FinancesService } from './finances.service';
import { FinancialPartyType } from '@prisma/client';

function createService() {
  const prisma: any = {
    $transaction: jest.fn(),
    encaissement: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    decaissement: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    lettrageItem: { count: jest.fn().mockResolvedValue(0) },
    reassureur: { findUnique: jest.fn() },
    affaire: { findUnique: jest.fn() },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  prisma.$transaction.mockImplementation(async (callback: any) => callback(prisma));
  const sequence: any = { next: jest.fn().mockResolvedValue('ENC-0001') };
  const fx: any = {};
  const aml: any = {
    checkEncaissement: jest.fn().mockResolvedValue({ flagged: false }),
    checkDecaissement: jest.fn().mockResolvedValue({ flagged: false }),
  };
  const exchangeRates: any = { resolve: jest.fn().mockResolvedValue(1) };
  return {
    service: new FinancesService(prisma, sequence, fx, aml, exchangeRates),
    prisma,
  };
}

describe('FinancesService financial movement integrity', () => {
  it('rejects a zero Encaissement before creating a sequence or record', async () => {
    const { service, prisma } = createService();
    await expect(service.createEncaissement({
      partyType: FinancialPartyType.CEDANTE,
      nature: 'PREMIUM_PAYMENT',
      cedanteId: 'ced-1',
      montant: '0.000',
      currency: 'TND',
    }, 'user-1')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.encaissement.create).not.toHaveBeenCalled();
  });

  it('returns an existing Encaissement for an idempotency retry', async () => {
    const { service, prisma } = createService();
    const existing = { id: 'enc-1', idempotencyKey: 'idem-1' };
    prisma.encaissement.findUnique.mockResolvedValue(existing);
    await expect(service.createEncaissement({
      partyType: FinancialPartyType.CEDANTE,
      nature: 'PREMIUM_PAYMENT',
      cedanteId: 'ced-1',
      montant: '100.000',
      idempotencyKey: 'idem-1',
    }, 'user-1')).resolves.toBe(existing);
  });

  it('creates exact millime Encaissement and records creator', async () => {
    const { service, prisma } = createService();
    prisma.encaissement.findUnique.mockResolvedValue(null);
    prisma.encaissement.create.mockResolvedValue({ id: 'enc-1', montant: '100.125' });
    await service.createEncaissement({
      partyType: FinancialPartyType.CEDANTE,
      nature: 'PREMIUM_PAYMENT',
      cedanteId: 'ced-1',
      montant: '100.125',
      currency: 'TND',
    }, 'user-1');
    expect(prisma.encaissement.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        montant: '100.125',
        montantTnd: '100.125',
        createdByUserId: 'user-1',
        cedanteId: 'ced-1',
      }),
    }));
  });

  it('rejects editing a validated Encaissement', async () => {
    const { service, prisma } = createService();
    prisma.encaissement.findUnique.mockResolvedValue({
      id: 'enc-1',
      isValidated: true,
      partyType: FinancialPartyType.CEDANTE,
      cedanteId: 'ced-1',
      montant: '100.000',
      currency: 'TND',
      dateEncaissement: new Date(),
    });
    await expect(service.updateEncaissement('enc-1', { montant: '90.000' }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('records Decaissement executor', async () => {
    const { service, prisma } = createService();
    prisma.decaissement.findUnique.mockResolvedValue({
      id: 'dec-1',
      statut: 'APPROUVE',
      currency: 'TND',
    });
    prisma.decaissement.update.mockResolvedValue({
      id: 'dec-1',
      statut: 'EXECUTE',
      executedByUserId: 'user-1',
    });
    await service.executeDecaissement('dec-1', 'user-1');
    expect(prisma.decaissement.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        statut: 'EXECUTE',
        executedByUserId: 'user-1',
      }),
    }));
  });
});
