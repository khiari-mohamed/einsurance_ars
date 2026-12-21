import { CommissionMode, ReassuranceType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TreatyCalculatorService } from '../affaires/traites/treaty-calculator.service';
import { AccountingEngineService } from './accounting-engine.service';

describe('AccountingEngineService facultative passation', () => {
  it('identifies the official FAC CDC rounding mismatch through the accounting path', async () => {
    const cdcRows = [
      ['CICA RE', '3816.445', '1240.345', '152.658', '2423.443'],
      ['SEN RE', '1431.167', '465.129', '57.247', '908.791'],
      ['NCA RE', '1431.167', '465.129', '57.247', '908.791'],
      ['GHANA RE', '1431.167', '465.129', '57.247', '908.791'],
    ] as const;
    const affaire = {
      id: 'affaire-cdc',
      numero: 'AFF-CDC',
      currency: 'TND',
      cedanteId: 'cedante-1',
      cedante: { compteComptable: null, raisonSociale: 'Cédante' },
      facultativeData: {
        reassuranceType: ReassuranceType.PROPORTIONNEL,
        primeCedee: '8109.946',
        nonProportionalLines: [],
      },
      reassureurs: cdcRows.map(([code, primeBrute, commissionCedante, commissionArs, primeNetteReassureur]) => ({
        reassureurId: code,
        primeBrute,
        commissionCedante,
        commissionArs,
        primeNetteReassureur,
        reassureur: { code, compteComptable: null, raisonSociale: code },
      })),
    };
    const prisma = {
      affaire: { findUniqueOrThrow: jest.fn().mockResolvedValue(affaire) },
    } as unknown as PrismaService;
    const service = new AccountingEngineService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.generateForFacultativeAffaire('affaire-cdc')).rejects.toThrow(
      "Le placement de CICA RE n'est pas équilibré",
    );
  });

  it('creates journal amounts as exact millime strings', async () => {
    const journalEntryCreate = jest.fn().mockResolvedValue({ id: 'entry-1', numero: 'JNL-0001' });
    const affaire = {
      id: 'affaire-1',
      numero: 'AFF-0001',
      currency: 'TND',
      cedanteId: 'cedante-1',
      cedante: { compteComptable: null, raisonSociale: 'Cédante' },
      facultativeData: { reassuranceType: ReassuranceType.PROPORTIONNEL, primeCedee: '0.300' },
      reassureurs: [
        {
          reassureurId: 'reassureur-1',
          commissionArs: '0.001',
          primeBrute: '0.100',
          commissionCedante: '0.010',
          primeNetteReassureur: '0.089',
          reassureur: { code: 'R1', compteComptable: null, raisonSociale: 'Réassureur 1' },
        },
        {
          reassureurId: 'reassureur-2',
          commissionArs: '0.002',
          primeBrute: '0.200',
          commissionCedante: '0.020',
          primeNetteReassureur: '0.178',
          reassureur: { code: 'R2', compteComptable: null, raisonSociale: 'Réassureur 2' },
        },
      ],
    };
    const tx = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn().mockResolvedValue(0),
      affaire: { findUniqueOrThrow: jest.fn().mockResolvedValue(affaire) },
      journalEntry: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: journalEntryCreate,
      },
    };
    const prisma = {
      affaire: { findUniqueOrThrow: jest.fn().mockResolvedValue(affaire) },
      journalEntry: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      planComptable: { findFirst: jest.fn().mockResolvedValue({ id: 'account-1' }) },
      $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    const fiscalPeriod = { lockOpenPeriod: jest.fn().mockResolvedValue('period-1') };
    const sequence = { next: jest.fn().mockResolvedValue('JNL-0001') };
    const auxiliary = {
      createForCedante: jest.fn().mockResolvedValue(undefined),
      createForReassureur: jest.fn().mockResolvedValue(undefined),
    };
    const service = new AccountingEngineService(
      prisma,
      fiscalPeriod as never,
      sequence as never,
      auxiliary as never,
      {} as never,
    );

    await expect(service.generateForFacultativeAffaire('affaire-1')).resolves.toBe('entry-1');

    expect(journalEntryCreate.mock.calls[0][0].data.lines.create).toEqual([
      expect.objectContaining({ debit: '0.270', credit: null }),
      expect.objectContaining({ debit: null, credit: '0.003' }),
      expect.objectContaining({ debit: null, credit: '0.089' }),
      expect.objectContaining({ debit: null, credit: '0.178' }),
    ]);
  });

  it('uses XOL layer placements instead of the empty header list and balances the parent aggregate', async () => {
    const journalEntryCreate = jest.fn().mockResolvedValue({ id: 'entry-xol', numero: 'JNL-0002' });
    const layerPlacement = {
      reassureurId: 'reassureur-xol',
      primePourOrdre: '100.000',
      commissionCedante: '10.000',
      commissionArs: '5.000',
      primeNette: '85.000',
      reassureur: { code: 'XOL1', compteComptable: null, raisonSociale: 'XOL Re' },
    };
    const affaire = {
      id: 'affaire-xol',
      numero: 'AFF-XOL',
      currency: 'TND',
      cedanteId: 'cedante-1',
      cedante: { compteComptable: null, raisonSociale: 'Cédante' },
      facultativeData: {
        reassuranceType: ReassuranceType.NON_PROPORTIONNEL,
        primeCedee: '100.000',
        commissionCedante: '10.000',
        nonProportionalLines: [{ placements: [layerPlacement] }],
      },
      reassureurs: [],
    };
    const tx = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn().mockResolvedValue(0),
      affaire: { findUniqueOrThrow: jest.fn().mockResolvedValue(affaire) },
      journalEntry: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: journalEntryCreate,
      },
    };
    const prisma = {
      affaire: { findUniqueOrThrow: jest.fn().mockResolvedValue(affaire) },
      planComptable: { findFirst: jest.fn().mockResolvedValue({ id: 'account-1' }) },
      $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    const auxiliary = {
      createForCedante: jest.fn().mockResolvedValue(undefined),
      createForReassureur: jest.fn().mockResolvedValue(undefined),
    };
    const service = new AccountingEngineService(
      prisma,
      { lockOpenPeriod: jest.fn().mockResolvedValue('period-1') } as never,
      { next: jest.fn().mockResolvedValue('JNL-0002') } as never,
      auxiliary as never,
      {} as never,
    );

    await expect(service.generateForFacultativeAffaire('affaire-xol')).resolves.toBe('entry-xol');

    expect(journalEntryCreate.mock.calls[0][0].data.lines.create).toEqual([
      expect.objectContaining({ debit: '90.000', credit: null }),
      expect.objectContaining({ debit: null, credit: '5.000' }),
      expect.objectContaining({ debit: null, credit: '85.000', reassureurId: 'reassureur-xol' }),
    ]);
  });
});

