import { BadRequestException } from '@nestjs/common';
import { FourStepPaymentService } from './four-step-payment.service';

describe('FourStepPaymentService source reconciliation', () => {
  it('rejects an inconsistent aggregate before creating movements', async () => {
    const tx: any = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      affaire: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'aff-1',
          numero: 'AFF-1',
          type: 'FACULTATIVE',
          statut: 'PLACEMENT_REALISE',
          modePaiement: 'PAR_AFFAIRE',
          currency: 'TND',
          roe: null,
          cedanteId: 'ced-1',
          facultativeData: {
            payeurPrime: 'CEDANTE',
            assureId: 'assure-1',
            primeCedee: '100.000',
            commissionCedante: '20.000',
          },
          reassureurs: [{
            reassureurId: 'rea-1',
            partPct: '50.0000',
            primeBrute: '50.000',
            commissionCedante: '10.000',
            commissionMode: 'CALCULABLE',
            commissionArs: '5.000',
            commissionForfait: null,
            primeNetteReassureur: '40.000',
            reassureur: { code: 'REA', raisonSociale: 'REA', bankAccounts: [] },
          }],
          cedante: { id: 'ced-1', raisonSociale: 'CED', bankAccounts: [] },
        }),
      },
      encaissement: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      decaissement: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      auditLog: { create: jest.fn() },
    };
    const prisma: any = {
      $transaction: jest.fn(async (callback: any) => callback(tx)),
    };
    const sequence: any = { next: jest.fn() };
    const exchangeRates: any = { resolve: jest.fn().mockResolvedValue(1) };
    const service = new FourStepPaymentService(prisma, sequence, exchangeRates);

    await expect(service.executeForAffaire('aff-1', 'user-1'))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(tx.encaissement.create).not.toHaveBeenCalled();
    expect(tx.decaissement.create).not.toHaveBeenCalled();
  });
});
