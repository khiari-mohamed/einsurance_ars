import { Injectable, BadRequestException, ConflictException, NotFoundException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AffaireStatut, AffaireType, Prisma, ReassuranceType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationService } from '../../shared/services/notification.service';
import { lockAffaireForMutation } from './affaire-mutation-lock';
import { getChecklistCompletionPct } from '../ged/document-checklist.utils';

const TRANSITIONS: Record<AffaireStatut, AffaireStatut[]> = {
  EN_COTATION: [AffaireStatut.PREVISION],
  PREVISION: [AffaireStatut.PLACEMENT_REALISE, AffaireStatut.EN_COTATION],
  PLACEMENT_REALISE: [], // terminal state
};

@Injectable()
export class AffaireWorkflowService {
  private readonly logger = new Logger(AffaireWorkflowService.name);

  constructor(
    private prisma: PrismaService,
    private notification: NotificationService,
    private config: ConfigService,
  ) {}

  async transition(affaireId: string, targetStatus: AffaireStatut, userId: string): Promise<void> {
    const affaire = await this.prisma.$transaction(async (tx) => {
      await lockAffaireForMutation(tx, affaireId);
      const currentAffaire = await tx.affaire.findUniqueOrThrow({
        where: { id: affaireId },
        include: {
          reassureurs: { include: { reassureur: { select: { isActive: true } } } },
          facultativeData: {
            include: {
              nonProportionalLines: {
                include: {
                  placements: {
                    include: {
                      reassureur: { select: { isActive: true } },
                      installments: { select: { id: true } },
                    },
                  },
                },
              },
            },
          },
          traiteData: {
            include: {
              sections: {
                include: { placements: { include: { reassureur: { select: { isActive: true } } } } },
              },
              nonProportionalLines: {
                include: {
                  placements: {
                    include: {
                      reassureur: { select: { isActive: true } },
                      installments: { select: { id: true } },
                    },
                  },
                },
              },
            },
          },
          cedante: true,
        },
      });

      if (!currentAffaire.isActive) throw new NotFoundException('Affaire introuvable');
      const allowed = TRANSITIONS[currentAffaire.statut];
      if (!allowed.includes(targetStatus)) {
        throw new BadRequestException(
          `Transition impossible: ${currentAffaire.statut} → ${targetStatus}. Transitions autorisées: ${allowed.join(', ') || 'aucune'}`,
        );
      }

      if (targetStatus === AffaireStatut.PREVISION) this.validateForPrevision(currentAffaire);
      if (targetStatus === AffaireStatut.PLACEMENT_REALISE) {
        await this.validateForPlacement(currentAffaire, tx);
      }

      const updated = await tx.affaire.updateMany({
        where: { id: affaireId, statut: currentAffaire.statut, isActive: true },
        data: { statut: targetStatus },
      });
      if (updated.count !== 1) {
        throw new ConflictException('Le statut de cette affaire a changé. Rechargez-la puis réessayez.');
      }

      await tx.auditLog.create({
        data: {
          userId,
          action: `STATUT_CHANGED: ${currentAffaire.statut} → ${targetStatus}`,
          entityType: 'Affaire',
          entityId: affaireId,
          before: { statut: currentAffaire.statut },
          after: { statut: targetStatus },
        },
      });

      const checklist = await tx.documentChecklist.findUnique({
        where: { affaireId },
        include: { items: true },
      });
      if (checklist) {
        await tx.documentChecklist.update({
          where: { id: checklist.id },
          data: {
            completionPct: getChecklistCompletionPct(checklist.items, targetStatus),
          },
        });
      }

      return currentAffaire;
    });

    if (targetStatus === AffaireStatut.PLACEMENT_REALISE) {
      this.notification.notifyRole(
        'DIRECTION_REASSURANCE',
        'PLACEMENT_REALISE',
        `Affaire placée: ${affaire.numero}`,
        `L'affaire ${affaire.numero} (${affaire.cedante.raisonSociale}) est maintenant placée.`,
        { affaireId, numero: affaire.numero },
      );
    }
  }

