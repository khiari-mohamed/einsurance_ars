import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationService } from "../../shared/services/notification.service";

@Injectable()
export class SinistreCronService {
  private readonly logger = new Logger(SinistreCronService.name);

  constructor(
    private prisma: PrismaService,
    private notification: NotificationService,
  ) {}

  /** 31 December: create SAP reconstitution task for all non-prop treaties */
  @Cron("0 8 31 12 *") // 08:00 on Dec 31
  async triggerSapYearEnd() {
    this.logger.log("SAP year-end task creation triggered (31 December)");

    const currentYear = new Date().getUTCFullYear();
    const yearStart = new Date(Date.UTC(currentYear, 0, 1));
    const yearEnd = new Date(Date.UTC(currentYear, 11, 31, 23, 59, 59, 999));
    const captureCutoff = new Date(Date.UTC(currentYear, 11, 31, 8, 0, 0, 0));
    const claims = await this.prisma.sinistre.findMany({
      where: {
        statut: { notIn: ["CLOS", "REJETE"] },
      },
      select: { id: true, reserves: true },
    });
    for (const claim of claims) {
      await this.prisma.sinistreReserveSnapshot.upsert({
        where: {
          sinistreId_exercice: {
            sinistreId: claim.id,
            exercice: currentYear,
          },
        },
        update: {},
        create: {
          sinistreId: claim.id,
          exercice: currentYear,
          dateArrete: captureCutoff,
          reserves: claim.reserves ?? 0,
        },
      });
    }
    const nonPropTraites = await this.prisma.traiteAffaire.findMany({
      where: {
        reassuranceType: "NON_PROPORTIONNEL",
        dateEffet: { lte: yearEnd },
        dateEcheance: { gte: yearStart },
      },
      include: { affaire: { include: { cedante: true } } },
    });

    let tasksCreated = 0;
    for (const traite of nonPropTraites) {
      if (traite.affaire.statut !== "PLACEMENT_REALISE") continue;

      const existing = await this.prisma.workflowTask.findFirst({
        where: {
          type: "SAP_ANNUEL_31_DEC",
          affaireId: traite.affaireId,
          exercice: currentYear,
        },
      });
      if (existing) continue;

      try {
        await this.prisma.workflowTask.create({
          data: {
            type: "SAP_ANNUEL_31_DEC",
            statut: "EN_ATTENTE",
            affaireId: traite.affaireId,
            traiteId: traite.id,
            exercice: currentYear,
            description: `SAP annuel 31/12 — ${traite.affaire.numero} (${traite.affaire.cedante.raisonSociale})`,
            dueDate: new Date(new Date().getFullYear(), 11, 31, 23, 59),
          },
        });
        tasksCreated++;
      } catch (error: any) {
        if (error?.code !== "P2002") throw error;
        continue;
      }

      this.notification.notifyRole(
        "SERVICE_IRDS",
        "SAP_ANNUEL",
        `SAP annuel requis: ${traite.affaire.numero}`,
        `Le SAP annuel au 31/12 doit être établi pour le traité ${traite.affaire.numero}.`,
        { affaireId: traite.affaireId },
      );
    }

    const facultatives = await this.prisma.facultativeAffaire.findMany({
      where: {
        reassuranceType: "NON_PROPORTIONNEL",
        dateEffet: { lte: yearEnd },
        dateEcheance: { gte: yearStart },
        affaire: { statut: "PLACEMENT_REALISE", isActive: true },
      },
      include: {
        affaire: { include: { cedante: true } },
        nonProportionalLines: true,
      },
    });
    for (const facultative of facultatives) {
      if (facultative.nonProportionalLines.length === 0) continue;
      const existing = await this.prisma.workflowTask.findFirst({
        where: {
          type: "SAP_ANNUEL_31_DEC",
          affaireId: facultative.affaireId,
          exercice: currentYear,
        },
      });
      if (existing) continue;
      try {
        await this.prisma.workflowTask.create({
          data: {
            type: "SAP_ANNUEL_31_DEC",
            statut: "EN_ATTENTE",
            affaireId: facultative.affaireId,
            exercice: currentYear,
            description: `SAP annuel 31/12 — ${facultative.affaire.numero} (${facultative.affaire.cedante.raisonSociale}) — facultative XOL`,
            dueDate: yearEnd,
          },
        });
        tasksCreated++;
      } catch (error: any) {
        if (error?.code !== "P2002") throw error;
        continue;
      }
      this.notification.notifyRole(
        "SERVICE_IRDS",
        "SAP_ANNUEL",
        `SAP annuel facultatif requis: ${facultative.affaire.numero}`,
        `Le SAP annuel au 31/12 doit être établi pour la facultative XOL ${facultative.affaire.numero}.`,
        { affaireId: facultative.affaireId, exercice: currentYear },
      );
    }

    this.logger.log(`SAP tasks created: ${tasksCreated}`);
  }

