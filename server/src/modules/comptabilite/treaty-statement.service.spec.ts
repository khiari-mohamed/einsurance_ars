import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { FiscalPeriodService } from './fiscal-period.service';
import { ComptabiliteService } from './comptabilite.service';

const treaty = {
  id: 'traite-1',
  affaireId: 'affaire-1',
  referenceTraite: 'TR-2026',
  periodicite: 'TRIMESTRIELLE',
  commissionLiquidationArs: '125.500',
  accountRubriques: [
    { id: 'rubrique-1', rubrique: 'Compte cédante', compteReference: '411001', ordre: 1 },
    { id: 'rubrique-2', rubrique: 'Compte réassureur', compteReference: '401001', ordre: 2 },
  ],
  affaire: {
    numero: 'AFF-2026-1',
    currency: 'USD',
    cedante: { id: 'cedante-1', code: 'CED', raisonSociale: 'Cédante' },
    reassureurs: [{
      reassureurId: 'reassureur-1',
      partPct: '40.0000',
      isLeader: true,
      reassureur: { id: 'reassureur-1', code: 'REA', raisonSociale: 'Réassureur' },
    }],
  },
  sections: [{
    libelle: 'Section A',
    placements: [{
      reassureurId: 'reassureur-2',
      partPct: '60.0000',
      isLeader: false,
      reassureur: { id: 'reassureur-2', code: 'REA2', raisonSociale: 'Réassureur 2' },
    }],
  }],
};

function journalLine(id: string, compte: string, debit: string | null, credit: string | null, reassureur?: object) {
  return {
    id,
    debit,
    credit,
    currency: 'USD',
    montantDevise: debit ? '1000.000' : null,
    tauxChange: debit ? '3.100000' : null,
    libelle: `Ligne ${id}`,
    planComptable: { compte, libelle: `Compte ${compte}` },
    auxiliary: { code: 'AUX-1', libelle: 'Auxiliaire' },
    cedante: null,
    reassureur: reassureur ?? null,
    journalEntry: {
      id: `entry-${id}`,
      numero: `JNL-${id}`,
      dateEcriture: new Date('2026-02-15T00:00:00.000Z'),
      codeJournal: 'VTE',
      pieceComptable: `PIECE-${id}`,
    },
  };
}

function createService(options?: {
  treaty?: typeof treaty | null;
  lines?: ReturnType<typeof journalLine>[];
  accounts?: Array<{ compte: string }>;
}) {
  const prisma = {
    traiteAffaire: { findUnique: jest.fn().mockResolvedValue(options?.treaty === undefined ? treaty : options.treaty) },
    journalLine: { findMany: jest.fn().mockResolvedValue(options?.lines ?? [
      journalLine('1', '411001', '100.001', null),
      journalLine('2', '401001', null, '100.001', { id: 'reassureur-1', code: 'REA', raisonSociale: 'Réassureur' }),
    ]) },
    planComptable: { findMany: jest.fn().mockResolvedValue(options?.accounts ?? [{ compte: '411001' }, { compte: '401001' }]) },
  } as unknown as PrismaService;
  const service = new ComptabiliteService(prisma, {} as FiscalPeriodService);
  return { service, prisma };
}

describe('ComptabiliteService.getTreatyStatement', () => {
  it('uses only validated accounting lines and preserves exact decimals and configured participation data', async () => {
    const { service, prisma } = createService();

    const result = await service.getTreatyStatement({
      affaireId: 'affaire-1',
      dateFrom: '2026-01-01',
      dateTo: '2026-03-31',
    });

    expect(prisma.journalLine.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        journalEntry: expect.objectContaining({
          statut: 'VALIDE',
          dateEcriture: {
            gte: new Date('2026-01-01T00:00:00.000Z'),
            lte: new Date('2026-03-31T00:00:00.000Z'),
          },
        }),
      }),
    }));
    expect(result).toMatchObject({
      treaty: {
        referenceTraite: 'TR-2026',
        currency: 'USD',
        commissionLiquidationArs: '125.500',
        participations: [
          { source: 'AFFAIRE', partPct: '40.0000' },
          { source: 'SECTION', section: 'Section A', partPct: '60.0000' },
        ],
      },
      rubriques: [
        { compteReference: '411001', debit: '100.001', credit: '0.000' },
        { compteReference: '401001', debit: '0.000', credit: '100.001' },
      ],
      totalDebit: '100.001',
      totalCredit: '100.001',
      soldeCedante: '0.000',
      complete: true,
      hasSectionPlacements: true,
      lines: [
        { montantDevise: '1000.000', tauxChange: '3.100000', debit: '100.001' },
        { montantDevise: null, credit: '100.001' },
      ],
    });
  });

  it('does not map unmatched account lines or calculate a balance from an incomplete rubric mapping', async () => {
    const { service } = createService({
      lines: [
        journalLine('1', '411001', '100.000', null),
        journalLine('2', '705001', null, '100.000'),
      ],
    });

    const result = await service.getTreatyStatement({
      affaireId: 'affaire-1',
      dateFrom: '2026-01-01',
      dateTo: '2026-03-31',
    });

    expect(result.complete).toBe(false);
    expect(result.soldeCedante).toBeNull();
    expect(result.configurationIssues).toContain('1 ligne(s) validée(s) ne correspondent pas à une rubrique comptable unique.');
    expect(result.lines[1].rubriqueId).toBeNull();
  });

  it('rejects invalid date ranges and unknown treaties', async () => {
    const { service } = createService();
    await expect(service.getTreatyStatement({
      affaireId: 'affaire-1',
      dateFrom: '2026-02-01',
      dateTo: '2026-01-01',
    })).rejects.toBeInstanceOf(BadRequestException);

    const missingTreaty = createService({ treaty: null }).service;
    await expect(missingTreaty.getTreatyStatement({
      affaireId: 'unknown',
      dateFrom: '2026-01-01',
      dateTo: '2026-03-31',
    })).rejects.toBeInstanceOf(NotFoundException);
  });
});
