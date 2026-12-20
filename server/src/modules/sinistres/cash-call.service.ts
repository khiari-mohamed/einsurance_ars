import {
  BadRequestException,
  ConflictException,
  Injectable,
} from "@nestjs/common";
import { CashCallStatut, SinistreEventType } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationService } from "../../shared/services/notification.service";
import { EmailService } from "../../shared/services/email.service";
import { CreateCashCallDto } from "./dto/cash-call.dto";

@Injectable()
export class CashCallService {
  constructor(
    private prisma: PrismaService,
    private notification: NotificationService,
    private email: EmailService,
  ) {}

  async trigger(sinistreId: string, dto: CreateCashCallDto, userId: string) {
    if (!Number.isFinite(dto.montantDemande) || dto.montantDemande <= 0) {
      throw new BadRequestException(
        "Le montant demandé doit être supérieur à zéro.",
      );
    }

    const sinistre = await this.prisma.sinistre.findUniqueOrThrow({
      where: { id: sinistreId },
      include: { affaire: { include: { cedante: true } }, cashCalls: true },
    });

    const [cashCall] = await this.prisma.$transaction([
      this.prisma.cashCall.create({
        data: {
          sinistreId,
          statut: CashCallStatut.DECLENCHE,
          montantDemande: dto.montantDemande,
          notes: dto.notes,
        },
      }),
      this.prisma.sinistre.update({
        where: { id: sinistreId },
        data: { appelAuComptant: true },
      }),
      this.prisma.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "Direction Réassurance",
          type: SinistreEventType.APPEL_COMPTANT_DECLENCHE,
          action: `Cash call déclenché: ${dto.montantDemande} ${sinistre.affaire.currency}`,
          note: dto.notes,
        },
      }),
      this.prisma.workflowTask.create({
        data: {
          type: "CASH_CALL_FOLLOW_UP",
          statut: "EN_ATTENTE",
          affaireId: sinistre.affaireId,
          sinistreId,
          description: `Suivre le paiement du cash call sinistre ${sinistre.numero} — ${dto.montantDemande} ${sinistre.affaire.currency}`,
          createdById: userId,
        },
      }),
    ]);

    this.notification.notifyRole(
      "SERVICE_IRDS",
      "CASH_CALL_DECLENCHE",
      `Cash call: sinistre ${sinistre.numero}`,
      `Un cash call de ${dto.montantDemande} ${sinistre.affaire.currency} a été déclenché pour le sinistre ${sinistre.numero}.`,
      { sinistreId },
    );

    return cashCall;
  }

  async advanceStatut(
    sinistreId: string,
    cashCallId: string,
    newStatut: CashCallStatut,
    userId: string,
    note?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const cashCall = await tx.cashCall.findFirst({
        where: { id: cashCallId, sinistreId },
      });
      if (!cashCall) {
        throw new BadRequestException("Cash call introuvable pour ce sinistre");
      }

      // Payment receipt must go through recordPayment so its amount is captured atomically.
      const transitions: Record<CashCallStatut, CashCallStatut[]> = {
        DECLENCHE: [CashCallStatut.REASSUREUR_CONTACTE],
        REASSUREUR_CONTACTE: [CashCallStatut.EN_ATTENTE_PAIEMENT],
        EN_ATTENTE_PAIEMENT: [],
        PAIEMENT_RECU: [CashCallStatut.LETTRE],
        LETTRE: [],
      };

      if (!transitions[cashCall.statut].includes(newStatut)) {
        const hint =
          newStatut === CashCallStatut.PAIEMENT_RECU
            ? " Utilisez POST /sinistres/:sinistreId/cash-calls/:cashCallId/record-payment pour enregistrer un paiement avec son montant."
            : "";
        throw new BadRequestException(
          `Transition invalide: ${cashCall.statut} → ${newStatut}.${hint}`,
        );
      }

      const update = await tx.cashCall.updateMany({
        where: {
          id: cashCallId,
          sinistreId,
          statut: cashCall.statut,
        },
        data: { statut: newStatut },
      });
      if (update.count !== 1) {
        throw new ConflictException(
          "Cash Call status changed before the update; reload and retry.",
        );
      }

      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "SERVICE_IRDS",
          type: SinistreEventType.MISE_A_JOUR,
          action: `Cash call: ${newStatut}`,
          note,
        },
      });

      return tx.cashCall.findUniqueOrThrow({ where: { id: cashCallId } });
    });
  }

  /**
   * The only path to CashCallStatut.PAIEMENT_RECU — see advanceStatut()
   * above. Atomically records the amount received, flips the cash call
   * status, and creates the payment event.
   * Claim-level recovery status is reconciled separately.
   */
  async recordPayment(
    sinistreId: string,
    cashCallId: string,
    montantRecu: number,
    userId: string,
    encaissementId?: string,
  ) {
    if (!Number.isFinite(montantRecu) || montantRecu <= 0) {
      throw new BadRequestException(
        "Le montant reçu doit être supérieur à zéro.",
      );
    }
    if (!encaissementId?.trim()) {
      throw new BadRequestException(
        "Un encaissement est obligatoire pour enregistrer un CashCall payé.",
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const cashCall = await tx.cashCall.findFirst({
        where: { id: cashCallId, sinistreId },
      });
      if (!cashCall) {
        throw new BadRequestException("Cash call introuvable pour ce sinistre");
      }
      if (cashCall.statut !== CashCallStatut.EN_ATTENTE_PAIEMENT) {
        throw new BadRequestException(
          `Le cash call doit être EN_ATTENTE_PAIEMENT pour enregistrer un paiement (statut actuel: ${cashCall.statut})`,
        );
      }

      const sinistre = await tx.sinistre.findUnique({
        where: { id: sinistreId },
        include: { affaire: true },
      });
      if (!sinistre) {
        throw new BadRequestException("Sinistre introuvable");
      }
      if (encaissementId) {
        const receipt = await tx.encaissement.findUnique({
          where: { id: encaissementId },
        });
        if (
          !receipt ||
          receipt.sinistreId !== sinistreId ||
          receipt.affaireId !== sinistre.affaireId ||
          receipt.partyType !== "REASSUREUR" ||
          receipt.currency !== sinistre.affaire.currency ||
          Number(receipt.montant) < montantRecu
        ) {
          throw new BadRequestException(
            "L’encaissement ne correspond pas au sinistre, à l’affaire et à la devise",
          );
        }
      }

      const existingRecovery = encaissementId
        ? await tx.sinistreRecovery.findUnique({
            where: { cashCallId },
          })
        : null;
      if (encaissementId && existingRecovery) {
        if (existingRecovery.sinistreId !== sinistreId) {
          throw new BadRequestException(
            "La récupération liée au CashCall appartient à un autre sinistre.",
          );
        }
        const receipt = await tx.encaissement.findUnique({
          where: { id: encaissementId },
        });
        if (!receipt) {
          throw new BadRequestException(
            "L’encaissement du CashCall est introuvable.",
          );
        }
        const claimIsLayered =
          (await tx.sinistreParticipation.count({
            where: { sinistreId, layerId: { not: null } },
          })) > 0;
        if (claimIsLayered && !existingRecovery.layerId) {
          throw new BadRequestException(
            "Une récupération CashCall XOL historique doit identifier une couche.",
          );
        }
        if (
          existingRecovery.layerId &&
          !(await tx.sinistreParticipation.findFirst({
            where: {
              sinistreId,
              reassureurId: receipt.reassureurId!,
              layerId: existingRecovery.layerId,
            },
            select: { id: true },
          }))
        ) {
          throw new BadRequestException(
            "La récupération CashCall ne correspond pas à une participation de couche valide.",
          );
        }
        if (
          Number(existingRecovery.montant) !== Number(montantRecu) ||
          existingRecovery.reassureurId !== receipt.reassureurId ||
          existingRecovery.currency !== receipt.currency
        ) {
          throw new BadRequestException(
            "Le montant, le réassureur ou la devise du CashCall ne correspond pas à la récupération existante.",
          );
        }
      }

      const update = await tx.cashCall.updateMany({
        where: {
          id: cashCallId,
          sinistreId,
          statut: CashCallStatut.EN_ATTENTE_PAIEMENT,
        },
        data: {
          montantRecu,
          statut: CashCallStatut.PAIEMENT_RECU,
          datePaiement: new Date(),
          ...(encaissementId ? { encaissementId } : {}),
        },
      });
      if (update.count !== 1) {
        throw new ConflictException(
          "Cash Call already changed or is no longer awaiting payment.",
        );
      }

      if (encaissementId) {
        const receipt = await tx.encaissement.findUnique({
          where: { id: encaissementId },
        });
        if (!receipt?.reassureurId) {
          throw new BadRequestException(
            "L’encaissement du CashCall doit identifier un réassureur.",
          );
        }
        const existingRecovery = await tx.sinistreRecovery.findUnique({
          where: { cashCallId },
        });
        if (existingRecovery) {
          await tx.sinistreRecovery.update({
            where: { id: existingRecovery.id },
            data: {
              encaissementId,
              statut: "RECU",
              dateRecovery: new Date(),
            },
          });
        } else {
          const claimLayerParticipations =
            await tx.sinistreParticipation.findMany({
              where: {
                sinistreId,
                layerId: { not: null },
              },
              select: { layerId: true, reassureurId: true },
              distinct: ["layerId", "reassureurId"],
            });
          const reinsurerLayers = await tx.sinistreParticipation.findMany({
            where: {
              sinistreId,
              reassureurId: receipt.reassureurId,
              layerId: { not: null },
            },
            select: { layerId: true },
            distinct: ["layerId"],
          });
          const distinctLayerIds = [
            ...new Set(
              reinsurerLayers
                .map((participation) => participation.layerId)
                .filter((value): value is string => Boolean(value)),
            ),
          ];
          if (
            claimLayerParticipations.length > 0 &&
            distinctLayerIds.length !== 1
          ) {
            throw new BadRequestException(
              "Une récupération CashCall XOL exige exactement une couche identifiable.",
            );
          }
          await tx.sinistreRecovery.create({
            data: {
              sinistreId,
              reassureurId: receipt.reassureurId,
              layerId: distinctLayerIds[0] ?? null,
              methode: "ENCAISSEMENT_DIRECT",
              statut: "RECU",
              montant: montantRecu,
              currency: receipt.currency,
              dateRecovery: new Date(),
              cashCallId,
              encaissementId,
            },
          });
        }
      }

      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "SERVICE_IRDS",
          type: SinistreEventType.RECUPERATION_ENCAISSEE,
          action: `Paiement cash call reçu: ${montantRecu} ${sinistre.affaire.currency}`,
        },
      });
      return tx.cashCall.findUniqueOrThrow({ where: { id: cashCallId } });
    });
  }
}
