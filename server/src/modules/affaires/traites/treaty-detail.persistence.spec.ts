import { AffaireType, Periodicite, Prisma } from "@prisma/client";
import { CommissionCalculatorService } from "../commission-calculator.service";
import { TraiteDataDto } from "../traites/dto/traite-data.dto";
import {
  createTreatyDetail,
  assertInstalmentsMatchPmd,
  persistTreatyCollections,
  replaceTreatyPmdInstalments,
} from "./treaty-detail.persistence";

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

  it("rejects an explicitly empty PMD schedule on treaty creation", async () => {
    const tx = makeTransaction();
    const input = {
      dateEffet: "2026-01-01",
      dateEcheance: "2026-12-31",
      reassuranceType: "PROPORTIONNEL",
      periodicite: Periodicite.TRIMESTRIELLE,
      pmd: 120,
      pmdInstalments: [],
    } as TraiteDataDto;

    await expect(
      createTreatyDetail(
        tx as unknown as Prisma.TransactionClient,
        "affaire-1",
        AffaireType.TRAITE,
        input,
        new CommissionCalculatorService(),
      ),
    ).rejects.toThrow("doit être égal au PMD");
    expect(tx.pmdInstalment.createMany).not.toHaveBeenCalled();
  });

  it("rejects a mismatching PMD schedule on treaty creation", async () => {
    const tx = makeTransaction();
    const input = {
      dateEffet: "2026-01-01",
      dateEcheance: "2026-12-31",
      reassuranceType: "PROPORTIONNEL",
      periodicite: Periodicite.TRIMESTRIELLE,
      pmd: 120,
      pmdInstalments: [{
        numeroTranche: 1,
        dateEcheance: "2026-04-01",
        montant: 100,
      }],
    } as TraiteDataDto;

    await expect(
      createTreatyDetail(
        tx as unknown as Prisma.TransactionClient,
        "affaire-1",
        AffaireType.TRAITE,
        input,
        new CommissionCalculatorService(),
      ),
    ).rejects.toThrow("doit être égal au PMD");
    expect(tx.pmdInstalment.createMany).not.toHaveBeenCalled();
  });

  describe("persistTreatyCollections PMD preservation", () => {
    it("does not replace PMD instalments when pmdInstalments is omitted", async () => {
      const tx = {
        pmdInstalment: {
          findMany: jest.fn(),
          deleteMany: jest.fn(),
          createMany: jest.fn(),
        },
      };

      await persistTreatyCollections(
        tx as never,
        "traite-1",
        {},
        new CommissionCalculatorService(),
      );

      expect(tx.pmdInstalment.findMany).not.toHaveBeenCalled();
      expect(tx.pmdInstalment.deleteMany).not.toHaveBeenCalled();
      expect(tx.pmdInstalment.createMany).not.toHaveBeenCalled();
    });
  });

  describe("replaceTreatyPmdInstalments", () => {
    it("accepts the backend tolerance boundary and rejects the next increment", () => {
      expect(() =>
        assertInstalmentsMatchPmd([{ montant: 100.0005 }], 100),
      ).not.toThrow();
      expect(() =>
        assertInstalmentsMatchPmd([{ montant: 100.0005001 }], 100),
      ).toThrow("doit être égal au PMD");
    });

    it("rejects replacing a paid schedule", async () => {
      const tx = {
        traiteAffaire: {
          findUniqueOrThrow: jest.fn().mockResolvedValue({ pmd: "100.000" }),
        },
        pmdInstalment: {
          findMany: jest.fn().mockResolvedValue([{ isPaid: true }]),
          deleteMany: jest.fn(),
          createMany: jest.fn(),
        },
      };

      await expect(
        replaceTreatyPmdInstalments(tx as never, "traite-1", [
          { numeroTranche: 1, dateEcheance: "2026-04-01", montant: 100 },
        ]),
      ).rejects.toThrow("au moins une tranche est déjà payée");
      expect(tx.pmdInstalment.deleteMany).not.toHaveBeenCalled();
      expect(tx.pmdInstalment.createMany).not.toHaveBeenCalled();
    });

    it("allows a matching replacement schedule", async () => {
      const tx = {
        traiteAffaire: {
          findUniqueOrThrow: jest.fn().mockResolvedValue({ pmd: "120.000" }),
        },
        pmdInstalment: {
          findMany: jest.fn().mockResolvedValue([{ isPaid: false }]),
          deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
          createMany: jest.fn().mockResolvedValue({ count: 2 }),
        },
      };

      await expect(
        replaceTreatyPmdInstalments(tx as never, "traite-1", [
          { numeroTranche: 1, dateEcheance: "2026-04-01", montant: 60 },
          { numeroTranche: 2, dateEcheance: "2026-10-01", montant: 60 },
        ]),
      ).resolves.toBeUndefined();
      expect(tx.pmdInstalment.deleteMany).toHaveBeenCalled();
      expect(tx.pmdInstalment.createMany).toHaveBeenCalled();
    });

    it("rejects an explicitly empty schedule for a positive PMD", async () => {
      const tx = {
        traiteAffaire: {
          findUniqueOrThrow: jest.fn().mockResolvedValue({ pmd: "120.000" }),
        },
        pmdInstalment: {
          findMany: jest.fn(),
          deleteMany: jest.fn(),
          createMany: jest.fn(),
        },
      };

      await expect(
        replaceTreatyPmdInstalments(tx as never, "traite-1", []),
      ).rejects.toThrow("doit être égal au PMD");
      expect(tx.pmdInstalment.findMany).not.toHaveBeenCalled();
      expect(tx.pmdInstalment.deleteMany).not.toHaveBeenCalled();
    });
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
