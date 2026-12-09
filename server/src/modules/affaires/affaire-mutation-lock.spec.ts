import { AffaireStatut } from "@prisma/client";
import { lockAffaireForMutation } from "./affaire-mutation-lock";

describe("lockAffaireForMutation", () => {
  it("rejects an affaire that was soft-deleted before the locked read", async () => {
    const tx = {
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
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.$queryRaw.mock.invocationCallOrder[1],
    );
    expect(tx.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(
      tx.affaire.findUnique.mock.invocationCallOrder[0],
    );
  });
});
