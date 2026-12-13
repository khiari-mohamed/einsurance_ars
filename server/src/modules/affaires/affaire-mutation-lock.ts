import { BadRequestException, NotFoundException } from "@nestjs/common";
import { AffaireStatut, Prisma } from "@prisma/client";

export async function acquireContractMutationLock(
  tx: Prisma.TransactionClient,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(2147418111, 20261206)`;
}

export async function lockAffaireForMutation(
  tx: Prisma.TransactionClient,
  affaireId: string,
): Promise<AffaireStatut> {
  await acquireContractMutationLock(tx);
  return lockAffaireRowForMutation(tx, affaireId);
}

export async function lockAffaireRowForMutation(
  tx: Prisma.TransactionClient,
  affaireId: string,
): Promise<AffaireStatut> {
  await tx.$queryRaw`SELECT "id" FROM "Affaire" WHERE "id" = ${affaireId} FOR UPDATE`;
  const affaire = await tx.affaire.findUnique({
    where: { id: affaireId },
    select: { statut: true, isActive: true },
  });
  if (!affaire || !affaire.isActive)
    throw new NotFoundException("Affaire introuvable");
  return affaire.statut;
}

export function assertAffaireNotPlaced(statut: AffaireStatut): void {
  if (statut === AffaireStatut.PLACEMENT_REALISE) {
    throw new BadRequestException(
      "Une affaire placée ne peut plus être modifiée",
    );
  }
}
