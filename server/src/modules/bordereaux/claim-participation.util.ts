import { BadRequestException } from '@nestjs/common';

export interface HistoricalParticipationSnapshot {
  reassureurId: string;
  layerId: string | null;
  partPct: unknown;
  montantPart: unknown;
  reassureur: { code: string };
}

export function requireHistoricalParticipationSnapshot(
  paymentId: string,
  participations: readonly HistoricalParticipationSnapshot[],
): readonly HistoricalParticipationSnapshot[] {
  if (participations.length === 0) {
    throw new BadRequestException(
      `Paiement ${paymentId}: aucune participation historique persistée — aucune allocation ne peut être reconstituée`,
    );
  }
  for (const participation of participations) {
    if (!participation.reassureurId || participation.montantPart == null || participation.partPct == null) {
      throw new BadRequestException(
        `Paiement ${paymentId}: participation historique incomplète — aucune allocation ne peut être reconstituée`,
      );
    }
  }
  return participations;
}
