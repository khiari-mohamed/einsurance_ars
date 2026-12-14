import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PrismaService } from "../../prisma/prisma.service";
import { NotificationService } from "../../shared/services/notification.service";
import { randomUUID } from "node:crypto";

@Injectable()
export class SinistreCronService {
  private readonly logger = new Logger(SinistreCronService.name);

  constructor(
    private prisma: PrismaService,
    private notification: NotificationService,
  ) {}

  private async ensureSapTaskNotification(
    exercice: number,
    affaireId: string,
    affaireNumero: string,
  ): Promise<void> {
    const existing = await this.prisma.sapTaskNotification.findUnique({
      where: {
        exercice_affaireId: { exercice, affaireId },
      },
    });
    if (existing?.statut === "SENT") return;

    await this.prisma.sapTaskNotification.upsert({
      where: {
        exercice_affaireId: { exercice, affaireId },
      },
      update: { statut: "PENDING", lastError: null },
      create: { exercice, affaireId, statut: "PENDING" },
    });
    try {
      await this.notification.notifyRole(
        "SERVICE_IRDS",
        "SAP_ANNUEL",
        `SAP annuel requis: ${affaireNumero}`,
        `Le SAP annuel au 31/12 doit être établi pour le dossier ${affaireNumero}.`,
        { affaireId, exercice },
      );
      await this.prisma.sapTaskNotification.update({
        where: {
          exercice_affaireId: { exercice, affaireId },
        },
        data: {
          statut: "SENT",
          notifiedAt: new Date(),
          lastError: null,
        },
      });
    } catch (error) {
      await this.prisma.sapTaskNotification.update({
        where: {
          exercice_affaireId: { exercice, affaireId },
        },
        data: {
          statut: "FAILED",
          lastError:
            error instanceof Error ? error.message : "SAP notification failed",
        },
      });
      throw error;
    }
  }

