import { BadRequestException } from '@nestjs/common';
import { SettlementService } from './settlement.service';
import { FxSens, SettlementMode } from '@prisma/client';

describe('SettlementService financial integrity', () => {
  it('rejects a zero settlement before sequence or persistence', async () => {
    const prisma: any = {};
    const service = new SettlementService(prisma, { next: jest.fn() } as any, {} as any, { resolve: jest.fn() } as any);
    await expect(service.create({
      mode: SettlementMode.PAR_AFFAIRE,
      affaireId: 'aff-1',
      montant: '0.000',
      currency: 'TND',
    }, 'user-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates foreign Settlement and FX in the same transaction', async () => {
    const tx: any = {
      settlement: {
        create: jest.fn().mockResolvedValue({ id: 'settlement-1' }),
      },
      fiscalPeriod: { findFirst: jest.fn().mockResolvedValue({ id: 'period-1' }) },
    };
    const prisma: any = {
      $transaction: jest.fn(async (callback: any) => callback(tx)),
      affaire: { findUnique: jest.fn().mockResolvedValue({ roe: '3.100000' }) },
    };
    const sequence: any = { next: jest.fn().mockResolvedValue('SET-0001') };
    const exchangeRates: any = {
      resolve: jest.fn(async (_currency: string, rate?: string) => rate === '3.100000' ? 3.1 : 3.15),
    };
    const fx: any = { compute: jest.fn().mockResolvedValue({ fxGainLossId: 'fx-1' }) };
    const service = new SettlementService(prisma, sequence, fx, exchangeRates);

    await service.create({
      mode: SettlementMode.PAR_AFFAIRE,
      affaireId: 'aff-1',
      montant: '10000.000',
      currency: 'EUR',
      tauxRealisation: '3.100000',
      tauxReglement: '3.150000',
      sens: FxSens.CREANCE,
    }, 'user-1');

    expect(tx.settlement.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        montant: '10000.000',
        montantTnd: '31500.000',
        createdByUserId: 'user-1',
      }),
    }));
    expect(fx.compute).toHaveBeenCalledWith(expect.objectContaining({
      sourceId: 'settlement-1',
      montantDevise: '10000.000',
    }), tx);
  });
});