  /**
   * PREVISION: placement may still be partial (shares capped at tauxCession).
   * PLACEMENT_REALISE (requireComplete): shares must equal tauxCession exactly.
   */
  private validateForPrevision(affaire: any, requireComplete = false): void {
    if (affaire.type === AffaireType.FACULTATIVE) {
      if (!affaire.facultativeData) {
        throw new BadRequestException('Données facultatives manquantes');
      }
      if (affaire.facultativeData.reassuranceType === ReassuranceType.PROPORTIONNEL) {
        this.validateActiveHeaderReinsurers(affaire);
        const totalParts = affaire.reassureurs.reduce(
          (sum: number, reinsurer: any) => sum + Number(reinsurer.partPct),
          0,
        );
        const expectedTotal = Number(affaire.facultativeData.tauxCession);
        if (totalParts > expectedTotal + 0.001) {
          throw new BadRequestException(
            `Total des participations ne peut pas dépasser ${expectedTotal.toFixed(4)}% (actuel: ${totalParts.toFixed(4)}%)`,
          );
        }
        if (requireComplete && Math.abs(totalParts - expectedTotal) > 0.001) {
          throw new BadRequestException(
            `Total des participations doit être ${expectedTotal.toFixed(4)}% (actuel: ${totalParts.toFixed(4)}%)`,
          );
        }
        return;
      }
      if (affaire.reassureurs.length > 0) {
        throw new BadRequestException('Les réassureurs non proportionnels doivent être définis par couche');
      }
      this.validateXolLayers(affaire.facultativeData.nonProportionalLines);
      return;
    }

    if (affaire.type === AffaireType.TRAITE || affaire.type === AffaireType.FAC_OB) {
      if (!affaire.traiteData) {
        throw new BadRequestException('Données du traité manquantes');
      }
      if (affaire.traiteData.reassuranceType === ReassuranceType.PROPORTIONNEL) {
        const sectionPlacements = affaire.traiteData.sections.flatMap(
          (section: any) => section.placements,
        );
        if (affaire.reassureurs.length > 0 && sectionPlacements.length > 0) {
          throw new BadRequestException(
            'Un traité proportionnel ne peut pas mélanger les placements en en-tête et les placements par section',
          );
        }
        const placements = sectionPlacements.length > 0 ? sectionPlacements : affaire.reassureurs;
        if (!placements.length) {
          throw new BadRequestException('Au moins un réassureur doit être renseigné dans le traité ou ses sections');
        }
        if (placements.some((placement: any) => !placement.reassureur?.isActive)) {
          throw new BadRequestException('Un réassureur du traité ou de ses sections est inactif');
        }
        return;
      }
      if (affaire.reassureurs.length > 0) {
        throw new BadRequestException('Les réassureurs non proportionnels doivent être définis par couche');
      }
      if (affaire.traiteData.sections.some((section: any) => section.placements.length > 0)) {
        throw new BadRequestException('Les placements XOL ne peuvent pas être définis dans les sections proportionnelles');
      }
      this.validateXolLayers(affaire.traiteData.nonProportionalLines);
    }
  }

  private validateActiveHeaderReinsurers(affaire: any): void {
    if (!affaire.reassureurs.length) {
      throw new BadRequestException('Au moins un réassureur doit être renseigné avant passage en prévision');
    }
    if (affaire.reassureurs.some((reinsurer: any) => !reinsurer.reassureur?.isActive)) {
      throw new BadRequestException('Un réassureur est inactif');
    }
  }

  private validateXolLayers(layers: any[]): void {
    if (!layers.length) {
      throw new BadRequestException('Au moins une couche XOL doit être définie');
    }
    layers.forEach((layer, index) => {
      if (!layer.placements.length) {
        throw new BadRequestException(`La couche XOL ${index + 1} doit avoir au moins un réassureur affecté`);
      }
      if (layer.placements.some((placement: any) => !placement.reassureur?.isActive)) {
        throw new BadRequestException(`Un réassureur de la couche XOL ${index + 1} est inactif`);
      }
      const totalParts = layer.placements.reduce(
        (sum: number, placement: any) => sum + Number(placement.partPct),
        0,
      );
      if (totalParts > 100.001) {
        throw new BadRequestException(`La somme des participations de la couche XOL ${index + 1} dépasse 100%`);
      }
    });
  }

  private async validateForPlacement(
    affaire: any,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    this.validateForPrevision(affaire, true);

    if (affaire.type === AffaireType.FACULTATIVE) {
      if (!affaire.facultativeData) throw new BadRequestException('Données facultatives manquantes');
      if (!affaire.facultativeData.dateEffet || !affaire.facultativeData.dateEcheance) {
        throw new BadRequestException('Dates d\'effet et d\'échéance obligatoires pour le placement');
      }
      if (affaire.facultativeData.reassuranceType === ReassuranceType.NON_PROPORTIONNEL) {
        this.validateXolInstallments(affaire.facultativeData.nonProportionalLines);
      }
    } else {
      if (!affaire.traiteData) throw new BadRequestException('Données du traité manquantes');
      if (affaire.traiteData.reassuranceType === ReassuranceType.NON_PROPORTIONNEL) {
        this.validateXolInstallments(affaire.traiteData.nonProportionalLines);
      } else if (affaire.traiteData.sections.some(
        (section: any) => section.placements.length > 0 && section.primePrevisionnelle == null,
      )) {
        throw new BadRequestException('La prime prévisionnelle à 100% doit être renseignée pour chaque section placée');
      }
    }
    const checklist = await tx.documentChecklist.findUnique({
      where: { affaireId: affaire.id },
      include: { items: true },
    });
    const completionPct = checklist
      ? getChecklistCompletionPct(checklist.items, affaire.statut)
      : 100;
    if (checklist && completionPct < 100) {
      const enforceChecklist = this.config.get<boolean>('app.enforceChecklistBeforePlacement', true);
      const incompletePct = 100 - completionPct;

      if (enforceChecklist) {
        throw new BadRequestException(
          `Dossier physique incomplet (${incompletePct.toFixed(0)}% manquant). Le placement nécessite un dossier complet selon PR_24.`,
        );
      } else {
        this.logger.warn(
          `Affaire ${affaire.numero} placée avec dossier incomplet (${incompletePct.toFixed(0)}% manquant) — ` +
          `enforcement explicitement désactivé via ENFORCE_CHECKLIST_BEFORE_PLACEMENT=false.`,
        );
      }
    }
  }

  private validateXolInstallments(layers: any[]): void {
    layers.forEach((layer, layerIndex) => {
      layer.placements.forEach((placement: any) => {
        if (!placement.installments?.length) {
          throw new BadRequestException(
            `La couche XOL ${layerIndex + 1} doit avoir un calendrier de tranches pour chaque réassureur avant placement`,
          );
        }
      });
    });
  }
}