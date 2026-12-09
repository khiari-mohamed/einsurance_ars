import { AffaireStatut, AffaireType, ReassuranceType } from '@prisma/client';
import { AffaireWorkflowService } from './workflow.service';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationService } from '../../shared/services/notification.service';
import { ConfigService } from '@nestjs/config';

function createService(affaire: Record<string, unknown>) {
  const prisma: {
    affaire: { findUnique: jest.Mock; findUniqueOrThrow: jest.Mock; updateMany: jest.Mock };
    auditLog: { create: jest.Mock };
    documentChecklist: { findUnique: jest.Mock };
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
  } = {
    affaire: {
      findUnique: jest.fn().mockResolvedValue({ statut: affaire.statut, isActive: true }),
      findUniqueOrThrow: jest.fn().mockResolvedValue(affaire),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: { create: jest.fn() },
    documentChecklist: { findUnique: jest.fn() },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (callback: (tx: typeof prisma) => unknown) => callback(prisma),
  );
  const notification = { notifyRole: jest.fn() };
  const config = { get: jest.fn().mockReturnValue(true) };
  const service = new AffaireWorkflowService(
    prisma as unknown as PrismaService,
    notification as unknown as NotificationService,
    config as unknown as ConfigService,
  );
  return { service, prisma };
}

describe('AffaireWorkflowService', () => {
  it('allows treaty XOL to enter prevision using layer placements without header reinsurers', async () => {
    const { service, prisma } = createService({
      id: 'affaire-1',
      isActive: true,
      statut: AffaireStatut.EN_COTATION,
      type: AffaireType.TRAITE,
      reassureurs: [],
      traiteData: {
        reassuranceType: ReassuranceType.NON_PROPORTIONNEL,
        sections: [],
        nonProportionalLines: [{
          placements: [{ partPct: 17, reassureur: { isActive: true } }],
        }],
      },
      facultativeData: null,
    });

    await service.transition('affaire-1', AffaireStatut.PREVISION, 'user-1');

    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.affaire.findUniqueOrThrow.mock.invocationCallOrder[0],
    );
    expect(prisma.affaire.updateMany).toHaveBeenCalledWith({
      where: { id: 'affaire-1', statut: AffaireStatut.EN_COTATION, isActive: true },
      data: { statut: AffaireStatut.PREVISION },
    });
  });

  it('does not impose a 100% total on proportional treaty placements', async () => {
    const { service, prisma } = createService({
      id: 'affaire-2',
      isActive: true,
      statut: AffaireStatut.EN_COTATION,
      type: AffaireType.TRAITE,
      reassureurs: [{ partPct: 17, reassureur: { isActive: true } }],
      traiteData: {
        reassuranceType: ReassuranceType.PROPORTIONNEL,
        sections: [],
        nonProportionalLines: [],
      },
      facultativeData: null,
    });

    await service.transition('affaire-2', AffaireStatut.PREVISION, 'user-1');

    expect(prisma.affaire.updateMany).toHaveBeenCalled();
  });

  it('rejects mixed header and section placements on a proportional treaty', async () => {
    const { service, prisma } = createService({
      id: 'affaire-mixed',
      isActive: true,
      statut: AffaireStatut.EN_COTATION,
      type: AffaireType.TRAITE,
      reassureurs: [{ partPct: 17, reassureur: { isActive: true } }],
      traiteData: {
        reassuranceType: ReassuranceType.PROPORTIONNEL,
        sections: [{ placements: [{ partPct: 25, reassureur: { isActive: true } }] }],
        nonProportionalLines: [],
      },
      facultativeData: null,
    });

    await expect(
      service.transition('affaire-mixed', AffaireStatut.PREVISION, 'user-1'),
    ).rejects.toThrow('ne peut pas mélanger');
    expect(prisma.affaire.updateMany).not.toHaveBeenCalled();
  });

  it('rejects XOL when any layer has no active reinsurer placement', async () => {
    const { service, prisma } = createService({
      id: 'affaire-3',
      isActive: true,
      statut: AffaireStatut.EN_COTATION,
      type: AffaireType.TRAITE,
      reassureurs: [],
      traiteData: {
        reassuranceType: ReassuranceType.NON_PROPORTIONNEL,
        sections: [],
        nonProportionalLines: [{ placements: [] }],
      },
      facultativeData: null,
    });

    await expect(
      service.transition('affaire-3', AffaireStatut.PREVISION, 'user-1'),
    ).rejects.toThrow('doit avoir au moins un réassureur affecté');
    expect(prisma.affaire.updateMany).not.toHaveBeenCalled();
  });

  it('rejects concurrent transitions if the validated status is stale', async () => {
    const { service, prisma } = createService({
      id: 'affaire-4',
      isActive: true,
      statut: AffaireStatut.EN_COTATION,
      type: AffaireType.TRAITE,
      reassureurs: [{ partPct: 17, reassureur: { isActive: true } }],
      traiteData: {
        reassuranceType: ReassuranceType.PROPORTIONNEL,
        sections: [],
        nonProportionalLines: [],
      },
      facultativeData: null,
    });
    prisma.affaire.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.transition('affaire-4', AffaireStatut.PREVISION, 'user-1'),
    ).rejects.toThrow('Rechargez-la puis réessayez');
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('requires an instalment schedule for every XOL placement before placement', async () => {
    const { service, prisma } = createService({
      id: 'affaire-5',
      isActive: true,
      statut: AffaireStatut.PREVISION,
      type: AffaireType.TRAITE,
      reassureurs: [],
      traiteData: {
        reassuranceType: ReassuranceType.NON_PROPORTIONNEL,
        sections: [],
        nonProportionalLines: [{
          placements: [{ partPct: 17, reassureur: { isActive: true }, installments: [] }],
        }],
      },
      facultativeData: null,
    });

    await expect(
      service.transition('affaire-5', AffaireStatut.PLACEMENT_REALISE, 'user-1'),
    ).rejects.toThrow('calendrier de tranches');
    expect(prisma.affaire.updateMany).not.toHaveBeenCalled();
  });

  it('requires a 100% premium input for placed treaty sections', async () => {
    const { service, prisma } = createService({
      id: 'affaire-6',
      isActive: true,
      statut: AffaireStatut.PREVISION,
      type: AffaireType.TRAITE,
      reassureurs: [],
      traiteData: {
        reassuranceType: ReassuranceType.PROPORTIONNEL,
        sections: [{
          primePrevisionnelle: null,
          placements: [{ partPct: 17, reassureur: { isActive: true } }],
        }],
        nonProportionalLines: [],
      },
      facultativeData: null,
    });

    await expect(
      service.transition('affaire-6', AffaireStatut.PLACEMENT_REALISE, 'user-1'),
    ).rejects.toThrow('prime prévisionnelle à 100%');
    expect(prisma.affaire.updateMany).not.toHaveBeenCalled();
  });
});
