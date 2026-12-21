import {
  Injectable,
  BadRequestException,
  ConflictException,
} from "@nestjs/common";
import { SinistreEventType, SinistreStatut } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { EmailService } from "../../shared/services/email.service";
import { NotificationService } from "../../shared/services/notification.service";
import { Cron, CronExpression } from "@nestjs/schedule";
import { randomUUID } from "node:crypto";
import {
  millimesToString,
  toMillimes,
  toScaled,
  type MoneyInput,
} from "../../utils/money.util";
import { resolveEffectiveTreatyPlacements } from "./effective-treaty-placements";

function divideHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new Error("Percentage denominator must be positive");
  }

  const sign = numerator < 0n ? -1n : 1n;
  const absolute = numerator < 0n ? -numerator : numerator;

  return sign * ((absolute + denominator / 2n) / denominator);
}

function notificationTargetsFromParticipations(
  participations: Array<{ reassureurId: string }>,
): Array<{ reassureurId: string }> {
  return [
    ...new Map(participations.map((p) => [p.reassureurId, p])).values(),
  ].map(({ reassureurId }) => ({ reassureurId }));
}

@Injectable()
export class SinistreNotificationService {
  constructor(
    private prisma: PrismaService,
    private email: EmailService,
    private notification: NotificationService,
  ) {}

