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
    cedante: { id: 'cedante-1', code: 'CED', raisonSociale: 'Cédante', compteComptable: '411001' },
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

function journalLine(id: string, compte: string, debit: string | null, credit: string | null, reassureur?: object, cedante?: object) {
  return {
    id,
    debit,
    credit,
    currency: 'USD',
    montantDevise: debit ? '1000.000' : null,
    tauxChange: debit ? '3.100000' : null,
    libelle: `Ligne ${id}`,
    planComptable: { compte, libelle: `Compte ${compte}` },
    auxiliary: {
      id: compte === '411001' ? 'aux-cedante-1' : `aux-${id}`,
      code: compte === '411001' ? '411001' : 'AUX-1',
      libelle: 'Auxiliaire',
      cedanteId: compte === '411001' ? (cedante as { id?: string } | undefined)?.id ?? null : null,
    },
    cedante: cedante ?? null,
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
  configuredCedanteAuxiliary?: object | null;
  fiscalPeriods?: Array<{ annee: number; mois: number | null; dateDebut: Date; dateFin: Date }>;
}) {
  const prisma = {
    traiteAffaire: { findUnique: jest.fn().mockResolvedValue(options?.treaty === undefined ? treaty : options.treaty) },
    journalLine: { findMany: jest.fn().mockResolvedValue(options?.lines ?? [
      journalLine('1', '411001', '100.001', null, undefined, { id: 'cedante-1', code: 'CED', raisonSociale: 'Cédante' }),
      journalLine('2', '401001', null, '100.001', { id: 'reassureur-1', code: 'REA', raisonSociale: 'Réassureur' }),
    ]) },
    planComptable: { findMany: jest.fn().mockResolvedValue(options?.accounts ?? [{ compte: '411001' }, { compte: '401001' }]) },
    auxiliaryAccount: {
      findFirst: jest.fn().mockResolvedValue(options?.configuredCedanteAuxiliary === undefined ? {
        id: 'aux-cedante-1',
        code: '411001',
        cedanteId: 'cedante-1',
      } : options.configuredCedanteAuxiliary),
    },
    fiscalPeriod: {
      findMany: jest.fn().mockResolvedValue(options?.fiscalPeriods ?? [
        { mois: null, dateDebut: new Date('2026-01-01T00:00:00.000Z'), dateFin: new Date('2026-12-31T00:00:00.000Z') },
        ...[1,2,3,4,5,6,7,8,9,10,11,12].map((mois) => ({
          mois,
          dateDebut: new Date(Date.UTC(2026, mois - 1, 1)),
          dateFin: new Date(mois === 12 ? '2026-12-31T00:00:00.000Z' : new Date(Date.UTC(2026, mois, 0)).toISOString()),
        })),
      ]),
    },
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
      soldeCedante: '-100.001',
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

  it('rejects a period that is not an exact configured quarterly boundary', async () => {
    const { service } = createService();
    await expect(service.getTreatyStatement({
      affaireId: 'affaire-1',
      dateFrom: '2026-02-01',
      dateTo: '2026-03-31',
    })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reports incomplete mapping for a party line without an auxiliary account', async () => {
    const cedanteLine = journalLine('1', '411001', '100.000', null, undefined, {
      id: 'cedante-1',
      code: 'CED',
      raisonSociale: 'Cédante',
    });
    cedanteLine.auxiliary = null;
    const { service } = createService({ lines: [cedanteLine] });

    const result = await service.getTreatyStatement({
      affaireId: 'affaire-1',
      dateFrom: '2026-01-01',
      dateTo: '2026-03-31',
    });

    expect(result.complete).toBe(false);
    expect(result.configurationIssues.some((issue) => issue.includes('tiers validée(s)') || issue.includes('cédante'))).toBe(true);
    expect(result.soldeCedante).toBeNull();
  });

  it('calculates cédante balance independently from reinsurer movements', async () => {
    const { service } = createService({
      lines: [
        journalLine('1', '411001', '80.000', '20.000', undefined, {
          id: 'cedante-1', code: 'CED', raisonSociale: 'Cédante',
        }),
        journalLine('2', '401001', null, '100.000', {
          id: 'reassureur-1', code: 'REA', raisonSociale: 'Réassureur',
        }),
      ],
    });

    const result = await service.getTreatyStatement({
      affaireId: 'affaire-1',
      dateFrom: '2026-01-01',
      dateTo: '2026-03-31',
    });

    expect(result.totalDebit).toBe('80.000');
    expect(result.totalCredit).toBe('120.000');
    expect(result.soldeCedante).toBe('-60.000');
  });

  it('returns no cédante balance for a wrong auxiliary or missing configured auxiliary', async () => {
    const wrongAuxiliaryLine = journalLine('1', '411001', '80.000', null, undefined, {
      id: 'cedante-1', code: 'CED', raisonSociale: 'Cédante',
    });
    wrongAuxiliaryLine.auxiliary = {
      id: 'aux-other',
      code: '411999',
      libelle: 'Autre',
      cedanteId: 'cedante-1',
    };
    const wrong = createService({ lines: [wrongAuxiliaryLine] }).service;
    const wrongResult = await wrong.getTreatyStatement({
      affaireId: 'affaire-1',
      dateFrom: '2026-01-01',
      dateTo: '2026-03-31',
    });
    expect(wrongResult.soldeCedante).toBeNull();
    expect(wrongResult.balanceReason).toContain('relations cédante/auxiliaire');

    const missing = createService({ configuredCedanteAuxiliary: null }).service;
    const missingResult = await missing.getTreatyStatement({
      affaireId: 'affaire-1',
      dateFrom: '2026-01-01',
      dateTo: '2026-03-31',
    });
    expect(missingResult.soldeCedante).toBeNull();
    expect(missingResult.balanceReason).toContain('compte auxiliaire actif');
  });

  it('accepts valid annual and both semester ranges and rejects inconsistent ranges', async () => {
    const semesterTreaty = { ...treaty, periodicite: 'SEMESTRIELLE' };
    const semester = createService({ treaty: semesterTreaty }).service;
    await expect(semester.getTreatyStatement({
      affaireId: 'affaire-1',
      dateFrom: '2026-01-01',
      dateTo: '2026-06-30',
    })).resolves.toBeDefined();
    await expect(semester.getTreatyStatement({
      affaireId: 'affaire-1',
      dateFrom: '2026-01-01',
      dateTo: '2026-03-31',
    })).rejects.toBeInstanceOf(BadRequestException);

    const annualTreaty = { ...treaty, periodicite: 'ANNUELLE' };
    const annual = createService({ treaty: annualTreaty }).service;
    await expect(annual.getTreatyStatement({
      affaireId: 'affaire-1',
      dateFrom: '2026-01-01',
      dateTo: '2026-12-31',
    })).resolves.toBeDefined();
  });

  it('rejects monthly fiscal periods with gaps or overlaps', async () => {
    const annual = { annee: 2026, mois: null, dateDebut: new Date('2026-01-01T00:00:00Z'), dateFin: new Date('2026-12-31T00:00:00Z') };
    const january = { annee: 2026, mois: 1, dateDebut: new Date('2026-01-01T00:00:00Z'), dateFin: new Date('2026-01-31T00:00:00Z') };
    const februaryGap = { annee: 2026, mois: 2, dateDebut: new Date('2026-02-01T00:00:00Z'), dateFin: new Date('2026-02-15T00:00:00Z') };
    const march = { annee: 2026, mois: 3, dateDebut: new Date('2026-03-01T00:00:00Z'), dateFin: new Date('2026-03-31T00:00:00Z') };
    const { service } = createService({ fiscalPeriods: [annual, january, februaryGap, march] });

    await expect(service.getTreatyStatement({
      affaireId: 'affaire-1',
      dateFrom: '2026-01-01',
      dateTo: '2026-03-31',
    })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('supports a configured fiscal exercise beginning in April', async () => {
    const fiscalPeriods = [
      { annee: 2026, mois: null, dateDebut: new Date('2026-04-01T00:00:00Z'), dateFin: new Date('2027-03-31T00:00:00Z') },
      ...[
        ['2026-04-01', '2026-04-30', 4],
        ['2026-05-01', '2026-05-31', 5],
        ['2026-06-01', '2026-06-30', 6],
        ['2026-07-01', '2026-07-31', 7],
        ['2026-08-01', '2026-08-31', 8],
        ['2026-09-01', '2026-09-30', 9],
      ].map(([start, end, mois]) => ({
        annee: 2026,
        mois: mois as number,
        dateDebut: new Date(`${start}T00:00:00Z`),
        dateFin: new Date(`${end}T00:00:00Z`),
      })),
    ];
    const { service } = createService({ fiscalPeriods });

    await expect(service.getTreatyStatement({
      affaireId: 'affaire-1',
      dateFrom: '2026-04-01',
      dateTo: '2026-06-30',
    })).resolves.toBeDefined();
  });
});