describe('AccountingEngineService treaty situation passation', () => {
  it('blocks section placements until ARS confirms a situation-period allocation rule', async () => {
    const journalEntryCreate = jest.fn().mockResolvedValue({ id: 'entry-treaty', numero: 'JNL-0003' });
    const reassurer = { code: 'R1', compteComptable: null, raisonSociale: 'Réassureur 1' };
    const situation = {
      id: 'situation-1',
      reference: 'SIT-001',
      totalDebit: '170.000',
      currency: 'TND',
      cedanteId: 'cedante-1',
      cedante: { compteComptable: null, raisonSociale: 'Cédante' },
      traiteId: 'traite-1',
      traite: {
        reassuranceType: ReassuranceType.PROPORTIONNEL,
        tauxCommissionCedante: '10.0000',
        affaire: { id: 'affaire-treaty', reassureurs: [] },
        sections: [{
          libelle: 'Section A',
          primePrevisionnelle: '1000.000',
          placements: [{
            reassureurId: 'reassureur-1',
            partPct: '17.0000',
            tauxCommissionCedante: null,
            tauxCommissionArs: '5.0000',
            reassureur: reassurer,
          }],
        }],
        nonProportionalLines: [],
      },
    };
    const tx = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn().mockResolvedValue(0),
      journalEntry: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: journalEntryCreate,
      },
    };
    const prisma = {
      situation: { findUnique: jest.fn().mockResolvedValue(situation) },
      planComptable: { findFirst: jest.fn().mockResolvedValue({ id: 'account-1' }) },
      $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    const auxiliary = { createForCedante: jest.fn(), createForReassureur: jest.fn() };
    const service = new AccountingEngineService(
      prisma,
      { getOrCreateCurrent: jest.fn().mockResolvedValue({ id: 'period-1' }) } as never,
      { next: jest.fn().mockResolvedValue('JNL-0003') } as never,
      auxiliary as never,
      {} as never,
    );

    await expect(service.generateForTraiteSituation('situation-1')).rejects.toThrow(
      'La passation du traité par situation est suspendue',
    );
    expect(journalEntryCreate).not.toHaveBeenCalled();
    expect(auxiliary.createForReassureur).not.toHaveBeenCalled();
  });

  it('blocks treaty XOL until ARS confirms a situation-period allocation rule', async () => {
    const journalEntryCreate = jest.fn().mockResolvedValue({ id: 'entry-treaty-xol', numero: 'JNL-0004' });
    const reassureur = { code: 'XOL1', compteComptable: null, raisonSociale: 'Réassureur XOL' };
    const situation = {
      id: 'situation-xol',
      reference: 'SIT-XOL',
      totalDebit: '100.000',
      currency: 'TND',
      cedanteId: 'cedante-1',
      cedante: { compteComptable: null, raisonSociale: 'Cédante' },
      traiteId: 'traite-xol',
      traite: {
        reassuranceType: ReassuranceType.NON_PROPORTIONNEL,
        affaire: { id: 'affaire-treaty-xol', reassureurs: [] },
        sections: [],
        nonProportionalLines: [{
          ordre: 1,
          placements: [{
            reassureurId: 'reassureur-xol',
            primePourOrdre: '100.000',
            commissionCedante: '10.000',
            commissionArs: '5.000',
            primeNette: '85.000',
            reassureur,
          }],
        }],
      },
    };
    const tx = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn().mockResolvedValue(0),
      journalEntry: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: journalEntryCreate,
      },
    };
    const prisma = {
      situation: { findUnique: jest.fn().mockResolvedValue(situation) },
      planComptable: { findFirst: jest.fn().mockResolvedValue({ id: 'account-1' }) },
      $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    const auxiliary = { createForCedante: jest.fn(), createForReassureur: jest.fn() };
    const service = new AccountingEngineService(
      prisma,
      { getOrCreateCurrent: jest.fn().mockResolvedValue({ id: 'period-1' }) } as never,
      { next: jest.fn().mockResolvedValue('JNL-0004') } as never,
      auxiliary as never,
      {} as never,
    );

    await expect(service.generateForTraiteSituation('situation-xol')).rejects.toThrow(
      'La passation du traité par situation est suspendue',
    );
    expect(journalEntryCreate).not.toHaveBeenCalled();
    expect(auxiliary.createForReassureur).not.toHaveBeenCalled();
  });

  it('blocks a header placement that does not cover the authoritative situation debit', async () => {
    const journalEntryCreate = jest.fn();
    const reassurer = { code: 'R1', compteComptable: null, raisonSociale: 'Réassureur 1' };
    const situation = {
      id: 'situation-partial',
      reference: 'SIT-PARTIAL',
      totalDebit: '170.000',
      currency: 'TND',
      cedanteId: 'cedante-1',
      cedante: { compteComptable: null, raisonSociale: 'Cédante' },
      traiteId: 'traite-partial',
      traite: {
        reassuranceType: ReassuranceType.PROPORTIONNEL,
        tauxCommissionCedante: '0',
        affaire: {
          id: 'affaire-partial',
          reassureurs: [{
            reassureurId: 'reassureur-1',
            partPct: '17',
            commissionMode: CommissionMode.CALCULABLE,
            tauxCommissionArs: '0',
            commissionForfait: null,
            reassureur: reassurer,
          }],
        },
        sections: [],
        nonProportionalLines: [],
      },
    };
    const tx = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn().mockResolvedValue(0),
      journalEntry: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: journalEntryCreate,
      },
    };
    const prisma = {
      situation: { findUnique: jest.fn().mockResolvedValue(situation) },
      planComptable: { findFirst: jest.fn().mockResolvedValue({ id: 'account-1' }) },
      $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    const auxiliary = { createForCedante: jest.fn(), createForReassureur: jest.fn() };
    const service = new AccountingEngineService(
      prisma,
      { getOrCreateCurrent: jest.fn().mockResolvedValue({ id: 'period-1' }) } as never,
      { next: jest.fn().mockResolvedValue('JNL-0005') } as never,
      auxiliary as never,
      new TreatyCalculatorService(),
    );

    await expect(service.generateForTraiteSituation('situation-partial')).rejects.toThrow(
      'La passation du traité par situation est suspendue',
    );
    expect(journalEntryCreate).not.toHaveBeenCalled();
  });

  it('blocks header-only proportional treaty allocation pending ARS confirmation', async () => {
    const journalEntryCreate = jest.fn();
    const situation = {
      id: 'situation-header',
      reference: 'SIT-HEADER',
      totalDebit: '170.000',
      currency: 'TND',
      cedanteId: 'cedante-1',
      cedante: { compteComptable: null, raisonSociale: 'Cédante' },
      traiteId: 'traite-header',
      traite: {
        reassuranceType: ReassuranceType.PROPORTIONNEL,
        affaire: {
          id: 'affaire-header',
          reassureurs: [{ reassureurId: 'reassureur-1', partPct: '100' }],
        },
        sections: [],
        nonProportionalLines: [],
      },
    };
    const tx = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn().mockResolvedValue(0),
      journalEntry: { findFirst: jest.fn(), create: journalEntryCreate },
    };
    const prisma = {
      situation: { findUnique: jest.fn().mockResolvedValue(situation) },
      $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    const service = new AccountingEngineService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.generateForTraiteSituation('situation-header')).rejects.toThrow(
      'La passation du traité par situation est suspendue',
    );
    expect(journalEntryCreate).not.toHaveBeenCalled();
  });
});