  /** January 1st: renewal reminders for treaties approaching expiry */
  @Cron("0 8 1 1 *") // 08:00 on Jan 1
  async triggerRenewalReminders() {
    this.logger.log("Treaty renewal reminder check (January 1st)");

    const now = new Date();
    const currentYear = now.getFullYear();
    const threeMonthsLater = new Date(
      now.getFullYear(),
      now.getMonth() + 3,
      now.getDate(),
    );

    const expiring = await this.prisma.traiteAffaire.findMany({
      where: {
        dateEcheance: { gte: now, lte: threeMonthsLater },
        OR: [
          { dernierRappelRenouvellementAnnee: null },
          { dernierRappelRenouvellementAnnee: { not: currentYear } },
        ],
        affaire: { statut: "PLACEMENT_REALISE", isActive: true },
      },
      include: { affaire: { include: { cedante: true } } },
    });

    for (const traite of expiring) {
      await this.prisma.$transaction([
        this.prisma.workflowTask.create({
          data: {
            type: "RENOUVELLEMENT_TRAITE",
            statut: "EN_ATTENTE",
            affaireId: traite.affaireId,
            description: `Renouvellement traité ${traite.affaire.numero} — échéance ${traite.dateEcheance.toLocaleDateString("fr-TN")}`,
            dueDate: traite.dateEcheance,
          },
        }),
        this.prisma.traiteAffaire.update({
          where: { id: traite.id },
          data: { dernierRappelRenouvellementAnnee: currentYear },
        }),
      ]);

      this.notification.notifyRole(
        "DIRECTION_REASSURANCE",
        "RENOUVELLEMENT_TRAITE",
        `Renouvellement: ${traite.affaire.numero}`,
        `Le traité ${traite.affaire.numero} (${traite.affaire.cedante.raisonSociale}) arrive à échéance le ${traite.dateEcheance.toLocaleDateString("fr-TN")}.`,
        { affaireId: traite.affaireId },
      );
    }

    this.logger.log(`Renewal reminders sent for ${expiring.length} treaties`);
  }

  /** Daily: check open cash calls with no movement in 3+ days */
  @Cron(CronExpression.EVERY_DAY_AT_9AM)
  async checkStaleCashCalls() {
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);

    const stale = await this.prisma.cashCall.findMany({
      where: {
        statut: { in: ["REASSUREUR_CONTACTE", "EN_ATTENTE_PAIEMENT"] },
        updatedAt: { lt: threeDaysAgo },
      },
      include: { sinistre: { select: { numero: true, affaireId: true } } },
    });

    for (const cc of stale) {
      this.notification.notifyRole(
        "SERVICE_IRDS",
        "CASH_CALL_STALE",
        `Cash call sans réponse: sinistre ${cc.sinistre.numero}`,
        `Aucune mise à jour depuis 3 jours sur le cash call (statut: ${cc.statut}).`,
        { sinistreId: cc.sinistreId },
      );
    }
  }
}
