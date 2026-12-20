import { BadRequestException, ConflictException } from "@nestjs/common";
import { CashCallStatut } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { EmailService } from "../../shared/services/email.service";
import { NotificationService } from "../../shared/services/notification.service";
import { CashCallService } from "./cash-call.service";

describe("CashCallService", () => {
  const cashCall = {
    id: "older-cash-call",
    sinistreId: "sinistre-1",
    statut: CashCallStatut.EN_ATTENTE_PAIEMENT,
  };

  function createService() {
    const tx = {
      cashCall: {
        findFirst: jest.fn().mockResolvedValue(cashCall),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(cashCall),
      },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistre: {
        update: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue({
          id: "sinistre-1",
          affaireId: "affaire-1",
          affaire: { currency: "TND" },
        }),
      },
      encaissement: {
        findUnique: jest.fn().mockResolvedValue({
          id: "receipt-1",
          sinistreId: "sinistre-1",
          affaireId: "affaire-1",
          partyType: "REASSUREUR",
          reassureurId: "re-1",
          currency: "TND",
          montant: 125.5,
        }),
      },
      sinistreRecovery: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: "recovery-1" }),
        update: jest.fn().mockResolvedValue({ id: "recovery-1" }),
      },
      sinistreParticipation: {
        findMany: jest.fn().mockImplementation((args: any) => {
          if (args?.where?.layerId?.not === null) {
            return Promise.resolve([]);
          }
          return Promise.resolve([{ layerId: null }]);
        }),
        findFirst: jest.fn().mockResolvedValue({ id: "participation-1" }),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    };
    const service = new CashCallService(
      prisma as unknown as PrismaService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
      {} as EmailService,
    );
    return { prisma, tx, service };
  }

  it("creates the CashCall follow-up task in the same transaction with its claim link", async () => {
    const sinistre = {
      id: "sinistre-1",
      affaireId: "affaire-1",
      numero: "SIN-1",
      affaire: { cedante: {}, currency: "TND" },
      cashCalls: [],
    };
    const cashCallRecord = { id: "cash-call-1", sinistreId: "sinistre-1" };
    const prisma = {
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue(sinistre),
        update: jest.fn().mockResolvedValue({}),
      },
      cashCall: { create: jest.fn().mockResolvedValue(cashCallRecord) },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      workflowTask: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn((operations: Promise<unknown>[]) =>
        Promise.all(operations),
      ),
    };
    const service = new CashCallService(
      prisma as unknown as PrismaService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
      {} as EmailService,
    );

    await service.trigger("sinistre-1", { montantDemande: 100 }, "user-1");

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.workflowTask.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: "CASH_CALL_FOLLOW_UP",
        affaireId: "affaire-1",
        sinistreId: "sinistre-1",
        createdById: "user-1",
      }),
    });
  });

  it("advances the explicitly selected CashCall", async () => {
    const { tx, service } = createService();
    tx.cashCall.findFirst.mockResolvedValue({
      ...cashCall,
      statut: CashCallStatut.DECLENCHE,
    });

    await service.advanceStatut(
      "sinistre-1",
      "older-cash-call",
      CashCallStatut.REASSUREUR_CONTACTE,
      "user-1",
    );

    expect(tx.cashCall.findFirst).toHaveBeenCalledWith({
      where: { id: "older-cash-call", sinistreId: "sinistre-1" },
    });
    expect(tx.cashCall.updateMany).toHaveBeenCalledWith({
      where: {
        id: "older-cash-call",
        sinistreId: "sinistre-1",
        statut: CashCallStatut.DECLENCHE,
      },
      data: { statut: CashCallStatut.REASSUREUR_CONTACTE },
    });
    expect(tx.sinistreEvent.create).toHaveBeenCalledTimes(1);
  });

  it("records payment against the explicitly selected CashCall", async () => {
    const { tx, service } = createService();

    await service.recordPayment(
      "sinistre-1",
      "older-cash-call",
      125.5,
      "user-1",
      "receipt-1",
    );

    expect(tx.cashCall.findFirst).toHaveBeenCalledWith({
      where: { id: "older-cash-call", sinistreId: "sinistre-1" },
    });
    expect(tx.cashCall.updateMany).toHaveBeenCalledWith({
      where: {
        id: "older-cash-call",
        sinistreId: "sinistre-1",
        statut: CashCallStatut.EN_ATTENTE_PAIEMENT,
      },
      data: expect.objectContaining({
        montantRecu: 125.5,
        statut: CashCallStatut.PAIEMENT_RECU,
        datePaiement: expect.any(Date),
      }),
    });
    expect(tx.sinistreEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.sinistre.update).not.toHaveBeenCalled();
  });

  it("uses the claim currency in CashCall payment events", async () => {
    const { tx, service } = createService();
    tx.sinistre.findUnique.mockResolvedValue({
      id: "sinistre-1",
      affaireId: "affaire-1",
      affaire: { currency: "EUR" },
    });
    tx.encaissement.findUnique.mockResolvedValue({
      id: "receipt-eur",
      sinistreId: "sinistre-1",
      affaireId: "affaire-1",
      partyType: "REASSUREUR",
      reassureurId: "re-1",
      currency: "EUR",
      montant: 125.5,
    });

    await service.recordPayment(
      "sinistre-1",
      "older-cash-call",
      125.5,
      "user-1",
      "receipt-eur",
    );

    expect(tx.sinistreEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: "Paiement cash call reçu: 125.5 EUR",
      }),
    });
  });

  it("rejects an existing XOL CashCall recovery without a layer", async () => {
    const { tx, service } = createService();
    tx.sinistreRecovery.findUnique.mockResolvedValue({
      id: "recovery-1",
      montant: 125.5,
      reassureurId: "re-1",
      currency: "TND",
      layerId: null,
    });

    await expect(
      service.recordPayment(
        "sinistre-1",
        "older-cash-call",
        125.5,
        "user-1",
        "receipt-1",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.sinistreRecovery.update).not.toHaveBeenCalled();
  });

  it("rejects an existing recovery that belongs to another claim", async () => {
    const { tx, service } = createService();
    tx.sinistreRecovery.findUnique.mockResolvedValue({
      id: "recovery-2",
      sinistreId: "sinistre-b",
      montant: 125.5,
      reassureurId: "re-1",
      currency: "TND",
      layerId: null,
    });

    await expect(
      service.recordPayment(
        "sinistre-1",
        "older-cash-call",
        125.5,
        "user-1",
        "receipt-1",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.cashCall.updateMany).not.toHaveBeenCalled();
    expect(tx.sinistreRecovery.update).not.toHaveBeenCalled();
  });

  it("rejects reconciliation when an existing recovery amount differs from the receipt", async () => {
    const { tx, service } = createService();
    tx.sinistreRecovery.findUnique.mockResolvedValue({
      id: "recovery-1",
      montant: 100,
      reassureurId: "re-1",
      currency: "TND",
      encaissementId: null,
    });

    await expect(
      service.recordPayment(
        "sinistre-1",
        "older-cash-call",
        125.5,
        "user-1",
        "receipt-1",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.sinistreRecovery.update).not.toHaveBeenCalled();
  });

  it("rejects a zero or non-finite received amount before opening a transaction", async () => {
    const { prisma, tx, service } = createService();

    await expect(
      service.recordPayment("sinistre-1", "older-cash-call", 0, "user-1"),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.recordPayment(
        "sinistre-1",
        "older-cash-call",
        Number.NaN,
        "user-1",
        "receipt-1",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.$transaction).toHaveBeenCalledTimes(0);
    expect(tx.cashCall.updateMany).not.toHaveBeenCalled();
  });

  it("requires a linked Encaissement before marking a CashCall paid", async () => {
    const { prisma, tx, service } = createService();

    await expect(
      service.recordPayment("sinistre-1", "older-cash-call", 125, "user-1"),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.$transaction).toHaveBeenCalledTimes(0);
    expect(tx.cashCall.updateMany).not.toHaveBeenCalled();
  });

  it("rejects a CashCall ID that does not belong to the requested Sinistre", async () => {
    const { tx, service } = createService();
    tx.cashCall.findFirst.mockResolvedValue(null);

    await expect(
      service.recordPayment(
        "sinistre-1",
        "cash-call-from-another-sinistre",
        125.5,
        "user-1",
        "receipt-1",
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.cashCall.updateMany).not.toHaveBeenCalled();
  });

  it("does not create a status event when the expected status no longer matches", async () => {
    const { tx, service } = createService();
    tx.cashCall.findFirst.mockResolvedValue({
      ...cashCall,
      statut: CashCallStatut.DECLENCHE,
    });
    tx.cashCall.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.advanceStatut(
        "sinistre-1",
        "older-cash-call",
        CashCallStatut.REASSUREUR_CONTACTE,
        "user-1",
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(tx.sinistreEvent.create).not.toHaveBeenCalled();
  });

  it("allows only one of two concurrent payment requests to claim the pending CashCall", async () => {
    const { tx, service } = createService();
    let readers = 0;
    let releaseReaders!: () => void;
    const bothReadersReady = new Promise<void>((resolve) => {
      releaseReaders = resolve;
    });
    tx.cashCall.findFirst.mockImplementation(async () => {
      readers += 1;
      if (readers === 2) releaseReaders();
      await bothReadersReady;
      return { ...cashCall, statut: CashCallStatut.EN_ATTENTE_PAIEMENT };
    });

    let currentStatus = CashCallStatut.EN_ATTENTE_PAIEMENT;
    tx.cashCall.updateMany.mockImplementation(async (args) => {
      if (args.where.statut !== currentStatus) return { count: 0 };
      currentStatus = args.data.statut;
      return { count: 1 };
    });

    const outcomes = await Promise.allSettled([
      service.recordPayment(
        "sinistre-1",
        "older-cash-call",
        100,
        "user-1",
        "receipt-1",
      ),
      service.recordPayment(
        "sinistre-1",
        "older-cash-call",
        125,
        "user-1",
        "receipt-1",
      ),
    ]);

    const succeeded = outcomes.filter(
      (outcome) => outcome.status === "fulfilled",
    );
    const failed = outcomes.filter((outcome) => outcome.status === "rejected");
    expect(readers).toBe(2);
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    if (failed[0].status === "rejected") {
      expect(failed[0].reason).toBeInstanceOf(ConflictException);
    }
    expect(tx.sinistreEvent.create).toHaveBeenCalledTimes(1);
    expect(tx.sinistre.update).not.toHaveBeenCalled();
  });
});
