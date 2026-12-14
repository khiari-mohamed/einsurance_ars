import {
  Injectable,
  BadRequestException,
  ConflictException,
} from "@nestjs/common";
import { SinistreEventType, SinistreStatut } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationService } from "../../shared/services/notification.service";

@Injectable()
export class SinistreValidationService {
  constructor(
    private prisma: PrismaService,
    private notification: NotificationService,
  ) {}

  /** Records the cédante settlement checkpoint before director validation. */
  async verifyCedanteSettlement(
    sinistreId: string,
    userId: string,
    note?: string,
  ): Promise<void> {
    const sinistre = await this.prisma.sinistre.findUniqueOrThrow({
      where: { id: sinistreId },
    });
    if (sinistre.statut !== SinistreStatut.DECLARE) {
      throw new BadRequestException(
        `Sinistre doit être en statut DECLARE pour vérifier le règlement cédante (actuel: ${sinistre.statut})`,
      );
    }

    const verifiedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.sinistre.updateMany({
        where: { id: sinistreId, statut: SinistreStatut.DECLARE },
        data: {
          statut: SinistreStatut.REGLEMENT_VERIFIE,
          reglementCedanteVerifieAt: verifiedAt,
          reglementCedanteVerifieParId: userId,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          "Sinistre state changed before cédante settlement verification; reload and retry.",
        );
      }

      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "Direction Réassurance",
          type: SinistreEventType.REGLEMENT_CEDANTE_VERIFIE,
          action: "Règlement de la cédante vérifié",
          note,
        },
      });
      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "CEDANTE_SETTLEMENT_VERIFIED",
          before: { statut: SinistreStatut.DECLARE },
          after: {
            statut: SinistreStatut.REGLEMENT_VERIFIE,
            reglementCedanteVerifieAt: verifiedAt.toISOString(),
            reglementCedanteVerifieParId: userId,
          },
          userId,
        },
      });
      await tx.workflowTask.updateMany({
        where: {
          type: "VERIFIER_REGLEMENT_CEDANTE",
          sinistreId,
          statut: "EN_ATTENTE",
        },
        data: { statut: "COMPLETE", completedAt: verifiedAt },
      });
    });
  }

  /** Direction Réassurance submits sinistre for director validation */
  async submitForValidation(
    sinistreId: string,
    userId: string,
    note?: string,
  ): Promise<void> {
    const sinistre = await this.prisma.sinistre.findUniqueOrThrow({
      where: { id: sinistreId },
    });

    if (sinistre.statut !== SinistreStatut.REGLEMENT_VERIFIE) {
      throw new BadRequestException(
        `Sinistre doit être en statut REGLEMENT_VERIFIE pour soumission (actuel: ${sinistre.statut})`,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.sinistre.updateMany({
        where: { id: sinistreId, statut: SinistreStatut.REGLEMENT_VERIFIE },
        data: { statut: SinistreStatut.EN_COURS_VALIDATION },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          "Sinistre state changed before submission; reload and retry.",
        );
      }

      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "Direction Réassurance",
          type: SinistreEventType.VALIDATION_DEMANDEE,
          action: "Soumis pour validation Direction Générale",
          note,
        },
      });

      await tx.workflowTask.create({
        data: {
          type: "VALIDATION_SINISTRE",
          statut: "EN_ATTENTE",
          affaireId: sinistre.affaireId,
          sinistreId,
          description: `Validation requise pour sinistre ${sinistre.numero}`,
          createdById: userId,
        },
      });
    });

    this.notification.notifyRole(
      "DIRECTION_GENERALE",
      "VALIDATION_SINISTRE",
      `Sinistre à valider: ${sinistre.numero}`,
      `Le sinistre ${sinistre.numero} requiert votre validation.`,
      { sinistreId },
    );
  }

  /** Direction Générale approves the sinistre */
  async approve(
    sinistreId: string,
    userId: string,
    note?: string,
  ): Promise<void> {
    const sinistre = await this.prisma.sinistre.findUniqueOrThrow({
      where: { id: sinistreId },
      include: {
        affaire: {
          include: { reassureurs: { include: { reassureur: true } } },
        },
      },
    });

    if (sinistre.statut !== SinistreStatut.EN_COURS_VALIDATION) {
      throw new BadRequestException(
        "Sinistre doit être EN_COURS_VALIDATION pour approbation",
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const approvedAt = new Date();
      const changed = await tx.sinistre.updateMany({
        where: {
          id: sinistreId,
          statut: SinistreStatut.EN_COURS_VALIDATION,
        },
        data: {
          statut: SinistreStatut.VALIDE,
          validatedAt: approvedAt,
          validatedByUserId: userId,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          "Sinistre state changed before approval; reload and retry.",
        );
      }

      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "Direction Générale",
          type: SinistreEventType.VALIDE,
          action: "Validé par la Direction Générale",
          note,
        },
      });
      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "APPROVED",
          before: { statut: SinistreStatut.EN_COURS_VALIDATION },
          after: {
            statut: SinistreStatut.VALIDE,
            validatedAt: approvedAt.toISOString(),
            validatedByUserId: userId,
          },
          userId,
        },
      });
      await tx.workflowTask.updateMany({
        where: {
          type: "VALIDATION_SINISTRE",
          sinistreId,
          statut: "EN_ATTENTE",
        },
        data: { statut: "COMPLETE", completedAt: approvedAt },
      });
    });

    this.notification.notifyRole(
      "DIRECTION_REASSURANCE",
      "SINISTRE_VALIDE",
      `Sinistre validé: ${sinistre.numero}`,
      `Le sinistre ${sinistre.numero} a été validé. Vous pouvez procéder à la déclaration aux réassureurs.`,
      { sinistreId },
    );
  }

  /** Direction Générale rejects the sinistre */
  async reject(
    sinistreId: string,
    userId: string,
    motif: string,
  ): Promise<void> {
    const rejectionReason = motif?.trim();
    if (!rejectionReason) {
      throw new BadRequestException("Le motif de rejet est obligatoire.");
    }

    const sinistre = await this.prisma.sinistre.findUniqueOrThrow({
      where: { id: sinistreId },
    });

    if (sinistre.statut !== SinistreStatut.EN_COURS_VALIDATION) {
      throw new BadRequestException(
        "Sinistre doit être EN_COURS_VALIDATION pour rejet",
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.sinistre.updateMany({
        where: {
          id: sinistreId,
          statut: SinistreStatut.EN_COURS_VALIDATION,
        },
        data: {
          statut: SinistreStatut.REJETE,
          rejectionReason,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          "Sinistre state changed before rejection; reload and retry.",
        );
      }

      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "Direction Générale",
          type: SinistreEventType.REJETE,
          action: `Rejeté: ${rejectionReason}`,
          note: rejectionReason,
        },
      });
      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "REJECTED",
          before: { statut: SinistreStatut.EN_COURS_VALIDATION },
          after: {
            statut: SinistreStatut.REJETE,
            rejectionReason,
          },
          userId,
        },
      });
      await tx.workflowTask.updateMany({
        where: {
          type: "VALIDATION_SINISTRE",
          sinistreId,
          statut: "EN_ATTENTE",
        },
        data: { statut: "COMPLETE", completedAt: new Date() },
      });
    });

    this.notification.notifyRole(
      "DIRECTION_REASSURANCE",
      "SINISTRE_REJETE",
      `Sinistre rejeté: ${sinistre.numero}`,
      `Le sinistre ${sinistre.numero} a été rejeté. Motif: ${rejectionReason}`,
      { sinistreId },
    );
  }
}
