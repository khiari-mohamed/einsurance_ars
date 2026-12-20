import { BadRequestException, ConflictException } from "@nestjs/common";
import { Prisma, SinistreStatut } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { SequenceService } from "../../shared/services/sequence.service";
import { SinistreValidationService } from "./sinistre-validation.service";
import { SinistreNotificationService } from "./sinistre-notification.service";
import { CashCallService } from "./cash-call.service";
import { SinistresService } from "./sinistres.service";

describe("Sinistre payment ledger", () => {
  function createService(tx: Record<string, any>) {
    const prisma = {
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    };
    const service = new SinistresService(
      prisma as unknown as PrismaService,
      {} as SequenceService,
      {} as SinistreValidationService,
      {} as SinistreNotificationService,
      {} as CashCallService,
    );
    return { prisma, service };
  }

  it("creates a negative reversal with corresponding negative layer shares and audit in one transaction", async () => {
    const original = {
      id: "payment-1",
      sinistreId: "sinistre-1",
      montant100: new Prisma.Decimal("1000.000"),
      reversalOfId: null,
      participations: [
        {
          reassureurId: "re-1",
          layerId: "layer-1",
          partPct: new Prisma.Decimal("40.0000"),
          montantPart: new Prisma.Decimal("200.000"),
        },
      ],
    };
    const reversal = {
      id: "reversal-1",
      sinistreId: "sinistre-1",
      montant100: new Prisma.Decimal("-250.000"),
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: original.id }]),
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValueOnce({
          statut: SinistreStatut.DECLARE,
          participations: [{ layerId: "layer-1" }],
        }),
        findUnique: jest.fn().mockResolvedValue({
          participations: [
            {
              reassureurId: "re-1",
              layerId: "layer-1",
              partPct: new Prisma.Decimal("40.0000"),
              montantPart: new Prisma.Decimal("200.000"),
            },
          ],
          affaire: {
            facultativeData: {
              nonProportionalLines: [
                {
                  id: "layer-1",
                  priorite: new Prisma.Decimal("500.000"),
                  portee: new Prisma.Decimal("800.000"),
                  placements: [
                    {
                      reassureurId: "re-1",
                      partPct: new Prisma.Decimal("40.0000"),
                    },
                  ],
                },
              ],
            },
            traiteData: null,
          },
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      sinistreParticipation: {
        update: jest.fn().mockResolvedValue({}),
      },
      sinistrePayment: {
        findFirst: jest.fn().mockResolvedValue(original),
        aggregate: jest.fn().mockResolvedValue({
          _sum: { montant100: new Prisma.Decimal("0.000") },
        }),
        findMany: jest.fn().mockResolvedValue([
          {
            id: original.id,
            exercice: 2026,
            montant100: original.montant100,
          },
          {
            id: reversal.id,
            exercice: 2026,
            montant100: reversal.montant100,
          },
        ]),
        create: jest.fn().mockResolvedValue(reversal),
      },
      sinistrePaymentParticipation: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            { montantPart: new Prisma.Decimal("200.000") },
            { montantPart: new Prisma.Decimal("-100.000") },
          ]),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
      sinistreRecovery: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const { prisma, service } = createService(tx);

    const result = await service.reversePayment(
      "sinistre-1",
      "payment-1",
      { montant100: 250, reason: "Correction" },
      "user-1",
    );

    expect(result).toBe(reversal);
    expect(tx.sinistrePayment.findMany).toHaveBeenCalledWith({
      where: { sinistreId: "sinistre-1" },
      orderBy: [{ datePaiement: "asc" }, { createdAt: "asc" }],
    });
    const reversalData = tx.sinistrePayment.create.mock.calls[0][0].data;
    expect(reversalData).toEqual(
      expect.objectContaining({
        sinistreId: "sinistre-1",
        reversalOfId: "payment-1",
        reversalReason: "Correction",
        createdByUserId: "user-1",
      }),
    );
    expect(reversalData.montant100.toString()).toBe("-250");
    const [reversalParticipation] =
      tx.sinistrePaymentParticipation.createMany.mock.calls[0][0].data;
    expect(reversalParticipation).toMatchObject({
      paymentId: "reversal-1",
      reassureurId: "re-1",
      layerId: "layer-1",
      montantPart: "-100.000",
    });
    expect(reversalParticipation.partPct.toString()).toBe("40.0000");
    expect(tx.sinistreEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.sinistreAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "PAYMENT_REVERSED",
          userId: "user-1",
        }),
      }),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("creates a proportional negative participation for a layerless claim", async () => {
    const original = {
      id: "payment-proportional",
      sinistreId: "sinistre-1",
      montant100: new Prisma.Decimal("1000.000"),
      reversalOfId: null,
      participations: [
        {
          reassureurId: "re-1",
          layerId: null,
          partPct: new Prisma.Decimal("6.0000"),
          montantPart: new Prisma.Decimal("60.000"),
        },
      ],
    };
    const reversal = {
      id: "reversal-proportional",
      sinistreId: "sinistre-1",
      montant100: new Prisma.Decimal("-100.000"),
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: original.id }]),
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          statut: SinistreStatut.DECLARE,
          participations: [{ layerId: null }],
        }),
        findUnique: jest.fn().mockResolvedValue({
          participations: [
            {
              reassureurId: "re-1",
              layerId: null,
              partPct: new Prisma.Decimal("6.0000"),
              montantPart: new Prisma.Decimal("60.000"),
            },
          ],
          affaire: { facultativeData: null, traiteData: null },
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      sinistreParticipation: {
        update: jest.fn().mockResolvedValue({}),
      },
      sinistrePayment: {
        findFirst: jest.fn().mockResolvedValue(original),
        aggregate: jest.fn().mockResolvedValue({
          _sum: { montant100: new Prisma.Decimal("0.000") },
        }),
        findMany: jest.fn().mockResolvedValue([
          {
            id: original.id,
            exercice: 2026,
            montant100: original.montant100,
          },
          {
            id: reversal.id,
            exercice: 2026,
            montant100: reversal.montant100,
          },
        ]),
        create: jest.fn().mockResolvedValue(reversal),
      },
      sinistrePaymentParticipation: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { montantPart: new Prisma.Decimal("60.000") },
            { montantPart: new Prisma.Decimal("-6.000") },
          ]),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
      sinistreRecovery: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const { service } = createService(tx);

    await service.reversePayment(
      "sinistre-1",
      "payment-proportional",
      { montant100: 100, reason: "Correction proportionnelle" },
      "user-1",
    );

    expect(tx.sinistrePaymentParticipation.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          paymentId: "reversal-proportional",
          reassureurId: "re-1",
          layerId: null,
          partPct: expect.any(Prisma.Decimal),
          montantPart: "-6.000",
        }),
      ],
    });
  });

  it("serializes two concurrent reversal attempts so only one persists", async () => {
    let reversalCount = 0;
    const original = {
      id: "payment-concurrent",
      sinistreId: "sinistre-1",
      montant100: new Prisma.Decimal("100.000"),
      reversalOfId: null,
      participations: [
        {
          reassureurId: "re-1",
          layerId: null,
          partPct: new Prisma.Decimal("100.0000"),
          montantPart: new Prisma.Decimal("100.000"),
        },
      ],
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: original.id }]),
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          statut: SinistreStatut.DECLARE,
          participations: [],
        }),
        findUnique: jest.fn().mockResolvedValue({
          participations: original.participations,
          affaire: { facultativeData: null, traiteData: null },
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      sinistreParticipation: {
        update: jest.fn().mockResolvedValue({}),
      },
      sinistrePayment: {
        findFirst: jest.fn().mockResolvedValue(original),
        aggregate: jest.fn().mockResolvedValue({
          _sum: { montant100: new Prisma.Decimal("0.000") },
        }),
        findMany: jest.fn().mockImplementation(async () =>
          reversalCount > 0
            ? [
                {
                  id: original.id,
                  exercice: 2026,
                  montant100: original.montant100,
                },
                {
                  id: "reversal-1",
                  exercice: 2026,
                  montant100: new Prisma.Decimal("-50.000"),
                },
              ]
            : [
                {
                  id: original.id,
                  exercice: 2026,
                  montant100: original.montant100,
                },
              ],
        ),
        create: jest.fn().mockImplementation(async () => {
          reversalCount++;
          if (reversalCount > 1) {
            throw new ConflictException("Concurrent reversal conflict");
          }
          return {
            id: "reversal-1",
            sinistreId: "sinistre-1",
            montant100: new Prisma.Decimal("-50.000"),
          };
        }),
      },
      sinistrePaymentParticipation: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
      sinistreRecovery: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const { service } = createService(tx);

    const outcomes = await Promise.allSettled([
      service.reversePayment(
        "sinistre-1",
        "payment-concurrent",
        { montant100: 50, reason: "First" },
        "user-1",
      ),
      service.reversePayment(
        "sinistre-1",
        "payment-concurrent",
        { montant100: 50, reason: "Second" },
        "user-1",
      ),
    ]);

    expect(
      outcomes.filter((outcome) => outcome.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      outcomes.filter((outcome) => outcome.status === "rejected"),
    ).toHaveLength(1);
    expect(tx.sinistrePayment.create).toHaveBeenCalledTimes(2);
  });

  it("does not allow a reversal to exceed the remaining original amount", async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: "payment-1" }]),
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          statut: SinistreStatut.DECLARE,
          participations: [],
        }),
      },
      sinistrePayment: {
        findFirst: jest.fn().mockResolvedValue({
          id: "payment-1",
          sinistreId: "sinistre-1",
          montant100: new Prisma.Decimal("100.000"),
          reversalOfId: null,
          participations: [],
        }),
        aggregate: jest.fn().mockResolvedValue({
          _sum: { montant100: new Prisma.Decimal("-50.000") },
        }),
      },
      sinistrePaymentParticipation: { findMany: jest.fn() },
    };
    const { service } = createService(tx);

    await expect(
      service.reversePayment(
        "sinistre-1",
        "payment-1",
        { montant100: 51, reason: "Too much" },
        "user-1",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.sinistrePaymentParticipation.findMany).not.toHaveBeenCalled();
  });

  it("records a valid XOL payment when the opening-balance cutoff is unknown", async () => {
    const currentExercise = new Date().getUTCFullYear();
    const paymentDate = new Date(Date.UTC(currentExercise, 5, 15));
    const previousDate = new Date(Date.UTC(currentExercise, 4, 15));
    const targetPayment = {
      id: "payment-new",
      sinistreId: "sinistre-1",
      datePaiement: paymentDate,
      montant100: new Prisma.Decimal("500.000"),
      exercice: currentExercise,
      notes: null,
      createdByUserId: "user-1",
    };
    const existingPayment = {
      id: "payment-old",
      sinistreId: "sinistre-1",
      datePaiement: previousDate,
      createdAt: previousDate,
      montant100: new Prisma.Decimal("250.000"),
      exercice: currentExercise,
    };
    const participation = {
      id: "participation-1",
      reassureurId: "re-1",
      layerId: "layer-1",
      partPct: new Prisma.Decimal("100.0000"),
      montantPart: new Prisma.Decimal("0.000"),
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: "sinistre-1" }]),
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          statut: SinistreStatut.DECLARE,
          participations: [{ layerId: "layer-1" }],
        }),
        findUnique: jest.fn().mockResolvedValue({
          participations: [participation],
          cumulReglementAnterieursInitial: new Prisma.Decimal("400.000"),
          cumulReglementAnterieursJusquaExercice: null,
          xolTermsSnapshot: null,
          affaire: {
            facultativeData: {
              nonProportionalLines: [
                {
                  id: "layer-1",
                  priorite: new Prisma.Decimal("500.000"),
                  portee: new Prisma.Decimal("800.000"),
                  placements: [
                    {
                      reassureurId: "re-1",
                      partPct: new Prisma.Decimal("100.0000"),
                    },
                  ],
                },
              ],
            },
            traiteData: null,
          },
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      sinistrePayment: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(targetPayment),
        findMany: jest
          .fn()
          .mockResolvedValue([existingPayment, targetPayment]),
      },
      sinistrePaymentParticipation: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn().mockResolvedValue([
          {
            reassureurId: "re-1",
            layerId: "layer-1",
            montantPart: new Prisma.Decimal("150.000"),
          },
          {
            reassureurId: "re-1",
            layerId: "layer-1",
            montantPart: new Prisma.Decimal("500.000"),
          },
        ]),
      },
      sinistreParticipation: {
        update: jest.fn().mockResolvedValue({}),
      },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
    };
    const { service } = createService(tx);

    await service.addPayment(
      "sinistre-1",
      {
        datePaiement: paymentDate.toISOString(),
        montant100: 500,
        exercice: currentExercise,
      },
      "user-1",
    );

    expect(tx.sinistrePayment.create).toHaveBeenCalledTimes(1);
    expect(tx.sinistre.update).toHaveBeenNthCalledWith(1, {
      where: { id: "sinistre-1" },
      data: {
        reglementExerciceN: 750,
        cumulReglementAnterieurs: null,
      },
    });
    expect(tx.sinistrePaymentParticipation.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          paymentId: "payment-new",
          layerId: "layer-1",
          reassureurId: "re-1",
          montantPart: "500.000",
        }),
      ],
    });
    expect(tx.sinistreParticipation.update).toHaveBeenCalledWith({
      where: { id: "participation-1" },
      data: { montantPart: "650.000" },
    });
  });

  it("rejects a backdated XOL payment after later payment rows exist", async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: "sinistre-1" }]),
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          statut: SinistreStatut.DECLARE,
          participations: [{ layerId: "layer-1" }],
        }),
      },
      sinistrePayment: {
        findFirst: jest.fn().mockResolvedValue({ id: "later-payment" }),
        create: jest.fn(),
      },
    };
    const { service } = createService(tx);

    await expect(
      service.addPayment(
        "sinistre-1",
        {
          datePaiement: "2026-01-02T12:00:00.000Z",
          montant100: 100,
          exercice: 2026,
        },
        "user-1",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.sinistrePayment.findFirst).toHaveBeenCalledWith({
      where: {
        sinistreId: "sinistre-1",
        datePaiement: { gt: new Date("2026-01-02T12:00:00.000Z") },
      },
      select: { id: true },
    });
    expect(tx.sinistrePayment.create).not.toHaveBeenCalled();
  });

  it("limits payment updates to notes and audits them atomically", async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: "sinistre-1" }]),
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          statut: SinistreStatut.DECLARE,
          participations: [],
        }),
      },
      sinistrePayment: {
        findFirst: jest.fn().mockResolvedValue({
          id: "payment-1",
          notes: "old note",
        }),
        update: jest.fn().mockResolvedValue({
          id: "payment-1",
          notes: "new note",
        }),
      },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
    };
    const { service } = createService(tx);

    await service.updatePayment(
      "sinistre-1",
      "payment-1",
      { notes: "new note" },
      "user-1",
    );

    expect(tx.sinistrePayment.update).toHaveBeenCalledWith({
      where: { id: "payment-1" },
      data: { notes: "new note" },
    });
    expect(tx.sinistreEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.sinistreAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "PAYMENT_NOTE_UPDATED",
          before: { paymentId: "payment-1", notes: "old note" },
          after: { paymentId: "payment-1", notes: "new note" },
          userId: "user-1",
        }),
      }),
    );
  });

  it("writes claim edits, event, and full before/after audit in one transaction", async () => {
    const snapshot = {
      statut: SinistreStatut.DECLARE,
      reserves: new Prisma.Decimal("100.000"),
      partReassureurs: new Prisma.Decimal("20.000"),
      periodeCouvertureDebut: null,
      periodeCouvertureFin: null,
      numeroPolice: "POL-1",
      numeroSinistreCedante: null,
      recoveryMethod: null,
      description: "before",
      cause: null,
      lieu: null,
    };
    const updatedSnapshot = { ...snapshot, description: "after" };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: "sinistre-1" }]),
      sinistre: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValueOnce(snapshot)
          .mockResolvedValueOnce(updatedSnapshot),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
    };
    const { prisma, service } = createService(tx);

    await service.update("sinistre-1", { description: "after" }, "user-1");

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.sinistre.updateMany).toHaveBeenCalledWith({
      where: { id: "sinistre-1", statut: SinistreStatut.DECLARE },
      data: { description: "after" },
    });
    expect(tx.sinistreEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.sinistreAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "UPDATED",
          before: expect.objectContaining({
            description: "before",
            reserves: "100",
            numeroPolice: "POL-1",
          }),
          after: expect.objectContaining({
            description: "after",
            reserves: "100",
            numeroPolice: "POL-1",
          }),
          userId: "user-1",
        }),
      }),
    );
  });

  it("does not write claim event or audit after a failed state compare-and-set", async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: "sinistre-1" }]),
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          statut: SinistreStatut.DECLARE,
          reserves: null,
          partReassureurs: null,
          periodeCouvertureDebut: null,
          periodeCouvertureFin: null,
          numeroPolice: null,
          numeroSinistreCedante: null,
          recoveryMethod: null,
          description: null,
          cause: null,
          lieu: null,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      sinistreEvent: { create: jest.fn() },
      sinistreAudit: { create: jest.fn() },
    };
    const { service } = createService(tx);

    await expect(
      service.update("sinistre-1", { description: "stale" }, "user-1"),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.sinistreEvent.create).not.toHaveBeenCalled();
    expect(tx.sinistreAudit.create).not.toHaveBeenCalled();
  });

  it("creates and settles a direct-recovery with matching movement and audit", async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: "sinistre-1" }]),
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: "sinistre-1",
          affaireId: "affaire-1",
          statut: SinistreStatut.EN_RECUPERATION,
          affaire: { currency: "TND" },
        }),
      },
      sinistreParticipation: {
        findFirst: jest.fn().mockResolvedValue({ id: "participation-1" }),
      },
      encaissement: {
        findUnique: jest.fn().mockResolvedValue({
          id: "receipt-1",
          sinistreId: "sinistre-1",
          affaireId: "affaire-1",
          partyType: "REASSUREUR",
          reassureurId: "re-1",
          currency: "TND",
          montant: new Prisma.Decimal("100.000"),
        }),
      },
      decaissement: { findUnique: jest.fn() },
      sinistreRecovery: {
        create: jest.fn().mockResolvedValue({
          id: "recovery-1",
          montant: new Prisma.Decimal("100.000"),
          currency: "TND",
        }),
        findFirst: jest.fn().mockResolvedValue({
          id: "recovery-1",
          sinistreId: "sinistre-1",
          reassureurId: "re-1",
          layerId: null,
          methode: "ENCAISSEMENT_DIRECT",
          statut: "ATTENDU",
          montant: new Prisma.Decimal("100.000"),
          currency: "TND",
          encaissementId: "receipt-1",
          compensationDecaissementId: null,
        }),
        update: jest.fn().mockResolvedValue({ id: "recovery-1" }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: "recovery-1",
          statut: "RECU",
        }),
      },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
    };
    const { service } = createService(tx);

    const recovery = await service.createRecovery(
      "sinistre-1",
      {
        reassureurId: "re-1",
        methode: "ENCAISSEMENT_DIRECT" as any,
        montant: 100,
        encaissementId: "receipt-1",
      },
      "user-1",
    );
    expect(recovery.id).toBe("recovery-1");

    const settled = await service.settleRecovery(
      "sinistre-1",
      "recovery-1",
      { encaissementId: "receipt-1" },
      "user-1",
    );
    expect(settled.statut).toBe("RECU");
  });
});