  private async generateSapTasks(
    currentYear: number,
    yearStart: Date,
    yearEnd: Date,
    snapshotBatch: {
      id: string;
      taskStatus: string;
      taskOwnerToken?: string | null;
      taskLeaseUntil?: Date | null;
    },
  ): Promise<void> {
    if (snapshotBatch.taskStatus === "COMPLETED") return;
    const ownerToken = randomUUID();
    const now = new Date();
    if (
      snapshotBatch.taskStatus === "RUNNING" &&
      snapshotBatch.taskLeaseUntil &&
      snapshotBatch.taskLeaseUntil > now
    ) {
      return;
    }

    const claimed = await this.prisma.sinistreReserveSnapshotBatch.updateMany({
      where: {
        id: snapshotBatch.id,
        OR: [
          { taskStatus: "PENDING" },
          { taskStatus: "FAILED" },
          {
            taskStatus: "RUNNING",
            taskLeaseUntil: { lte: now },
          },
        ],
      },
      data: {
        taskStatus: "RUNNING",
        taskOwnerToken: ownerToken,
        taskLeaseUntil: new Date(Date.now() + 30 * 60 * 1000),
        taskClaimCount: { increment: 1 },
        taskFailureCount: 0,
        taskFailureDetails: null,
      },
    });
    if (claimed.count !== 1) return;

    let success = 0;
    let failure = 0;
    const failureDetails: Array<{
      affaireId: string;
      error: string;
    }> = [];
    try {
      const nonPropTraites = await this.prisma.traiteAffaire.findMany({
        where: {
          reassuranceType: "NON_PROPORTIONNEL",
          dateEffet: { lte: yearEnd },
          dateEcheance: { gte: yearStart },
          affaire: { isActive: true },
        },
        include: { affaire: { include: { cedante: true } } },
      });
      for (const traite of nonPropTraites) {
        if (traite.affaire.statut !== "PLACEMENT_REALISE") continue;
        try {
          const existing = await this.prisma.workflowTask.findFirst({
            where: {
              type: "SAP_ANNUEL_31_DEC",
              affaireId: traite.affaireId,
              exercice: currentYear,
              statut: { in: ["EN_ATTENTE", "EN_COURS", "COMPLETE"] },
            },
            select: { id: true },
          });
          if (!existing) {
            await this.prisma.workflowTask.create({
              data: {
                type: "SAP_ANNUEL_31_DEC",
                statut: "EN_ATTENTE",
                affaireId: traite.affaireId,
                traiteId: traite.id,
                exercice: currentYear,
                description: `SAP annuel 31/12 — ${traite.affaire.numero} (${traite.affaire.cedante.raisonSociale})`,
                dueDate: yearEnd,
              },
            });
          }
          await this.ensureSapTaskNotification(
            currentYear,
            traite.affaireId,
            traite.affaire.numero,
          );
          success++;
        } catch (error: any) {
          failure++;
          failureDetails.push({
            affaireId: traite.affaireId,
            error:
              error instanceof Error
                ? error.message
                : "SAP task generation failed",
          });
        }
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
        try {
          const existing = await this.prisma.workflowTask.findFirst({
            where: {
              type: "SAP_ANNUEL_31_DEC",
              affaireId: facultative.affaireId,
              exercice: currentYear,
              statut: { in: ["EN_ATTENTE", "EN_COURS", "COMPLETE"] },
            },
            select: { id: true },
          });
          if (!existing) {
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
          }
          await this.ensureSapTaskNotification(
            currentYear,
            facultative.affaireId,
            facultative.affaire.numero,
          );
          success++;
        } catch (error: any) {
          failure++;
          failureDetails.push({
            affaireId: facultative.affaireId,
            error:
              error instanceof Error
                ? error.message
                : "SAP task generation failed",
          });
        }
      }

      await this.prisma.sinistreReserveSnapshotBatch.updateMany({
        where: { id: snapshotBatch.id, taskOwnerToken: ownerToken },
        data: {
          taskStatus: failure === 0 ? "COMPLETED" : "FAILED",
          taskSuccessCount: success,
          taskFailureCount: failure,
          taskOwnerToken: null,
          taskLeaseUntil: null,
          taskFailureDetails:
            failure === 0 ? null : { failures: failureDetails },
        },
      });
    } catch (error) {
      failure++;
      await this.prisma.sinistreReserveSnapshotBatch.updateMany({
        where: { id: snapshotBatch.id, taskOwnerToken: ownerToken },
        data: {
          taskStatus: "FAILED",
          taskSuccessCount: success,
          taskFailureCount: failure,
          taskOwnerToken: null,
          taskLeaseUntil: null,
          taskFailureDetails: {
            message:
              error instanceof Error ? error.message : "Task generation failed",
          },
        },
      });
    }
  }

