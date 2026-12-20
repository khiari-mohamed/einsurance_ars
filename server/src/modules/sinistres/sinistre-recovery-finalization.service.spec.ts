import { BadRequestException } from "@nestjs/common";
import { SinistreStatut } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { EmailService } from "../../shared/services/email.service";
import { NotificationService } from "../../shared/services/notification.service";
import { SinistreNotificationService } from "./sinistre-notification.service";

describe("Sinistre recovery finalization", () => {
  function createHarness(sinistre: Record<string, any>) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: sinistre.id }]),
      sinistre: {
        findUniqueOrThrow: jest.fn().mockResolvedValue(sinistre),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
      sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    };
    const service = new SinistreNotificationService(
      prisma as unknown as PrismaService,
      {} as EmailService,
      {} as NotificationService,
    );
    return { service, tx };
  }

  const openingOnlyClaim = (recoveries: Array<Record<string, any>>) => ({
    id: "sinistre-opening-only",
    statut: SinistreStatut.EN_RECUPERATION,
    participations: [
      {
        reassureurId: "re-1",
        layerId: "layer-1",
        // This aggregate includes the opening cumulative participation.
        montantPart: "600.000",
      },
    ],
    recoveries,
  });

  it("rejects finalization when an opening-only claim is only partially recovered", async () => {
    const { service, tx } = createHarness(
      openingOnlyClaim([
        {
          reassureurId: "re-1",
          layerId: "layer-1",
          statut: "RECU",
          montant: "599.999",
        },
      ]),
    );

    await expect(
      service.finalizeRecovery("sinistre-opening-only", "user-1"),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.sinistre.updateMany).not.toHaveBeenCalled();
  });

  it("accepts finalization when the full opening-only amount is recovered", async () => {
    const { service, tx } = createHarness(
      openingOnlyClaim([
        {
          reassureurId: "re-1",
          layerId: "layer-1",
          statut: "RECU",
          montant: "600.000",
        },
      ]),
    );

    await expect(
      service.finalizeRecovery("sinistre-opening-only", "user-1"),
    ).resolves.toBeUndefined();
    expect(tx.sinistre.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "sinistre-opening-only",
          statut: SinistreStatut.EN_RECUPERATION,
        },
        data: expect.objectContaining({ statut: SinistreStatut.RECUPERE }),
      }),
    );
  });

  it("requires complete recovery for every reinsurer and layer", async () => {
    const claim = openingOnlyClaim([
      {
        reassureurId: "re-1",
        layerId: "layer-1",
        statut: "RECU",
        montant: "600.000",
      },
    ]);
    claim.participations.push({
      reassureurId: "re-2",
      layerId: "layer-2",
      montantPart: "100.000",
    });
    const { service, tx } = createHarness(claim);

    await expect(
      service.finalizeRecovery("sinistre-opening-only", "user-1"),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.sinistre.updateMany).not.toHaveBeenCalled();
  });
});