import { PrismaService } from "../../prisma/prisma.service";
import { NotificationService } from "../../shared/services/notification.service";
import { SinistreCronService } from "./sinistre-cron.service";

describe("SinistreCronService reserve snapshot batch", () => {
  it("claims SAP task generation atomically and sends an idempotent IRDS notification", async () => {
    const batch = {
      id: "batch-2026",
      taskStatus: "PENDING",
      taskOwnerToken: null,
      taskLeaseUntil: null,
    };
    let claimed = false;
    const prisma = {
      sinistreReserveSnapshotBatch: {
        updateMany: jest.fn().mockImplementation(async () => {
          if (claimed) return { count: 0 };
          claimed = true;
          return { count: 1 };
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      traiteAffaire: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "traite-1",
            affaireId: "affaire-1",
            reassuranceType: "NON_PROPORTIONNEL",
            affaire: {
              statut: "PLACEMENT_REALISE",
              numero: "TRAITE-1",
              cedante: { raisonSociale: "Cedante" },
            },
          },
        ]),
      },
      facultativeAffaire: { findMany: jest.fn().mockResolvedValue([]) },
      workflowTask: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: "task-1" }),
      },
      sapTaskNotification: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({ id: "notification-1" }),
        update: jest.fn().mockResolvedValue({ id: "notification-1" }),
      },
    };
    const notification = { notifyRole: jest.fn() };
    const service = new SinistreCronService(
      prisma as unknown as PrismaService,
      notification as unknown as NotificationService,
    );

    await (service as any).generateSapTasks(
      2026,
      new Date("2026-01-01"),
      new Date("2026-12-31"),
      batch,
    );

    expect(
      prisma.sinistreReserveSnapshotBatch.updateMany,
    ).toHaveBeenCalled();
    expect(prisma.workflowTask.create).toHaveBeenCalledTimes(1);
    expect(notification.notifyRole).toHaveBeenCalledWith(
      "SERVICE_IRDS",
      "SAP_ANNUEL",
      expect.stringContaining("TRAITE-1"),
      expect.any(String),
      { affaireId: "affaire-1", exercice: 2026 },
    );
  });

  it("marks an expired RUNNING batch with existing snapshots for reconciliation", async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      sinistreReserveSnapshotBatch: {
        findUnique: jest.fn().mockResolvedValue({
          id: "batch-2026",
          status: "RUNNING",
          leaseUntil: new Date("2020-01-01"),
        }),
        upsert: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
      sinistreReserveSnapshot: {
        count: jest.fn().mockResolvedValue(2),
        upsert: jest.fn(),
      },
      sinistre: { findMany: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
      sinistreReserveSnapshotBatch: tx.sinistreReserveSnapshotBatch,
      traiteAffaire: { findMany: jest.fn().mockResolvedValue([]) },
      facultativeAffaire: { findMany: jest.fn().mockResolvedValue([]) },
      workflowTask: { create: jest.fn() },
    };
    const service = new SinistreCronService(
      prisma as unknown as PrismaService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
    );

    await service.triggerSapYearEnd();

    expect(tx.sinistreReserveSnapshot.count).toHaveBeenCalledWith({
      where: { exercice: expect.any(Number) },
    });
    expect(tx.sinistreReserveSnapshotBatch.update).toHaveBeenCalledWith({
      where: { id: "batch-2026" },
      data: expect.objectContaining({
        status: "REQUIRES_RECONCILIATION",
        failureDetails: expect.objectContaining({
          snapshotCount: 2,
        }),
      }),
    });
    expect(tx.sinistreReserveSnapshot.upsert).not.toHaveBeenCalled();
  });

  it("does not rerun an already completed year-end batch", async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      sinistreReserveSnapshotBatch: {
        findUnique: jest.fn().mockResolvedValue({
          id: "batch-2026",
          status: "COMPLETED",
          taskStatus: "COMPLETED",
        }),
        upsert: jest.fn(),
        update: jest.fn(),
      },
      sinistre: { findMany: jest.fn() },
      sinistreReserveSnapshot: { upsert: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
      sinistreReserveSnapshotBatch: tx.sinistreReserveSnapshotBatch,
      traiteAffaire: { findMany: jest.fn().mockResolvedValue([]) },
      facultativeAffaire: { findMany: jest.fn().mockResolvedValue([]) },
      workflowTask: { create: jest.fn() },
    };
    const service = new SinistreCronService(
      prisma as unknown as PrismaService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
    );

    await service.triggerSapYearEnd();

    expect(tx.sinistre.findMany).not.toHaveBeenCalled();
    expect(tx.sinistreReserveSnapshot.upsert).not.toHaveBeenCalled();
    expect(tx.sinistreReserveSnapshotBatch.upsert).not.toHaveBeenCalled();
  });

  it("does not run if the advisory batch lock is held by another worker", async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: false }]),
      sinistreReserveSnapshotBatch: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
        update: jest.fn(),
      },
      sinistre: { findMany: jest.fn() },
      sinistreReserveSnapshot: { upsert: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
      sinistreReserveSnapshotBatch: tx.sinistreReserveSnapshotBatch,
    };
    const service = new SinistreCronService(
      prisma as unknown as PrismaService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
    );

    await service.triggerSapYearEnd();

    expect(tx.sinistreReserveSnapshotBatch.findUnique).not.toHaveBeenCalled();
    expect(tx.sinistre.findMany).not.toHaveBeenCalled();
  });
});