  /** 3-party notification chain: Cedante → ARS → Reassureurs */
  async declareToReassureurs(
    sinistreId: string,
    userId: string,
    note?: string,
  ): Promise<void> {
    const sinistre = await this.prisma.sinistre.findUniqueOrThrow({
      where: { id: sinistreId },
      include: {
        affaire: {
          include: {
            cedante: true,
            reassureurs: {
              include: { reassureur: { include: { contacts: true } } },
            },
            facultativeData: {
              include: {
                nonProportionalLines: {
                  include: {
                    placements: {
                      include: { reassureur: { include: { contacts: true } } },
                    },
                  },
                },
              },
            },
            traiteData: {
              include: {
                nonProportionalLines: {
                  include: {
                    placements: {
                      include: { reassureur: { include: { contacts: true } } },
                    },
                  },
                },
              },
            },
          },
        },
        section: {
          include: {
            placements: {
              include: { reassureur: { include: { contacts: true } } },
            },
          },
        },
      },
    });

    if (sinistre.statut !== SinistreStatut.VALIDE) {
      throw new BadRequestException(
        "Sinistre doit être VALIDE avant déclaration aux réassureurs",
      );
    }

    const nonProportionalLines =
      sinistre.affaire.facultativeData?.nonProportionalLines ??
      sinistre.affaire.traiteData?.nonProportionalLines ??
      [];
    const hasXolPlacements = nonProportionalLines.some(
      (line) => line.placements.length > 0,
    );
    const isTreatyProportional =
      sinistre.affaire.type !== "FACULTATIVE" &&
      sinistre.affaire.traiteData?.reassuranceType === "PROPORTIONNEL";
    const proportionalPlacements = isTreatyProportional
      ? resolveEffectiveTreatyPlacements(
          sinistre.section?.placements,
          sinistre.affaire.reassureurs,
        )
      : sinistre.affaire.reassureurs;
    if (
      isTreatyProportional &&
      !hasXolPlacements &&
      proportionalPlacements.length === 0
    ) {
      throw new BadRequestException(
        "Aucun placement proportionnel effectif n’est défini pour cette section ou cette affaire",
      );
    }

    // Proportional branch: exact integer millimes allocation (no float math).
    // XOL branch: kept per-layer (do NOT collapse layer shares here).
    const participations = hasXolPlacements
      ? nonProportionalLines.flatMap((line) =>
          line.placements.map((placement) => ({
            sinistreId,
            reassureurId: placement.reassureurId,
            layerId: line.id,
            partPct: placement.partPct,
            montantPart: null,
            isNotified: false,
          })),
        )
      : (() => {
          const totalSharePct = proportionalPlacements.reduce(
            (sum, row) => sum + toScaled(row.partPct, 4),
            0n,
          );
          const totalRecoverable: bigint | null =
            sinistre.partReassureurs == null
              ? null
              : toMillimes(sinistre.partReassureurs as MoneyInput);

          return proportionalPlacements.map((reassureur) => {
            const sharePct = toScaled(reassureur.partPct, 4);
            const montantPart =
              totalRecoverable == null || totalSharePct === 0n
                ? null
                : millimesToString(
                    divideHalfUp(totalRecoverable * sharePct, totalSharePct),
                  );

            return {
              sinistreId,
              reassureurId: reassureur.reassureurId,
              layerId: null,
              partPct: reassureur.partPct,
              montantPart,
              isNotified: false,
            };
          });
        })();

    type ReinsurerTarget =
      (typeof sinistre.affaire.reassureurs)[number]["reassureur"];
    const notificationTargets = new Map<
      string,
      { reassureur: ReinsurerTarget; partPct: string }
    >();
    if (hasXolPlacements) {
      for (const line of nonProportionalLines) {
        for (const placement of line.placements) {
          const current = notificationTargets.get(placement.reassureurId);
          const layerShare = `Couche ${line.ordre + 1}: ${placement.partPct}%`;
          notificationTargets.set(placement.reassureurId, {
            reassureur: placement.reassureur,
            partPct: current ? `${current.partPct}; ${layerShare}` : layerShare,
          });
        }
      }
    } else {
      for (const row of proportionalPlacements) {
        notificationTargets.set(row.reassureurId, {
          reassureur: row.reassureur,
          partPct: `${row.partPct}%`,
        });
      }
    }

    const annualStatementOnly =
      sinistre.affaire.type !== "FACULTATIVE" &&
      sinistre.affaire.traiteData?.reassuranceType === "NON_PROPORTIONNEL";
    const avisTransmisAt = annualStatementOnly ? null : new Date();
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.sinistre.updateMany({
        where: { id: sinistreId, statut: SinistreStatut.VALIDE },
        data: {
          statut: SinistreStatut.DECLARE_REASSUREURS,
          avisTransmisAt,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          "Sinistre state changed before reinsurer declaration; reload and retry.",
        );
      }

      await tx.sinistreParticipation.createMany({
        data: participations,
        skipDuplicates: true,
      });
      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "Direction Réassurance",
          type: annualStatementOnly
            ? SinistreEventType.MISE_A_JOUR
            : SinistreEventType.DECLARE_REASSUREUR,
          action: annualStatementOnly
            ? "Ajouté à l’état détaillé annuel des sinistres (SAP)"
            : "Déclaré aux réassureurs",
          note,
        },
      });
      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: annualStatementOnly
            ? "QUEUED_FOR_ANNUAL_SINISTRE_STATEMENT"
            : "DECLARED_TO_REINSURERS",
          before: { statut: SinistreStatut.VALIDE },
          after: {
            statut: SinistreStatut.DECLARE_REASSUREURS,
            avisTransmisAt: avisTransmisAt?.toISOString() ?? null,
            annualStatementOnly,
            participationCount: participations.length,
          },
          userId,
        },
      });
      if (!annualStatementOnly) {
        await tx.sinistreNotificationOutbox.createMany({
          data: [...notificationTargets.entries()].map(
            ([reassureurId, target]) => ({
              sinistreId,
              reassureurId,
              subject: `[ARS] Avis de sinistre — Affaire ${sinistre.affaire.numero}`,
              body: this.buildReassureurNotificationEmail(sinistre, {
                partPct: target.partPct,
              }),
              recipients: target.reassureur.contacts
                .filter((contact) => Boolean(contact.email))
                .map((contact) => contact.email as string),
              statut: "PENDING",
            }),
          ),
          skipDuplicates: true,
        });
      }
    });

    if (annualStatementOnly) {
      this.notification.notifyRole(
        "SERVICE_IRDS",
        "SINISTRE_ANNUAL_STATEMENT_PENDING",
        `Sinistre à inclure dans l’état annuel: ${sinistre.numero}`,
        `Le sinistre est enregistré pour l’état détaillé annuel SAP du traité ${sinistre.affaire.numero}. Aucun avis individuel n’a été envoyé.`,
        { sinistreId },
      );
      return;
    }

    for (const [reassureurId, target] of notificationTargets) {
      if (
        !target.reassureur.contacts.some((contact) => Boolean(contact.email))
      ) {
        await this.prisma.sinistreNotificationOutbox.updateMany({
          where: { sinistreId, reassureurId },
          data: {
            statut: "FAILED",
            lastError: "Aucune adresse email disponible",
          },
        });
        this.notification.notifyRole(
          "SERVICE_IRDS",
          "SINISTRE_NOTIFICATION_MISSING_EMAIL",
          `Réassureur sans email — sinistre ${sinistre.numero}`,
          `Aucune adresse email n'est disponible pour le réassureur ${reassureurId}.`,
          { sinistreId, reassureurId },
        );
      }
    }

    this.notification.notifyRole(
      "SERVICE_IRDS",
      "SINISTRE_DECLARE",
      `Sinistre déclaré: ${sinistre.numero}`,
      `Le sinistre ${sinistre.numero} a été déclaré aux réassureurs.`,
      { sinistreId },
    );
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async processNotificationOutbox(): Promise<{
    processed: number;
    failed: number;
  }> {
    const workerToken = randomUUID();
    await this.prisma.sinistreNotificationOutbox.updateMany({
      where: {
        attempts: { gte: 5 },
        statut: { in: ["PENDING", "PROCESSING", "FAILED"] },
      },
      data: {
        statut: "DEAD_LETTER",
        lastError: "Retry limit reached",
      },
    });
    const claimed = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE "SinistreNotificationOutbox"
      SET "statut" = 'PROCESSING'::"NotificationOutboxStatut",
          "claimedAt" = now(),
          "leaseUntil" = now() + interval '5 minutes',
          "workerToken" = ${workerToken},
          "attempts" = "attempts" + 1,
          "updatedAt" = now()
      WHERE "id" IN (
        SELECT "id"
        FROM "SinistreNotificationOutbox"
        WHERE ("statut" = 'PENDING'::"NotificationOutboxStatut"
          OR ("statut" = 'FAILED'::"NotificationOutboxStatut" AND "attempts" < 5)
          OR ("statut" = 'PROCESSING'::"NotificationOutboxStatut"
              AND "attempts" < 5
              AND ("leaseUntil" IS NULL OR "leaseUntil" < now())))
        ORDER BY "createdAt" ASC
        LIMIT 50
        FOR UPDATE SKIP LOCKED
      )
      RETURNING "id"
    `;
    if (claimed.length === 0) {
      return { processed: 0, failed: 0 };
    }
    const jobs = await this.prisma.sinistreNotificationOutbox.findMany({
      where: { id: { in: claimed.map((row) => row.id) } },
      include: {
        sinistre: { select: { numero: true } },
        reassureur: { select: { id: true } },
      },
    });
    let processed = 0;
    let failed = 0;
    for (const job of jobs) {
      const recipients =
        Array.isArray(job.recipients) &&
        job.recipients.every((recipient) => typeof recipient === "string")
          ? (job.recipients as string[])
          : [];
      if (recipients.length === 0) {
        await this.prisma.sinistreNotificationOutbox.updateMany({
          where: {
            id: job.id,
            workerToken: { equals: workerToken },
          },
          data: {
            statut: "FAILED",
            lastError: "Aucune adresse email disponible",
          },
        });
        failed++;
        continue;
      }
      try {
        const sendResult = await this.email.sendDetailed(
          recipients,
          job.subject,
          job.body || `[ARS] Avis de sinistre ${job.sinistre.numero}`,
          undefined,
          job.id,
        );
        if (!sendResult.success) {
          throw new Error("SMTP provider rejected or failed the delivery");
        }
        const sent = await this.prisma.sinistreNotificationOutbox.updateMany({
          where: {
            id: job.id,
            workerToken: { equals: workerToken },
          },
          data: {
            statut: "SENT",
            sentAt: new Date(),
            providerMessageId: sendResult.messageId ?? null,
            lastError: null,
          },
        });
        if (sent.count === 1) {
          await this.prisma.sinistreParticipation.updateMany({
            where: {
              sinistreId: job.sinistreId,
              reassureurId: job.reassureurId,
            },
            data: { isNotified: true, notifiedAt: new Date() },
          });
        } else {
          failed++;
          continue;
        }
        processed++;
      } catch (error) {
        const failedUpdate =
          await this.prisma.sinistreNotificationOutbox.updateMany({
            where: {
              id: job.id,
              workerToken: { equals: workerToken },
            },
            data: {
              statut: job.attempts >= 5 ? "DEAD_LETTER" : "FAILED",
              lastError:
                error instanceof Error ? error.message : "Erreur d’envoi email",
            },
          });
        if (failedUpdate.count === 0) {
          failed++;
          continue;
        }
        failed++;
      }
    }
    return { processed, failed };
  }

  async markInRecovery(
    sinistreId: string,
    userId: string,
    note?: string,
  ): Promise<void> {
    const sinistre = await this.prisma.sinistre.findUniqueOrThrow({
      where: { id: sinistreId },
    });

    if (sinistre.statut !== SinistreStatut.COMPTABILISE) {
      throw new BadRequestException(
        "Le sinistre doit être comptabilisé avant la mise en récupération",
      );
    }
    if (!sinistre.comptabiliseAt) {
      throw new BadRequestException(
        "La date de comptabilisation est requise avant la mise en récupération",
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.sinistre.updateMany({
        where: {
          id: sinistreId,
          statut: SinistreStatut.COMPTABILISE,
        },
        data: { statut: SinistreStatut.EN_RECUPERATION },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          "Sinistre state changed before recovery transition; reload and retry.",
        );
      }

      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "SERVICE_IRDS",
          type: SinistreEventType.MISE_A_JOUR,
          action: "Mis en récupération",
          note,
        },
      });

      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "RECOVERY_STARTED",
          before: { statut: SinistreStatut.COMPTABILISE },
          after: { statut: SinistreStatut.EN_RECUPERATION },
          userId,
        },
      });
    });
  }

  async comptabilize(
    sinistreId: string,
    userId: string,
    note?: string,
  ): Promise<void> {
    const sinistre = await this.prisma.sinistre.findUniqueOrThrow({
      where: { id: sinistreId },
    });
    if (sinistre.statut !== SinistreStatut.DECLARE_REASSUREURS) {
      throw new BadRequestException(
        "Le sinistre doit être déclaré aux réassureurs avant comptabilisation",
      );
    }
    if (!sinistre.validatedAt || !sinistre.validatedByUserId) {
      throw new BadRequestException(
        "Validation technique absente avant comptabilisation",
      );
    }
    if (Number(sinistre.reglementExerciceN ?? 0) > 0) {
      const accountingEntry = await this.prisma.journalEntry.findFirst({
        where: {
          sinistreId,
          type: "SAP_RECONSTITUTION",
        },
        select: { id: true },
      });
      if (!accountingEntry) {
        throw new BadRequestException(
          "Générez l’écriture comptable liée au règlement avant de confirmer la comptabilisation du sinistre",
        );
      }
    }
    const comptabiliseAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.sinistre.updateMany({
        where: {
          id: sinistreId,
          statut: SinistreStatut.DECLARE_REASSUREURS,
        },
        data: {
          statut: SinistreStatut.COMPTABILISE,
          comptabiliseAt,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          "Sinistre state changed before accounting registration",
        );
      }
      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "Comptabilité",
          type: SinistreEventType.COMPTABILISE,
          action: "Sinistre comptabilisé",
          note,
        },
      });
      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "COMPTABILIZED",
          before: { statut: SinistreStatut.DECLARE_REASSUREURS },
          after: {
            statut: SinistreStatut.COMPTABILISE,
            comptabiliseAt: comptabiliseAt.toISOString(),
          },
          userId,
        },
      });
    });
  }

  async finalizeRecovery(
    sinistreId: string,
    userId: string,
    note?: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "Sinistre" WHERE "id" = ${sinistreId} FOR UPDATE
      `;
      const sinistre = await tx.sinistre.findUniqueOrThrow({
        where: { id: sinistreId },
        include: {
          participations: true,
          recoveries: true,
        },
      });
      if (sinistre.statut !== SinistreStatut.EN_RECUPERATION) {
        throw new BadRequestException(
          "Le sinistre doit être EN_RECUPERATION pour finaliser",
        );
      }
      const unpaid = sinistre.recoveries.filter(
        (recovery) => recovery.statut !== "ANNULE",
      );
      if (unpaid.some((recovery) => recovery.statut === "ATTENDU")) {
        throw new BadRequestException(
          "Toutes les récupérations en attente doivent être réglées ou annulées",
        );
      }

      const owedByKey = new Map<string, bigint>();
      for (const participation of sinistre.participations) {
        const key = JSON.stringify([
          participation.reassureurId,
          participation.layerId,
        ]);
        const amount = toMillimes(participation.montantPart ?? 0);
        if (amount > 0n) owedByKey.set(key, amount);
      }
      if (owedByKey.size === 0) {
        throw new BadRequestException(
          "Aucun montant dû n’est calculé pour ce sinistre",
        );
      }
      const recoveredByKey = new Map<string, bigint>();
      for (const recovery of unpaid) {
        if (recovery.statut !== "RECU" && recovery.statut !== "COMPENSE") {
          continue;
        }
        const key = JSON.stringify([recovery.reassureurId, recovery.layerId]);
        recoveredByKey.set(
          key,
          (recoveredByKey.get(key) ?? 0n) + toMillimes(recovery.montant),
        );
      }
      for (const [key, owed] of owedByKey) {
        if ((recoveredByKey.get(key) ?? 0n) < owed) {
          throw new BadRequestException(
            "La récupération n’est pas complète pour tous les réassureurs et couches",
          );
        }
      }

      const recoveredAt = new Date();
      const changed = await tx.sinistre.updateMany({
        where: {
          id: sinistreId,
          statut: SinistreStatut.EN_RECUPERATION,
        },
        data: {
          statut: SinistreStatut.RECUPERE,
          recoveredAt,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          "Sinistre state changed before recovery finalization",
        );
      }
      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "SERVICE_IRDS",
          type: SinistreEventType.MISE_A_JOUR,
          action: "Récupération finalisée",
          note,
        },
      });
      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "RECOVERY_FINALIZED",
          before: { statut: SinistreStatut.EN_RECUPERATION },
          after: {
            statut: SinistreStatut.RECUPERE,
            recoveredAt: recoveredAt.toISOString(),
          },
          userId,
        },
      });
    });
  }

  async close(
    sinistreId: string,
    userId: string,
    note?: string,
  ): Promise<void> {
    const sinistre = await this.prisma.sinistre.findUniqueOrThrow({
      where: { id: sinistreId },
    });

    // Fail closed: only close once recovery completion has been established.
    if (sinistre.statut !== SinistreStatut.RECUPERE) {
      throw new BadRequestException(
        "Le sinistre ne peut être clôturé qu’après la finalisation de la récupération.",
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.sinistre.updateMany({
        where: {
          id: sinistreId,
          statut: SinistreStatut.RECUPERE,
        },
        data: { statut: SinistreStatut.CLOS },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          "Sinistre state changed before closure; reload and retry.",
        );
      }

      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "Direction Réassurance",
          type: SinistreEventType.CLOS,
          action: "Dossier clos",
          note,
        },
      });

      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "CLOSED",
          before: { statut: sinistre.statut },
          after: { statut: SinistreStatut.CLOS },
          userId,
        },
      });
    });
  }

  private buildReassureurNotificationEmail(
    sinistre: any,
    reinsurer: any,
  ): string {
    const escapeHtml = (value: unknown) =>
      String(value ?? "").replace(/[&<>"']/g, (character) => {
        const entities: Record<string, string> = {
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        };
        return entities[character];
      });

    return `
      <h2>Avis de Sinistre — ARS Réassurance Tunisie</h2>
      <p>Madame, Monsieur,</p>
      <p>Nous vous informons de la survenance du sinistre suivant :</p>
      <table border="1" cellpadding="5">
        <tr><td><strong>N° Sinistre ARS</strong></td><td>${escapeHtml(sinistre.numero)}</td></tr>
        <tr><td><strong>Affaire</strong></td><td>${escapeHtml(sinistre.affaire.numero)}</td></tr>
        <tr><td><strong>Cédante</strong></td><td>${escapeHtml(sinistre.affaire.cedante.raisonSociale)}</td></tr>
        <tr><td><strong>Date Survenance</strong></td><td>${escapeHtml(new Date(sinistre.dateSurvenance).toLocaleDateString("fr-TN"))}</td></tr>
        <tr><td><strong>Votre Quote-Part</strong></td><td>${escapeHtml(reinsurer.partPct)}</td></tr>
        <tr><td><strong>Réserves totales</strong></td><td>${escapeHtml(sinistre.reserves ?? "En cours d'évaluation")}</td></tr>
      </table>
      <p>Veuillez agréer nos salutations distinguées.</p>
      <p><em>ARS Réassurance — Tunis</em></p>
    `;
  }
}