  /** 31 December: create SAP reconstitution task for all non-prop treaties */
  @Cron("0 8 31 12 *", { timeZone: "Africa/Tunis" })
  async triggerSapYearEnd() {
    this.logger.log("SAP year-end task creation triggered (31 December)");

    const currentYear = new Date().getUTCFullYear();
    const yearStart = new Date(Date.UTC(currentYear, 0, 1));
    const yearEnd = new Date(Date.UTC(currentYear, 11, 31, 23, 59, 59, 999));
    // 08:00 Africa/Tunis = 07:00 UTC.
    const captureCutoff = new Date(Date.UTC(currentYear, 11, 31, 7, 0, 0, 0));
    const ownerToken = randomUUID();

    let batchClaimed = false;
    let lockAcquired = false;
    try {
      batchClaimed = await this.prisma.$transaction(
        async (tx) => {
          const lockRows = await tx.$queryRaw<Array<{ locked: boolean }>>`
          SELECT pg_try_advisory_xact_lock(
            hashtext(${`sinistre-reserve-snapshot-${currentYear}`})
          ) AS "locked"
        `;
          if (!lockRows[0]?.locked) {
            return false;
          }
          lockAcquired = true;

          const existingBatch =
            await tx.sinistreReserveSnapshotBatch.findUnique({
              where: { exercice: currentYear },
            });
          if (
            existingBatch?.status === "COMPLETED" ||
            existingBatch?.status === "REQUIRES_RECONCILIATION" ||
            existingBatch?.status === "FAILED" ||
            existingBatch?.status === "COMPLETED_WITH_ERRORS"
          ) {
            return false;
          }
          if (existingBatch?.status === "RUNNING") {
            const leaseExpired =
              existingBatch.leaseUntil == null ||
              existingBatch.leaseUntil.getTime() <= Date.now();
            if (!leaseExpired) {
              return false;
            }

            const snapshotCount = await tx.sinistreReserveSnapshot.count({
              where: { exercice: currentYear },
            });
            if (snapshotCount > 0) {
              await tx.sinistreReserveSnapshotBatch.update({
                where: { id: existingBatch.id },
                data: {
                  status: "REQUIRES_RECONCILIATION",
                  ownerToken: null,
                  leaseUntil: null,
                  failureDetails: {
                    reason:
                      "Expired RUNNING batch already has reserve snapshots; automatic retry blocked.",
                    snapshotCount,
                  },
                },
              });
              return false;
            }
          }

          const batch = await tx.sinistreReserveSnapshotBatch.upsert({
            where: { exercice: currentYear },
            update: {
              cutoff: captureCutoff,
              startedAt: new Date(),
              completedAt: null,
              claimCount: 0,
              successCount: 0,
              failureCount: 0,
              status: "RUNNING",
              ownerToken,
              leaseUntil: new Date(Date.now() + 30 * 60 * 1000),
              failureDetails: null,
            },
            create: {
              exercice: currentYear,
              cutoff: captureCutoff,
              startedAt: new Date(),
              claimCount: 0,
              status: "RUNNING",
              ownerToken,
              leaseUntil: new Date(Date.now() + 30 * 60 * 1000),
            },
          });

          const claims = await tx.sinistre.findMany({
            where: { statut: { notIn: ["CLOS", "REJETE"] } },
            select: { id: true, reserves: true },
          });

          await tx.sinistreReserveSnapshotBatch.update({
            where: { id: batch.id },
            data: { claimCount: claims.length },
          });

          for (const claim of claims) {
            await tx.sinistreReserveSnapshot.upsert({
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

          await tx.sinistreReserveSnapshotBatch.update({
            where: { id: batch.id },
            data: {
              completedAt: new Date(),
              successCount: claims.length,
              failureCount: 0,
              status: "COMPLETED",
              ownerToken: null,
              leaseUntil: null,
              failureDetails: null,
              taskStatus: "PENDING",
            },
          });
          return true;
        },
        { isolationLevel: "RepeatableRead" },
      );
    } catch (error) {
      await this.prisma.sinistreReserveSnapshotBatch.upsert({
        where: { exercice: currentYear },
        update: {
          completedAt: new Date(),
          failureCount: 1,
          status: "REQUIRES_RECONCILIATION",
          ownerToken: null,
          leaseUntil: null,
          failureDetails: {
            message:
              error instanceof Error ? error.message : "Snapshot batch failed",
          },
        },
        create: {
          exercice: currentYear,
          cutoff: captureCutoff,
          startedAt: new Date(),
          completedAt: new Date(),
          failureCount: 1,
          status: "REQUIRES_RECONCILIATION",
          failureDetails: {
            message:
              error instanceof Error ? error.message : "Snapshot batch failed",
          },
        },
      });
      return;
    }
    if (!lockAcquired) {
      return;
    }
    if (!batchClaimed) {
      const existingCompleted =
        await this.prisma.sinistreReserveSnapshotBatch.findUnique({
          where: { exercice: currentYear },
        });
      if (
        existingCompleted?.status === "COMPLETED" &&
        existingCompleted.taskStatus !== "COMPLETED"
      ) {
        await this.generateSapTasks(
          currentYear,
          yearStart,
          yearEnd,
          existingCompleted,
        );
      }
      return;
    }
    const completedBatch =
      await this.prisma.sinistreReserveSnapshotBatch.findUnique({
        where: { exercice: currentYear },
      });
    if (completedBatch) {
      await this.generateSapTasks(
        currentYear,
        yearStart,
        yearEnd,
        completedBatch,
      );
    }
    return;
    const nonPropTraites = await this.prisma.traiteAffaire.findMany({
      where: {
        reassuranceType: "NON_PROPORTIONNEL",
        dateEffet: { lte: yearEnd },
        dateEcheance: { gte: yearStart },
        affaire: { isActive: true },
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
