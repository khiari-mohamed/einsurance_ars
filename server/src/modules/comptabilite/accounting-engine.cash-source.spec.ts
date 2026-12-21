import { AccountingEngineService } from './accounting-engine.service';

function createService(initial: Record<string, unknown>, fresh: Record<string, unknown>) {
  const create = jest.fn();
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    encaissement: { findUniqueOrThrow: jest.fn().mockResolvedValue(fresh) },
    journalEntry: { findFirst: jest.fn().mockResolvedValue(null), create },
  };
  const prisma = {
    encaissement: { findUniqueOrThrow: jest.fn().mockResolvedValue(initial) },
    journalEntry: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
  };
  const service = new AccountingEngineService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, create };
}

function validEncaissement(overrides: Record<string, unknown> = {}) {
  return {
    id: 'enc-1',
    reference: 'ENC-1',
    partyType: 'CEDANTE',
    isValidated: true,
    currency: 'TND',
    montant: '100.000',
    montantTnd: null,
    tauxReglement: null,
    dateEncaissement: new Date('2026-03-10T00:00:00.000Z'),
    affaireId: 'affaire-1',
    affaire: { numero: 'AFF-1' },
    sinistreId: null,
    cedanteId: 'cedante-1',
    cedante: { compteComptable: null, raisonSociale: 'Cédante' },
    bankMovementId: null,
    bankMovement: null,
    ...overrides,
  };
}

describe('AccountingEngineService cash source revalidation', () => {
  it('rejects a receipt whose accounting date changed before its locked re-read', async () => {
    const initial = validEncaissement();
    const fresh = validEncaissement({ dateEncaissement: new Date('2026-03-11T00:00:00.000Z') });
    const { service, create } = createService(initial, fresh);

    await expect(service.generateForEncaissement('enc-1')).rejects.toThrow('modifié pendant la génération');
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a changed bank-movement relationship before creating an entry', async () => {
    const initial = validEncaissement();
    const fresh = validEncaissement({
      bankMovementId: 'movement-1',
      bankMovement: {
        id: 'movement-1',
        type: 'ENCAISSEMENT',
        currency: 'TND',
        companyBankAccountId: 'company-account-1',
        companyBankAccount: { id: 'company-account-1', compteComptable: '53200000' },
      },
    });
    const { service, create } = createService(initial, fresh);

    await expect(service.generateForEncaissement('enc-1')).rejects.toThrow('modifié pendant la génération');
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a payment whose execution status changed before its locked re-read', async () => {
    const initial = {
      id: 'dec-1',
      reference: 'DEC-1',
      partyType: 'REASSUREUR',
      statut: 'EXECUTE',
      executedAt: new Date('2026-03-10T00:00:00.000Z'),
      currency: 'TND',
      montant: '100.000',
      montantTnd: null,
      tauxReglement: null,
      affaireId: 'affaire-1',
      sinistreId: null,
      reassureurId: 'reassureur-1',
      reassureur: { id: 'reassureur-1', compteComptable: null, raisonSociale: 'Réassureur' },
      compensations: [],
      bankMovementId: null,
      bankMovement: null,
    };
    const fresh = { ...initial, statut: 'APPROUVE' };
    const create = jest.fn();
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      decaissement: { findUniqueOrThrow: jest.fn().mockResolvedValue(fresh) },
      journalEntry: { findFirst: jest.fn().mockResolvedValue(null), create },
    };
    const prisma = {
      decaissement: { findUniqueOrThrow: jest.fn().mockResolvedValue(initial) },
      journalEntry: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
    };
    const service = new AccountingEngineService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.generateForDecaissement('dec-1')).rejects.toThrow("n'est plus au statut exécuté");
    expect(create).not.toHaveBeenCalled();
  });
});
