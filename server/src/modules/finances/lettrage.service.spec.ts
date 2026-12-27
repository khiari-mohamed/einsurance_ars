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
});
