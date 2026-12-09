import { ReassuranceType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountingEngineService } from './accounting-engine.service';

describe('AccountingEngineService facultative passation', () => {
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
    const fiscalPeriod = { getOrCreateCurrent: jest.fn().mockResolvedValue({ id: 'period-1' }) };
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
      { getOrCreateCurrent: jest.fn().mockResolvedValue({ id: 'period-1' }) } as never,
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
  it('uses section placements and creates a balanced journal entry linked to its situation', async () => {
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
    const auxiliary = {
      createForCedante: jest.fn().mockResolvedValue(undefined),
      createForReassureur: jest.fn().mockResolvedValue(undefined),
    };
    const service = new AccountingEngineService(
      prisma,
      { getOrCreateCurrent: jest.fn().mockResolvedValue({ id: 'period-1' }) } as never,
      { next: jest.fn().mockResolvedValue('JNL-0003') } as never,
      auxiliary as never,
      {} as never,
    );

    await expect(service.generateForTraiteSituation('situation-1')).resolves.toBe('entry-treaty');

    expect(journalEntryCreate.mock.calls[0][0].data).toMatchObject({
      situationId: 'situation-1',
      lines: {
        create: [
          expect.objectContaining({ debit: '153.000', credit: null }),
          expect.objectContaining({ debit: null, credit: '8.500' }),
          expect.objectContaining({ debit: null, credit: '144.500', reassureurId: 'reassureur-1' }),
        ],
      },
    });
  });

  it('uses layer placements for treaty XOL without requiring header reinsurers', async () => {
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
    const auxiliary = {
      createForCedante: jest.fn().mockResolvedValue(undefined),
      createForReassureur: jest.fn().mockResolvedValue(undefined),
    };
    const service = new AccountingEngineService(
      prisma,
      { getOrCreateCurrent: jest.fn().mockResolvedValue({ id: 'period-1' }) } as never,
      { next: jest.fn().mockResolvedValue('JNL-0004') } as never,
      auxiliary as never,
      {} as never,
    );

    await expect(service.generateForTraiteSituation('situation-xol')).resolves.toBe('entry-treaty-xol');

    expect(journalEntryCreate.mock.calls[0][0].data.lines.create).toEqual([
      expect.objectContaining({ debit: '90.000', credit: null }),
      expect.objectContaining({ debit: null, credit: '5.000' }),
      expect.objectContaining({ debit: null, credit: '85.000', reassureurId: 'reassureur-xol' }),
    ]);
  });
});
