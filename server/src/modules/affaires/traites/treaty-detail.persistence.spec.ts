import { AffaireType, Periodicite, Prisma } from "@prisma/client";
import { CommissionCalculatorService } from "../commission-calculator.service";
import { TraiteDataDto } from "../traites/dto/traite-data.dto";
import { createTreatyDetail } from "./treaty-detail.persistence";

describe("createTreatyDetail PMD schedule", () => {
  function makeTransaction() {
    const tx = {
      traiteAffaire: {
        create: jest.fn().mockResolvedValue({ id: "traite-1" }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: "traite-1" }),
      },
      pmdInstalment: {
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    return tx;
  }

  it("does not infer PMD instalments from account periodicity", async () => {
    const tx = makeTransaction();
    const input = {
      dateEffet: "2026-01-01",
      dateEcheance: "2026-12-31",
      reassuranceType: "PROPORTIONNEL",
      periodicite: Periodicite.TRIMESTRIELLE,
      pmd: 1000,
    } as TraiteDataDto;

    await createTreatyDetail(
      tx as unknown as Prisma.TransactionClient,
      "affaire-1",
      AffaireType.TRAITE,
      input,
      new CommissionCalculatorService(),
    );

    expect(tx.pmdInstalment.createMany).not.toHaveBeenCalled();
  });

  it("continues to persist manually supplied PMD instalments", async () => {
    const tx = makeTransaction();
    const input = {
      dateEffet: "2026-01-01",
      dateEcheance: "2026-12-31",
      reassuranceType: "PROPORTIONNEL",
      periodicite: Periodicite.TRIMESTRIELLE,
      pmd: 1000,
      pmdInstalments: [{
        numeroTranche: 1,
        dateEcheance: "2026-04-01",
        montant: 1000,
      }],
    } as TraiteDataDto;

    await createTreatyDetail(
      tx as unknown as Prisma.TransactionClient,
      "affaire-1",
      AffaireType.TRAITE,
      input,
      new CommissionCalculatorService(),
    );

    expect(tx.pmdInstalment.createMany).toHaveBeenCalledWith({
      data: [{
        numeroTranche: 1,
        dateEcheance: new Date("2026-04-01"),
        montant: 1000,
        tauxDeduction: undefined,
        traiteId: "traite-1",
      }],
    });
  });
});
