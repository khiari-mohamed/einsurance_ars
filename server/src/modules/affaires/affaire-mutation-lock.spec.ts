import { AffaireStatut } from "@prisma/client";
import { lockAffaireForMutation } from "./affaire-mutation-lock";

describe("lockAffaireForMutation", () => {
  it("rejects an affaire that was soft-deleted before the locked read", async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockResolvedValue([]),
      affaire: {
        findUnique: jest.fn().mockResolvedValue({
          statut: AffaireStatut.EN_COTATION,
          isActive: false,
        }),
      },
    };

    await expect(
      lockAffaireForMutation(tx as never, "affaire-deleted"),
    ).rejects.toThrow("Affaire introuvable");
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.$queryRaw.mock.invocationCallOrder[0],
    );
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.affaire.findUnique.mock.invocationCallOrder[0],
    );
  });
});
