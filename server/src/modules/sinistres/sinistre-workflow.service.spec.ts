import { BadRequestException, ConflictException } from "@nestjs/common";
import { SinistreStatut } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationService } from "../../shared/services/notification.service";
import { SinistreValidationService } from "./sinistre-validation.service";
import { SinistreNotificationService } from "./sinistre-notification.service";
import { EmailService } from "../../shared/services/email.service";

type TreatyPlacement = {
  reassureurId: string;
  partPct: string;
  reassureur: {
    id: string;
    contacts: Array<{ email: string }>;
  };
};

function createTreatyNotificationScenario(
  sectionPlacements: TreatyPlacement[],
  headerPlacements: TreatyPlacement[],
) {
  const sinistre = {
    id: "sinistre-1",
    numero: "SIN-1",
    affaireId: "affaire-1",
    statut: SinistreStatut.VALIDE,
    partReassureurs: null,
    dateSurvenance: new Date("2026-01-01"),
    reserves: null,
    section: { placements: sectionPlacements },
    affaire: {
      type: "TRAITE",
      numero: "AFF-1",
      cedante: { raisonSociale: "Cedante" },
      reassureurs: headerPlacements,
      facultativeData: null,
      traiteData: {
        reassuranceType: "PROPORTIONNEL",
        nonProportionalLines: [],
      },
    },
  };
  const tx = {
    sinistre: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    sinistreParticipation: { createMany: jest.fn().mockResolvedValue({}) },
    sinistreNotificationOutbox: {
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
    sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    sinistre: { findUniqueOrThrow: jest.fn().mockResolvedValue(sinistre) },
    $transaction: jest.fn(
      async (callback: (client: typeof tx) => Promise<void>) => callback(tx),
    ),
    sinistreParticipation: { updateMany: jest.fn() },
  };
  const service = new SinistreNotificationService(
    prisma as unknown as PrismaService,
    { send: jest.fn() } as unknown as EmailService,
    { notifyRole: jest.fn() } as unknown as NotificationService,
  );
  return { prisma, service, sinistre, tx };
}

describe("Sinistre workflow transitions", () => {
  it("records the cédante settlement checkpoint and completes its linked task atomically", async () => {
    const tx = {
      sinistre: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
      workflowTask: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          statut: SinistreStatut.DECLARE,
        }),
      },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<void>) => callback(tx),
      ),
    };
    const service = new SinistreValidationService(
      prisma as unknown as PrismaService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
    );

    await service.verifyCedanteSettlement("sinistre-1", "user-1", "verified");

    expect(tx.sinistre.updateMany).toHaveBeenCalledWith({
      where: { id: "sinistre-1", statut: SinistreStatut.DECLARE },
      data: {
        statut: SinistreStatut.REGLEMENT_VERIFIE,
        reglementCedanteVerifieAt: expect.any(Date),
        reglementCedanteVerifieParId: "user-1",
      },
    });
    expect(tx.sinistreAudit.create).toHaveBeenCalledTimes(1);
    expect(tx.workflowTask.updateMany).toHaveBeenCalledWith({
      where: {
        type: "VERIFIER_REGLEMENT_CEDANTE",
        sinistreId: "sinistre-1",
        statut: "EN_ATTENTE",
      },
      data: { statut: "COMPLETE", completedAt: expect.any(Date) },
    });
  });

  it("uses expected-state compare-and-set and writes no task or event on a race", async () => {
    const tx = {
      sinistre: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      sinistreEvent: { create: jest.fn() },
      workflowTask: { create: jest.fn() },
    };
    const prisma = {
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: "sinistre-1",
          affaireId: "affaire-1",
          numero: "SIN-1",
          statut: SinistreStatut.REGLEMENT_VERIFIE,
        }),
      },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<void>) => callback(tx),
      ),
    };
    const service = new SinistreValidationService(
      prisma as unknown as PrismaService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
    );

    await expect(
      service.submitForValidation("sinistre-1", "user-1"),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(tx.sinistre.updateMany).toHaveBeenCalledWith({
      where: {
        id: "sinistre-1",
        statut: SinistreStatut.REGLEMENT_VERIFIE,
      },
      data: { statut: SinistreStatut.EN_COURS_VALIDATION },
    });
    expect(tx.sinistreEvent.create).not.toHaveBeenCalled();
    expect(tx.workflowTask.create).not.toHaveBeenCalled();
  });

  it("links validation tasks directly to the claim", async () => {
    const tx = {
      sinistre: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      workflowTask: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: "sinistre-1",
          affaireId: "affaire-1",
          numero: "SIN-1",
          statut: SinistreStatut.REGLEMENT_VERIFIE,
        }),
      },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<void>) => callback(tx),
      ),
    };
    const service = new SinistreValidationService(
      prisma as unknown as PrismaService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
    );

    await service.submitForValidation("sinistre-1", "user-1");

    expect(tx.workflowTask.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: "VALIDATION_SINISTRE",
        affaireId: "affaire-1",
        sinistreId: "sinistre-1",
      }),
    });
  });

  it("does not allow recovery to bypass reinsurer declaration", async () => {
    const prisma = {
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          statut: SinistreStatut.VALIDE,
        }),
      },
      $transaction: jest.fn(),
    };
    const service = new SinistreNotificationService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
    );

    await expect(
      service.markInRecovery("sinistre-1", "user-1"),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("records approval fields, audit, and completes the claim-linked validation task atomically", async () => {
    const sinistre = {
      id: "sinistre-1",
      numero: "SIN-1",
      affaireId: "affaire-1",
      statut: SinistreStatut.EN_COURS_VALIDATION,
      affaire: { reassureurs: [] },
    };
    const tx = {
      sinistre: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
      workflowTask: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      sinistre: { findUniqueOrThrow: jest.fn().mockResolvedValue(sinistre) },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<void>) => callback(tx),
      ),
    };
    const service = new SinistreValidationService(
      prisma as unknown as PrismaService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
    );

    await service.approve("sinistre-1", "user-1", "approved");

    const updateData = tx.sinistre.updateMany.mock.calls[0][0].data;
    expect(updateData).toEqual({
      statut: SinistreStatut.VALIDE,
      validatedAt: expect.any(Date),
      validatedByUserId: "user-1",
    });
    expect(tx.sinistreAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "APPROVED",
          userId: "user-1",
          after: expect.objectContaining({
            statut: SinistreStatut.VALIDE,
            validatedByUserId: "user-1",
          }),
        }),
      }),
    );
    expect(tx.workflowTask.updateMany).toHaveBeenCalledWith({
      where: {
        type: "VALIDATION_SINISTRE",
        sinistreId: "sinistre-1",
        statut: "EN_ATTENTE",
      },
      data: { statut: "COMPLETE", completedAt: expect.any(Date) },
    });
  });

  it("sets avisTransmisAt atomically when declaring a valid claim to reinsurers", async () => {
    const sinistre = {
      id: "sinistre-1",
      numero: "SIN-1",
      affaireId: "affaire-1",
      statut: SinistreStatut.VALIDE,
      partReassureurs: null,
      dateSurvenance: new Date("2026-01-01"),
      reserves: null,
      section: { placements: [] },
      affaire: {
        type: "TRAITE",
        numero: "AFF-1",
        cedante: { raisonSociale: "Cedante" },
        reassureurs: [
          {
            reassureurId: "re-1",
            partPct: "10.0000",
            reassureur: {
              id: "re-1",
              contacts: [{ email: "reassurer@example.test" }],
            },
          },
          {
            reassureurId: "re-2",
            partPct: "90.0000",
            reassureur: {
              id: "re-2",
              contacts: [{ email: "second-reassurer@example.test" }],
            },
          },
        ],
        facultativeData: null,
        traiteData: {
          reassuranceType: "PROPORTIONNEL",
          nonProportionalLines: [],
        },
      },
    };
    const tx = {
      sinistre: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      sinistreParticipation: { createMany: jest.fn().mockResolvedValue({}) },
      sinistreNotificationOutbox: {
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      sinistre: { findUniqueOrThrow: jest.fn().mockResolvedValue(sinistre) },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<void>) => callback(tx),
      ),
      sinistreParticipation: { updateMany: jest.fn() },
    };
    const service = new SinistreNotificationService(
      prisma as unknown as PrismaService,
      { send: jest.fn() } as unknown as EmailService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
    );

    await service.declareToReassureurs("sinistre-1", "user-1");

    expect(tx.sinistre.updateMany).toHaveBeenCalledWith({
      where: { id: "sinistre-1", statut: SinistreStatut.VALIDE },
      data: {
        statut: SinistreStatut.DECLARE_REASSUREURS,
        avisTransmisAt: expect.any(Date),
      },
    });
    expect(tx.sinistreNotificationOutbox.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            sinistreId: "sinistre-1",
            reassureurId: "re-1",
            subject: expect.stringContaining("Avis de sinistre"),
            body: expect.stringContaining("Votre Quote-Part"),
            recipients: ["reassurer@example.test"],
            statut: "PENDING",
          }),
          expect.objectContaining({
            sinistreId: "sinistre-1",
            reassureurId: "re-2",
            recipients: ["second-reassurer@example.test"],
            statut: "PENDING",
          }),
        ],
      }),
    );
    expect(
      tx.sinistreNotificationOutbox.createMany.mock.calls[0][0].data,
    ).toHaveLength(2);
    expect(tx.sinistreParticipation.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          reassureurId: "re-1",
          partPct: "10.0000",
        }),
        expect.objectContaining({
          reassureurId: "re-2",
          partPct: "90.0000",
        }),
      ],
      skipDuplicates: true,
    });
  });

  it("notifies only the selected section placements when they override header placements", async () => {
    const header: TreatyPlacement[] = [
      {
        reassureurId: "header-reinsurer",
        partPct: "40.0000",
        reassureur: {
          id: "header-reinsurer",
          contacts: [{ email: "header@example.test" }],
        },
      },
    ];
    const section: TreatyPlacement[] = [
      {
        reassureurId: "section-reinsurer",
        partPct: "100.0000",
        reassureur: {
          id: "section-reinsurer",
          contacts: [{ email: "section@example.test" }],
        },
      },
    ];
    const { service, tx } = createTreatyNotificationScenario(section, header);

    await service.declareToReassureurs("sinistre-1", "user-1");

    expect(tx.sinistreParticipation.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          reassureurId: "section-reinsurer",
          partPct: "100.0000",
        }),
      ],
      skipDuplicates: true,
    });
    expect(tx.sinistreNotificationOutbox.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            reassureurId: "section-reinsurer",
            recipients: ["section@example.test"],
          }),
        ],
      }),
    );
  });

  it("fails safely when a treaty has no effective proportional placements", async () => {
    const { prisma, service, tx } = createTreatyNotificationScenario([], []);

    await expect(
      service.declareToReassureurs("sinistre-1", "user-1"),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.sinistre.updateMany).not.toHaveBeenCalled();
    expect(tx.sinistreNotificationOutbox.createMany).not.toHaveBeenCalled();
  });

  it("claims and sends an exact notification outbox payload only once", async () => {
    const email = {
      sendDetailed: jest.fn().mockResolvedValue({
        success: true,
        messageId: "provider-real-id",
      }),
    };
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: "outbox-1" }]),
      sinistreNotificationOutbox: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "outbox-1",
            sinistreId: "sinistre-1",
            reassureurId: "re-1",
            subject: "Avis exact",
            body: "<h2>Avis exact</h2>",
            recipients: ["reassurer@example.test"],
            sinistre: { numero: "SIN-1" },
          },
        ]),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      sinistreParticipation: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const service = new SinistreNotificationService(
      prisma as unknown as PrismaService,
      email as unknown as EmailService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
    );

    await expect(service.processNotificationOutbox()).resolves.toEqual({
      processed: 1,
      failed: 0,
    });
    expect(email.sendDetailed).toHaveBeenCalledWith(
      ["reassurer@example.test"],
      "Avis exact",
      "<h2>Avis exact</h2>",
      undefined,
      "outbox-1",
    );
  });

  it("does not finalize recovery with zero recoveries when payment allocations are owed", async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: "sinistre-1" }]),
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: "sinistre-1",
          statut: SinistreStatut.EN_RECUPERATION,
          participations: [],
          recoveries: [],
        }),
        updateMany: jest.fn(),
      },
      sinistrePaymentParticipation: {
        findMany: jest.fn().mockResolvedValue([
          {
            reassureurId: "re-1",
            layerId: "layer-1",
            montantPart: "40.000",
          },
        ]),
      },
      sinistreEvent: { create: jest.fn() },
      sinistreAudit: { create: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<void>) => callback(tx),
      ),
    };
    const service = new SinistreNotificationService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
    );

    await expect(
      service.finalizeRecovery("sinistre-1", "user-1"),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.sinistre.updateMany).not.toHaveBeenCalled();
  });

  it("finalizes recovery only when the net payment allocation is fully recovered", async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: "sinistre-1" }]),
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: "sinistre-1",
          statut: SinistreStatut.EN_RECUPERATION,
          participations: [],
          recoveries: [
            {
              reassureurId: "re-1",
              layerId: "layer-1",
              montant: "40.000",
              statut: "RECU",
            },
          ],
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      sinistrePaymentParticipation: {
        findMany: jest.fn().mockResolvedValue([
          {
            reassureurId: "re-1",
            layerId: "layer-1",
            montantPart: "40.000",
          },
        ]),
      },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<void>) => callback(tx),
      ),
    };
    const service = new SinistreNotificationService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
    );

    await service.finalizeRecovery("sinistre-1", "user-1");

    expect(tx.sinistre.updateMany).toHaveBeenCalledWith({
      where: {
        id: "sinistre-1",
        statut: SinistreStatut.EN_RECUPERATION,
      },
      data: {
        statut: SinistreStatut.RECUPERE,
        recoveredAt: expect.any(Date),
      },
    });
  });

  it("rejects a blank reason and records a trimmed reason in claim, audit, event, and task", async () => {
    const sinistre = {
      id: "sinistre-1",
      numero: "SIN-1",
      affaireId: "affaire-1",
      statut: SinistreStatut.EN_COURS_VALIDATION,
    };
    const tx = {
      sinistre: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
      workflowTask: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      sinistre: { findUniqueOrThrow: jest.fn().mockResolvedValue(sinistre) },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<void>) => callback(tx),
      ),
    };
    const service = new SinistreValidationService(
      prisma as unknown as PrismaService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
    );

    await expect(
      service.reject("sinistre-1", "user-1", "   "),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();

    await service.reject("sinistre-1", "user-1", "  dossier incomplet  ");

    expect(tx.sinistre.updateMany).toHaveBeenCalledWith({
      where: {
        id: "sinistre-1",
        statut: SinistreStatut.EN_COURS_VALIDATION,
      },
      data: {
        statut: SinistreStatut.REJETE,
        rejectionReason: "dossier incomplet",
      },
    });
    expect(tx.sinistreEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "Rejeté: dossier incomplet",
          note: "dossier incomplet",
        }),
      }),
    );
    expect(tx.sinistreAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "REJECTED",
          after: {
            statut: SinistreStatut.REJETE,
            rejectionReason: "dossier incomplet",
          },
        }),
      }),
    );
    expect(tx.workflowTask.updateMany).toHaveBeenCalledWith({
      where: {
        type: "VALIDATION_SINISTRE",
        sinistreId: "sinistre-1",
        statut: "EN_ATTENTE",
      },
      data: { statut: "COMPLETE", completedAt: expect.any(Date) },
    });
  });
});
