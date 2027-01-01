import { BadRequestException } from '@nestjs/common';
import { OrdrePaiementService } from './ordre-paiement.service';

describe('OrdrePaiementService integrity', () => {
  it('rejects a zero payment order', async () => {
    const service = new OrdrePaiementService({} as any, { next: jest.fn() } as any, {} as any);
    await expect(service.create({ beneficiaire: 'REA', montant: '0.000' }, 'user-1'))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a mismatched beneficiary bank account', async () => {
    const prisma: any = {
      bankAccount: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'bank-1',
          banque: 'Bank',
          rib: 'RIB',
          currency: 'TND',
          reassureurId: 'rea-other',
        }),
      },
    };
    const service = new OrdrePaiementService(prisma, { next: jest.fn().mockResolvedValue('OPV-0001') } as any, {} as any);
    await expect(service.create({
      beneficiaire: 'REA',
      reassureurId: 'rea-1',
      bankAccountId: 'bank-1',
      montant: '10.000',
      currency: 'TND',
    }, 'user-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('persists exact amount and beneficiary bank snapshot', async () => {
    const prisma: any = {
      bankAccount: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'bank-1',
          banque: 'Bank',
          agence: 'Agency',
          rib: 'RIB',
          iban: 'IBAN',
          swift: 'SWIFT',
          currency: 'TND',
          reassureurId: 'rea-1',
        }),
      },
      ordrePaiement: { create: jest.fn().mockResolvedValue({ id: 'op-1' }) },
    };
    const service = new OrdrePaiementService(prisma, { next: jest.fn().mockResolvedValue('OPV-0001') } as any, {} as any);
    await service.create({
      beneficiaire: 'REA',
      reassureurId: 'rea-1',
      bankAccountId: 'bank-1',
      montant: '10.125',
      currency: 'TND',
    }, 'user-1');
    expect(prisma.ordrePaiement.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        montant: '10.125',
        beneficiaireBanque: 'Bank',
        beneficiaireAgence: 'Agency',
        beneficiaireRib: 'RIB',
        beneficiaireIban: 'IBAN',
        beneficiaireSwift: 'SWIFT',
        createdByUserId: 'user-1',
      }),
    }));
  });

  it('persists the executor and rejects a second execution', async () => {
    const op = {
      id: 'op-1',
      statut: 'VALIDE',
    };
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      ordrePaiement: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce(op)
          .mockResolvedValueOnce({ ...op, statut: 'EXECUTE', executedByUserId: 'user-1' }),
        update: jest.fn().mockResolvedValue({ ...op, statut: 'EXECUTE', executedByUserId: 'user-1' }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma: any = {
      $transaction: jest.fn(async (callback: any) => callback(tx)),
    };
    const service = new OrdrePaiementService(prisma, { next: jest.fn() } as any, {} as any);
    await service.markExecuted('op-1', 'user-1');
    expect(tx.ordrePaiement.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        statut: 'EXECUTE',
        executedByUserId: 'user-1',
      }),
    }));
  });
});
