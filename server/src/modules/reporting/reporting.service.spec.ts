import { BadRequestException } from '@nestjs/common';
import { BordereauStatut, BordereauType, PaymentMode, SituationSoldeDirection } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ReportingService } from './reporting.service';

describe('ReportingService dashboard data', () => {
  let prisma: {
    bordereau: { findMany: jest.Mock };
  };
  let service: ReportingService;

  beforeEach(() => {
    prisma = { bordereau: { findMany: jest.fn() } };
    service = new ReportingService(prisma as unknown as PrismaService);
  });

  it('groups cession-cédante payments by affair and keeps currencies separate', async () => {
    prisma.bordereau.findMany.mockResolvedValue([
      {
        currency: 'TND',
        affaire: { numero: 'AFF-1', type: 'FACULTATIVE' },
        cedante: { raisonSociale: 'Cedante A' },
        reassureur: null,
        payments: [{ montant: '12.345' }, { montant: '2.655' }],
      },
      {
        currency: 'EUR',
        affaire: { numero: 'AFF-2', type: 'TRAITE' },
        cedante: { raisonSociale: 'Cedante B' },
        reassureur: null,
        payments: [{ montant: '7.000' }],
      },
    ]);

    const result = await service.getChiffreAffaires('affaire', 'Q1-2024');

    expect(prisma.bordereau.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        type: BordereauType.CESSION_CEDANTE,
        statut: { in: [BordereauStatut.EMIS, BordereauStatut.ACQUITTE, BordereauStatut.ARCHIVE] },
        soldeDirection: SituationSoldeDirection.CEDANTE_DOIT,
        payments: {
          some: {
            datePaiement: { gte: new Date(Date.UTC(2024, 0, 1)), lt: new Date(Date.UTC(2024, 3, 1)) },
            modePaiement: { not: PaymentMode.COMPENSATION },
          },
        },
      }),
    }));
    expect(result.totalByCurrency).toEqual([
      { currency: 'EUR', montant: 7 },
      { currency: 'TND', montant: 15 },
    ]);
    expect(result.chartDataByCurrency).toEqual({
      EUR: [{ name: 'AFF-2', montant: 7 }],
      TND: [{ name: 'AFF-1', montant: 15 }],
    });
  });

  it('uses incoming reinsurer cession bordereaux for the reinsurer view', async () => {
    prisma.bordereau.findMany.mockResolvedValue([]);

    await service.getChiffreAffaires('reassureur', '2024');

    expect(prisma.bordereau.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        type: BordereauType.CESSION_REASSUREUR,
        soldeDirection: SituationSoldeDirection.REASSUREUR_DOIT,
      }),
    }));
  });

  it('changes the grouping when the selected axis is cédante', async () => {
    prisma.bordereau.findMany.mockResolvedValue([
      {
        currency: 'TND',
        affaire: { numero: 'AFF-1', type: 'FACULTATIVE' },
        cedante: { raisonSociale: 'Cedante A' },
        reassureur: null,
        payments: [{ montant: '21.500' }],
      },
    ]);

    const result = await service.getChiffreAffaires('cedante', '2024');

    expect(result.chartDataByCurrency).toEqual({
      TND: [{ name: 'Cedante A', montant: 21.5 }],
    });
  });

  it('sums multiple linked payments and reports the remaining amount due', async () => {
    const dueDate = new Date(Date.now() - 10 * 86400000);
    prisma.bordereau.findMany.mockResolvedValue([
      {
        currency: 'TND',
        montantTotal: '100.000',
        dateLimitePaiement: dueDate,
        payments: [{ montant: '40.000' }, { montant: '5.000' }],
      },
    ]);

    const result = await service.getPrimesAging('2024');

    expect(prisma.bordereau.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        type: BordereauType.CESSION_CEDANTE,
        dateEmission: { gte: new Date(Date.UTC(2024, 0, 1)), lt: new Date(Date.UTC(2025, 0, 1)) },
      }),
      select: expect.objectContaining({
        payments: {
          where: {
            datePaiement: { lte: expect.any(Date) },
            modePaiement: { not: PaymentMode.COMPENSATION },
          },
          select: { montant: true },
        },
      }),
    }));
    expect(result.byCurrency).toEqual([
      {
        currency: 'TND',
        dues: 100,
        encaissees: 45,
        nonEncaissees: 55,
        surpaiements: 0,
        aging: { '0-30': 55 },
      },
    ]);
  });

  it('reports no outstanding or overpayment when linked payments exactly equal the due amount', async () => {
    prisma.bordereau.findMany.mockResolvedValue([
      {
        currency: 'TND',
        montantTotal: '100.000',
        dateLimitePaiement: new Date(Date.now() - 10 * 86400000),
        payments: [{ montant: '40.000' }, { montant: '60.000' }],
      },
    ]);

    const result = await service.getPrimesAging('2024');

    expect(result.byCurrency).toEqual([
      {
        currency: 'TND',
        dues: 100,
        encaissees: 100,
        nonEncaissees: 0,
        surpaiements: 0,
        aging: {},
      },
    ]);
  });

  it('reports linked payments above the due amount as a separate overpayment', async () => {
    prisma.bordereau.findMany.mockResolvedValue([
      {
        currency: 'TND',
        montantTotal: '100.000',
        dateLimitePaiement: new Date(Date.now() - 10 * 86400000),
        payments: [{ montant: '70.000' }, { montant: '45.000' }],
      },
    ]);

    const result = await service.getPrimesAging('2024');

    expect(result.byCurrency).toEqual([
      {
        currency: 'TND',
        dues: 100,
        encaissees: 115,
        nonEncaissees: 0,
        surpaiements: 15,
        aging: {},
      },
    ]);
  });

  it('does not offset one bordereau overpayment against another bordereau outstanding balance', async () => {
    prisma.bordereau.findMany.mockResolvedValue([
      {
        currency: 'TND',
        montantTotal: '100.000',
        dateLimitePaiement: null,
        payments: [{ montant: '120.000' }],
      },
      {
        currency: 'TND',
        montantTotal: '100.000',
        dateLimitePaiement: null,
        payments: [{ montant: '80.000' }],
      },
    ]);

    const result = await service.getPrimesAging('2024');

    expect(result.byCurrency).toEqual([
      {
        currency: 'TND',
        dues: 200,
        encaissees: 200,
        nonEncaissees: 20,
        surpaiements: 20,
        aging: { current: 20 },
      },
    ]);
  });

  it('rejects unknown modes and unsupported periods rather than returning misleading totals', async () => {
    await expect(service.getChiffreAffaires('unsupported', '2024')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.getChiffreAffaires('combined', 'FY2024')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.bordereau.findMany).not.toHaveBeenCalled();
  });
});
