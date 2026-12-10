import { AffaireStatut, CommissionMode } from '@prisma/client';
import { CommissionCalculatorService } from './commission-calculator.service';
import { TraitesService } from './traites/traites.service';
import { TreatyCalculatorService } from './traites/treaty-calculator.service';
import { assertInstalmentsMatchPmd } from './traites/treaty-detail.persistence';
import { AffaireWorkflowService } from './workflow.service';

describe('Share cap rule (Fac): partial placement allowed, over-placement rejected', () => {
  const c = new CommissionCalculatorService();
  it('accepts 17% placed out of a 40% cession', () => {
    expect(() => c.validateSharesCap([{ partPct: 8 }, { partPct: 9 }], 40)).not.toThrow();
  });
  it('rejects 41% placed out of a 40% cession', () => {
    expect(() => c.validateSharesCap([{ partPct: 21 }, { partPct: 20 }], 40)).toThrow('dépasser');
  });
});

describe('Workflow gate: PREVISION tolerates partial placement, PLACEMENT_REALISE requires equality', () => {
  const wf = Object.create(AffaireWorkflowService.prototype) as any;
  const affaire = (parts: number[]) => ({
    type: 'FACULTATIVE',
    facultativeData: { reassuranceType: 'PROPORTIONNEL', tauxCession: 40 },
    reassureurs: parts.map((partPct) => ({ partPct, reassureur: { isActive: true } })),
  });
  it('PREVISION accepts 17 of 40', () => {
    expect(() => wf.validateForPrevision(affaire([8, 3, 3, 3]))).not.toThrow();
  });
  it('PREVISION rejects 41 of 40', () => {
    expect(() => wf.validateForPrevision(affaire([41]))).toThrow('dépasser');
  });
  it('placement completeness rejects 17 of 40', () => {
    expect(() => wf.validateForPrevision(affaire([8, 3, 3, 3]), true)).toThrow('doit être');
  });
  it('placement completeness accepts exactly 40', () => {
    expect(() => wf.validateForPrevision(affaire([20, 20]), true)).not.toThrow();
  });
});

describe('PMD schedule must sum to the PMD (CDC p.21)', () => {
  it('accepts 884 + 884 = 1768', () => {
    expect(() => assertInstalmentsMatchPmd([{ montant: 884 }, { montant: 884 }], 1768)).not.toThrow();
  });
  it('rejects 884 + 880 against 1768', () => {
    expect(() => assertInstalmentsMatchPmd([{ montant: 884 }, { montant: 880 }], 1768)).toThrow('PMD');
  });
});

describe('Proportional treaty distribution uses the gross share (CDC p.17)', () => {
  const t = new TreatyCalculatorService();
  it('12% of 532.120, cédante 30% + ARS 5% -> brute 63.854, courtage 3.193, net 41.505', () => {
    const [r] = t.calculateTreatyDistribution({
      primeCede: 532.12,
      tauxCommissionCedante: 30,
      reassureurs: [{ reassureurId: 'r', partPct: 12, commissionMode: CommissionMode.CALCULABLE, tauxCommissionArs: 5 }],
    } as any);
    expect(r.primeBrute).toBe(63.854);
    expect(r.commissionArs).toBe(3.193);
    expect(r.primeNetteReassureur).toBe(41.505);
  });
});

describe('PMD instalment is collected NET of the deduction (CDC p.21)', () => {
  it('books 884 x (1 - 10%) = 795.6', async () => {
    const created: any[] = [];
    const tx = {
      pmdInstalment: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({}),
      },
      encaissement: { create: jest.fn((a) => created.push(a.data)) },
    };
    const service = Object.create(TraitesService.prototype) as any;
    service.prisma = {
      traiteAffaire: {
        findUnique: jest.fn().mockResolvedValue({
          id: 't1',
          affaire: { id: 'a1', numero: 'N1', cedanteId: 'c1', currency: 'TND', statut: AffaireStatut.EN_COTATION },
        }),
      },
      pmdInstalment: {
        findFirst: jest.fn().mockResolvedValue({ id: 'i1', isPaid: false, numeroTranche: 1, montant: 884, tauxDeduction: 10 }),
      },
      $transaction: jest.fn((cb: any) => cb(tx)),
    };
    await service.markInstalmentPaid('a1', 'i1');
    expect(created[0].montant).toBe(795.6);
  });
});
