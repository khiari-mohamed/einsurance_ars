import { BadRequestException } from '@nestjs/common';
import { AffaireType, BordereauType, Prisma, ReassuranceType } from '@prisma/client';
import {
  acquireContractMutationLock,
  lockAffaireRowForMutation,
} from '../affaires/affaire-mutation-lock';

export async function assertFacXolReinsurerCessionAllowed(
  type: BordereauType,
  affaireId: string | null | undefined,
  situationId: string | null | undefined,
  tx: Prisma.TransactionClient,
): Promise<void> {
  if (type !== BordereauType.CESSION_REASSUREUR) return;

  await acquireContractMutationLock(tx);
  const affaireIds = new Set<string>();
  if (affaireId) affaireIds.add(affaireId);
  if (situationId) {
    const situation = await tx.situation.findUnique({
      where: { id: situationId },
      select: {
        traite: { select: { affaireId: true } },
        lines: { select: { affaireId: true } },
      },
    });
    if (situation?.traite?.affaireId) affaireIds.add(situation.traite.affaireId);
    for (const line of situation?.lines ?? []) affaireIds.add(line.affaireId);
  }

  for (const id of [...affaireIds].sort()) {
    await lockAffaireRowForMutation(tx, id);
    const affaire = await tx.affaire.findUnique({
      where: { id },
      select: {
        type: true,
        facultativeData: { select: { reassuranceType: true } },
      },
    });
    if (
      affaire?.type === AffaireType.FACULTATIVE
      && affaire.facultativeData?.reassuranceType === ReassuranceType.NON_PROPORTIONNEL
    ) {
      throw new BadRequestException(
        'Le bordereau de cession réassureur FAC XOL est suspendu dans l’attente de la confirmation ARS; utilisez la facture de dépôt de prime autorisée.',
      );
    }
  }
}
