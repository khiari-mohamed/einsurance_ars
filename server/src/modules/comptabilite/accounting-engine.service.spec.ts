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
      facultativeData: { primeCedee: '0.300' },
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
    const prisma = {
      affaire: { findUniqueOrThrow: jest.fn().mockResolvedValue(affaire) },
      journalEntry: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: journalEntryCreate,
      },
      planComptable: { findFirst: jest.fn().mockResolvedValue({ id: 'account-1' }) },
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
});
