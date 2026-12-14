import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { SequenceService } from "../../shared/services/sequence.service";
import { CashCallService } from "./cash-call.service";
import { SinistreNotificationService } from "./sinistre-notification.service";
import { SinistreValidationService } from "./sinistre-validation.service";
import { SinistresService } from "./sinistres.service";

describe("SinistresService.adjustSap", () => {
  it("audits both SAP and reserves in the same transaction as the snapshot update", async () => {
    const exercice = new Date().getFullYear();
    const prisma = {
      sinistreSap: { upsert: jest.fn().mockResolvedValue({}) },
      sinistreReserveSnapshot: { upsert: jest.fn().mockResolvedValue({}) },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(async (operations: Promise<unknown>[]) =>
        Promise.all(operations),
      ),
    };
    const service = new SinistresService(
      prisma as unknown as PrismaService,
      {} as SequenceService,
      {} as SinistreValidationService,
      {} as SinistreNotificationService,
      {} as CashCallService,
    );
    const snapshot = {
      reserves: new Prisma.Decimal("450.125"),
      reserveSnapshots: [],
      saps: [
        {
          id: "sap-1",
          sinistreId: "sinistre-1",
          exercice,
          dateArrete: new Date(`${exercice}-12-31T00:00:00.000Z`),
          sap: new Prisma.Decimal("120.500"),
          reserves: new Prisma.Decimal("430.250"),
          declaredAt: new Date(`${exercice}-12-31T00:00:00.000Z`),
        },
      ],
    } as unknown as Awaited<ReturnType<SinistresService["findOne"]>>;
    jest.spyOn(service, "findOne").mockResolvedValue(snapshot);

    await service.adjustSap(
      "sinistre-1",
      { sap: 900.75, note: "Annual SAP review" },
      "user-1",
    );

    expect(prisma.sinistreAudit.create).toHaveBeenCalledWith({
      data: {
        sinistreId: "sinistre-1",
        action: "SAP_ADJUSTED",
        before: { sap: 120.5, reserves: 430.25, exercice },
        after: { sap: 900.75, reserves: 450.125, exercice },
        userId: "user-1",
      },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction.mock.calls[0][0]).toHaveLength(4);
  });

  it("allows an explicit historical exercise instead of always using the current year", async () => {
    const prisma = {
      sinistreSap: { upsert: jest.fn().mockResolvedValue({}) },
      sinistreReserveSnapshot: { upsert: jest.fn().mockResolvedValue({}) },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn(async (operations: Promise<unknown>[]) =>
        Promise.all(operations),
      ),
    };
    const service = new SinistresService(
      prisma as unknown as PrismaService,
      {} as SequenceService,
      {} as SinistreValidationService,
      {} as SinistreNotificationService,
      {} as CashCallService,
    );
    jest.spyOn(service, "findOne").mockResolvedValue({
      reserves: new Prisma.Decimal("300.000"),
      saps: [],
      reserveSnapshots: [
        {
          exercice: 2024,
          reserves: new Prisma.Decimal("250.000"),
          dateArrete: new Date("2024-12-31T00:00:00.000Z"),
        },
      ],
    } as unknown as Awaited<ReturnType<SinistresService["findOne"]>>);

    await service.adjustSap(
      "sinistre-1",
      { sap: 125.25, exercice: 2024, note: "Historic arrears" },
      "user-1",
    );

    expect(prisma.sinistreSap.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          sinistreId_exercice: {
            sinistreId: "sinistre-1",
            exercice: 2024,
          },
        },
        create: expect.objectContaining({
          exercice: 2024,
          dateArrete: new Date("2024-12-31T00:00:00.000Z"),
        }),
      }),
    );
  });
});
