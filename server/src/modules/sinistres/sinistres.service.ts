import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from "@nestjs/common";
import {
  Prisma,
  FinancialPartyType,
  SinistreRecoveryStatut,
  SinistreEventType,
  SinistreSource,
  SinistreStatut,
} from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { SequenceService } from "../../shared/services/sequence.service";
import {
  millimesToString,
  percentOf,
  sumMillimes,
  toMillimes,
} from "../../utils/money.util";
import { SinistreValidationService } from "./sinistre-validation.service";
import { SinistreNotificationService } from "./sinistre-notification.service";
import { CashCallService } from "./cash-call.service";
import { CreateSinistreDto } from "./dto/create-sinistre.dto";
import { UpdateSinistreDto } from "./dto/update-sinistre.dto";
import { CreateCashCallDto } from "./dto/cash-call.dto";
import { AdjustSapDto } from "./dto/adjust-sap.dto";
import {
  CreateSinistrePaymentDto,
  ReverseSinistrePaymentDto,
  UpdateSinistrePaymentDto,
} from "./dto/sinistre-payment.dto";
import {
  CancelSinistreRecoveryDto,
  CreateSinistreRecoveryDto,
  SettleSinistreRecoveryDto,
} from "./dto/sinistre-recovery.dto";
import {
  calculatePaymentExerciseSummary,
  calculateXolRecoverable,
  calculateXolPaymentAllocations,
} from "./sinistre-calculations";
import { CashCallStatut } from "@prisma/client";
import { resolveEffectiveTreatyPlacements } from "./effective-treaty-placements";

@Injectable()
export class SinistresService {
  constructor(
    private prisma: PrismaService,
    private sequence: SequenceService,
    private validation: SinistreValidationService,
    private notificationSvc: SinistreNotificationService,
    private cashCallSvc: CashCallService,
  ) {}

  private async lockEditableSinistre(
    tx: Prisma.TransactionClient,
    sinistreId: string,
  ) {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Sinistre" WHERE "id" = ${sinistreId} FOR NO KEY UPDATE
    `;
    if (locked.length !== 1) {
      throw new NotFoundException("Sinistre introuvable");
    }

    const sinistre = await tx.sinistre.findUniqueOrThrow({
      where: { id: sinistreId },
      select: {
        statut: true,
        participations: { select: { layerId: true } },
      },
    });
    if (
      sinistre.statut === SinistreStatut.CLOS ||
      sinistre.statut === SinistreStatut.REJETE
    ) {
      throw new BadRequestException(
        "Impossible de modifier un sinistre clos ou rejeté",
      );
    }
    return sinistre;
  }

  private async assertXolPaymentIsChronological(
    tx: Prisma.TransactionClient,
    sinistreId: string,
    sinistre: { participations: Array<{ layerId: string | null }> },
    datePaiement: Date,
  ) {
    if (
      !sinistre.participations.some((participation) => participation.layerId)
    ) {
      return;
    }
    const laterPayment = await tx.sinistrePayment.findFirst({
      where: { sinistreId, datePaiement: { gt: datePaiement } },
      select: { id: true },
    });
    if (laterPayment) {
      throw new BadRequestException(
        "Un règlement XOL antidaté ne peut pas être ajouté après des règlements ultérieurs, car leurs allocations sont immuables.",
      );
    }
  }

  async findAll(filters: {
    affaireId?: string;
    statut?: SinistreStatut;
    cedanteId?: string;
    page?: number;
    limit?: number;
  }) {
    const { affaireId, statut, cedanteId, page = 1, limit = 20 } = filters;
    const skip = (page - 1) * limit;
    const where: any = {};
    if (affaireId) where.affaireId = affaireId;
    if (statut) where.statut = statut;
    if (cedanteId) where.affaire = { cedanteId };

    const [data, total] = await Promise.all([
      this.prisma.sinistre.findMany({
        where,
        include: {
          affaire: {
            include: {
              cedante: { select: { code: true, raisonSociale: true } },
            },
          },
          cashCalls: true,
          participations: {
            include: { reassureur: { select: { code: true } } },
          },
          payments: {
            orderBy: { datePaiement: "asc" },
            include: {
              participations: {
                include: { reassureur: { select: { code: true } } },
                orderBy: { reassureurId: "asc" },
              },
            },
          },
          events: { orderBy: { date: "desc" }, take: 1 },
        },
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.sinistre.count({ where }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async listPayments(sinistreId: string) {
    await this.findOne(sinistreId);
    return this.prisma.sinistrePayment.findMany({
      where: { sinistreId },
      orderBy: { datePaiement: "asc" },
    });
  }

  async getPaymentExerciseSummary(sinistreId: string, referenceYear: number) {
    if (
      !Number.isInteger(referenceYear) ||
      referenceYear < 1980 ||
      referenceYear > 2100
    ) {
      throw new BadRequestException(
        "L’exercice de référence doit être une année valide entre 1980 et 2100",
      );
    }
    const sinistre = await this.findOne(sinistreId);
    return {
      referenceYear,
      ...calculatePaymentExerciseSummary(sinistre.payments, referenceYear, {
        montant: sinistre.cumulReglementAnterieursInitial,
        jusquaExercice: sinistre.cumulReglementAnterieursJusquaExercice,
      }),
    };
  }

  private async recalculatePaymentTotals(
    tx: Prisma.TransactionClient,
    sinistreId: string,
    paymentIdToAllocate?: string,
  ) {
    const payments = await tx.sinistrePayment.findMany({
      where: { sinistreId },
      orderBy: [{ datePaiement: "asc" }, { createdAt: "asc" }],
    });
    const sinistre = await tx.sinistre.findUnique({
      where: { id: sinistreId },
      include: {
        participations: true,
        affaire: {
          include: {
            facultativeData: {
              include: {
                nonProportionalLines: { include: { placements: true } },
              },
            },
            traiteData: {
              include: {
                nonProportionalLines: { include: { placements: true } },
              },
            },
          },
        },
      },
    });
    if (!sinistre) throw new NotFoundException("Sinistre introuvable");

    const { reglementExerciceN: current, cumulReglementAnterieurs: prior } =
      calculatePaymentExerciseSummary(payments, new Date().getUTCFullYear(), {
        montant: sinistre.cumulReglementAnterieursInitial,
        jusquaExercice: sinistre.cumulReglementAnterieursJusquaExercice,
      });

    await tx.sinistre.update({
      where: { id: sinistreId },
      data: {
        reglementExerciceN: current,
        cumulReglementAnterieurs: prior,
      },
    });

    const nonProportionalLines =
      sinistre.affaire.facultativeData?.nonProportionalLines ??
      sinistre.affaire.traiteData?.nonProportionalLines ??
      [];
    const snapshotTerms =
      sinistre.xolTermsSnapshot &&
      typeof sinistre.xolTermsSnapshot === "object" &&
      Array.isArray((sinistre.xolTermsSnapshot as any).layers)
        ? ((sinistre.xolTermsSnapshot as any).layers as Array<{
            layerId: string;
            priority: string;
            limit: string;
          }>)
        : null;
    const hasXolPlacements = nonProportionalLines.some(
      (line) => line.placements.length > 0,
    );

    if (paymentIdToAllocate) {
      const targetPayment = payments.find(
        (payment) => payment.id === paymentIdToAllocate,
      );
      if (!targetPayment) throw new NotFoundException("Règlement introuvable");

      const snapshotParticipations = sinistre.participations.filter(
        (participation) => participation.layerId !== null,
      );
      const paymentRows =
        hasXolPlacements && snapshotParticipations.length > 0
          ? calculateXolPaymentAllocations(
              payments.map((payment) => ({
                paymentId: payment.id,
                montant100: payment.montant100,
              })),
              nonProportionalLines.map((line) => ({
                layerId: line.id,
                priority:
                  snapshotTerms?.find((term) => term.layerId === line.id)
                    ?.priority ?? line.priorite,
                limit:
                  snapshotTerms?.find((term) => term.layerId === line.id)
                    ?.limit ?? line.portee,
                placements: snapshotParticipations
                  .filter((participation) => participation.layerId === line.id)
                  .map((participation) => ({
                    reassureurId: participation.reassureurId,
                    partPct: participation.partPct,
                  })),
              })),
              sinistre.cumulReglementAnterieursInitial,
            )
              .filter(
                (allocation) => allocation.paymentId === paymentIdToAllocate,
              )
              .map((allocation) => ({
                ...allocation,
                montantPart: allocation.montantPart,
              }))
          : sinistre.participations
              .filter((participation) => participation.layerId === null)
              .map((participation) => ({
                paymentId: targetPayment.id,
                reassureurId: participation.reassureurId,
                layerId: null,
                partPct: participation.partPct,
                montantPart: millimesToString(
                  percentOf(
                    toMillimes(targetPayment.montant100),
                    participation.partPct,
                  ),
                ),
              }));

      if (paymentRows.length > 0) {
        await tx.sinistrePaymentParticipation.createMany({
          data: paymentRows,
        });
      }
    }

    const paymentIds = payments.map((payment) => payment.id);
    const paymentParticipations =
      paymentIds.length === 0
        ? []
        : await tx.sinistrePaymentParticipation.findMany({
            where: { paymentId: { in: paymentIds } },
            select: { reassureurId: true, layerId: true, montantPart: true },
          });
    const openingAmount = toMillimes(sinistre.cumulReglementAnterieursInitial);
    const openingParticipationAmounts = sinistre.participations.map((row) => {
      const layer = row.layerId
        ? nonProportionalLines.find((candidate) => candidate.id === row.layerId)
        : null;
      const recoverable = layer
        ? toMillimes(
            calculateXolRecoverable(
              millimesToString(openingAmount),
              snapshotTerms?.find((term) => term.layerId === layer.id)?.priority ?? layer.priorite,
              snapshotTerms?.find((term) => term.layerId === layer.id)?.limit ?? layer.portee,
            ),
          )
        : row.layerId
          ? 0n
          : openingAmount;
      return {
        reassureurId: row.reassureurId,
        layerId: row.layerId,
        montantPart: percentOf(recoverable, row.partPct),
      };
    });
    const participationTotals = new Map<string, bigint>();
    for (const participation of [...paymentParticipations, ...openingParticipationAmounts]) {
      const key = `${participation.reassureurId}:${participation.layerId ?? "proportional"}`;
      participationTotals.set(
        key,
        (participationTotals.get(key) ?? 0n) + toMillimes(participation.montantPart),
      );
    }
    for (const row of sinistre.participations) {
      const key = `${row.reassureurId}:${row.layerId ?? "proportional"}`;
      await tx.sinistreParticipation.update({
        where: { id: row.id },
        data: { montantPart: millimesToString(participationTotals.get(key) ?? 0n) },
      });
    }
    const totalRecoverable = sumMillimes([
      ...paymentParticipations.map((participation) =>
        toMillimes(participation.montantPart),
      ),
      ...openingParticipationAmounts.map((participation) => participation.montantPart),
    ]);
    await tx.sinistre.update({
      where: { id: sinistreId },
      data: { partReassureurs: millimesToString(totalRecoverable) },
    });
  }

  async addPayment(
    sinistreId: string,
    dto: CreateSinistrePaymentDto,
    userId: string,
  ) {
    this.assertPaymentExercise(dto.datePaiement, dto.exercice);
    const datePaiement = new Date(dto.datePaiement);
    return this.prisma.$transaction(async (tx) => {
      const sinistre = await this.lockEditableSinistre(tx, sinistreId);
      await this.assertXolPaymentIsChronological(
        tx,
        sinistreId,
        sinistre,
        datePaiement,
      );

      const payment = await tx.sinistrePayment.create({
        data: {
          sinistreId,
          datePaiement,
          montant100: dto.montant100,
          exercice: dto.exercice,
          notes: dto.notes,
          createdByUserId: userId,
        },
      });
      await this.recalculatePaymentTotals(tx, sinistreId, payment.id);

      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "Direction Réassurance",
          type: SinistreEventType.DEMANDE_REGLEMENT,
          action: "Règlement ajouté",
          note: `${dto.montant100} en ${dto.exercice}`,
        },
      });

      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "PAYMENT_CREATED",
          before: null,
          after: {
            paymentId: payment.id,
            datePaiement: payment.datePaiement.toISOString(),
            montant100: String(payment.montant100),
            exercice: payment.exercice,
            notes: payment.notes,
          },
          userId,
        },
      });

      return payment;
    });
  }

  async updatePayment(
    sinistreId: string,
    paymentId: string,
    dto: UpdateSinistrePaymentDto,
    userId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockEditableSinistre(tx, sinistreId);
      const payment = await tx.sinistrePayment.findFirst({
        where: { id: paymentId, sinistreId },
      });
      if (!payment) throw new NotFoundException("Règlement introuvable");
      if (dto.notes === undefined) return payment;

      const updated = await tx.sinistrePayment.update({
        where: { id: paymentId },
        data: { notes: dto.notes },
      });
      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "Direction Réassurance",
          type: SinistreEventType.MISE_A_JOUR,
          action: "Note du règlement mise à jour",
        },
      });
      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "PAYMENT_NOTE_UPDATED",
          before: { paymentId, notes: payment.notes },
          after: { paymentId, notes: updated.notes },
          userId,
        },
      });
      return updated;
    });
  }

  private assertPaymentExercise(datePaiement: string, exercice: number) {
    const date = new Date(datePaiement);
    if (Number.isNaN(date.getTime()) || date.getUTCFullYear() !== exercice) {
      throw new BadRequestException(
        "L’exercice doit correspondre à l’année de la date de paiement",
      );
    }
  }

  async reversePayment(
    sinistreId: string,
    paymentId: string,
    dto: ReverseSinistrePaymentDto,
    userId: string,
  ) {
    const reason = dto.reason.trim();
    if (!reason) {
      throw new BadRequestException("Le motif d’annulation est obligatoire.");
    }
    if (!Number.isFinite(dto.montant100) || dto.montant100 <= 0) {
      throw new BadRequestException(
        "Le montant à annuler doit être supérieur à zéro.",
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await this.lockEditableSinistre(tx, sinistreId);
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "SinistrePayment" WHERE "id" = ${paymentId} FOR UPDATE
      `;

      const original = await tx.sinistrePayment.findFirst({
        where: { id: paymentId, sinistreId, reversalOfId: null },
        include: { participations: true },
      });
      if (!original) {
        throw new NotFoundException(
          "Règlement original introuvable pour ce sinistre",
        );
      }

      const amountToReverse = new Prisma.Decimal(dto.montant100);
      const existingReversals = await tx.sinistrePayment.aggregate({
        where: { reversalOfId: original.id },
        _sum: { montant100: true },
      });
      const existingReversedMillimes = toMillimes(
        existingReversals._sum.montant100 ?? 0,
      );
      const originalAmountMillimes = toMillimes(original.montant100);
      const amountToReverseMillimes = toMillimes(amountToReverse);
      const remainingMillimes =
        originalAmountMillimes + existingReversedMillimes;
      if (amountToReverseMillimes > remainingMillimes) {
        throw new BadRequestException(
          "Le montant à annuler dépasse le solde non annulé du règlement.",
        );
      }

      const reversalDate = new Date();
      const reversal = await tx.sinistrePayment.create({
        data: {
          sinistreId,
          reversalOfId: original.id,
          reversalReason: reason,
          montant100: amountToReverse.negated(),
          datePaiement: reversalDate,
          exercice: reversalDate.getUTCFullYear(),
          createdByUserId: userId,
        },
      });

      // A reversal is a negative loss event at its own effective date. Re-run
      // the cumulative layer formula against all dated payments so the XOL
      // priority and limit are respected; prorating the original recovery is
      // only valid for a linear proportional placement.
      await this.recalculatePaymentTotals(tx, sinistreId, reversal.id);
      const [allocations, recoveries] = await Promise.all([
        tx.sinistrePaymentParticipation.findMany({
          where: {
            payment: { sinistreId },
          },
          select: {
            reassureurId: true,
            layerId: true,
            montantPart: true,
          },
        }),
        tx.sinistreRecovery.findMany({
          where: {
            sinistreId,
            statut: {
              in: [
                SinistreRecoveryStatut.ATTENDU,
                SinistreRecoveryStatut.RECU,
                SinistreRecoveryStatut.COMPENSE,
              ],
            },
          },
          select: {
            reassureurId: true,
            layerId: true,
            montant: true,
          },
        }),
      ]);
      const owed = new Map<string, bigint>();
      for (const allocation of allocations) {
        const key = JSON.stringify([
          allocation.reassureurId,
          allocation.layerId,
        ]);
        owed.set(
          key,
          (owed.get(key) ?? 0n) + toMillimes(allocation.montantPart),
        );
      }
      const recovered = new Map<string, bigint>();
      for (const recovery of recoveries) {
        const key = JSON.stringify([recovery.reassureurId, recovery.layerId]);
        recovered.set(
          key,
          (recovered.get(key) ?? 0n) + toMillimes(recovery.montant),
        );
      }
      for (const [key, owedAmount] of owed) {
        if ((recovered.get(key) ?? 0n) > owedAmount) {
          throw new ConflictException(
            "La contrepassation laisserait une récupération supérieure au montant dû",
          );
        }
      }
      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "Direction Réassurance",
          type: SinistreEventType.REGLEMENT_EXTOURNE,
          action: "Règlement annulé par écriture de contrepassation",
          note: reason,
        },
      });
      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "PAYMENT_REVERSED",
          before: {
            paymentId: original.id,
            montant100: String(original.montant100),
          },
          after: {
            reversalPaymentId: reversal.id,
            reversalOfId: original.id,
            montant100: String(reversal.montant100),
            reversalReason: reason,
          },
          userId,
        },
      });

      return reversal;
    });
  }

  async createRecovery(
    sinistreId: string,
    dto: CreateSinistreRecoveryDto,
    userId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "Sinistre" WHERE "id" = ${sinistreId} FOR UPDATE
      `;
      const sinistre = await tx.sinistre.findUniqueOrThrow({
        where: { id: sinistreId },
        include: { affaire: true },
      });
      if (
        sinistre.statut !== SinistreStatut.EN_RECUPERATION &&
        sinistre.statut !== SinistreStatut.DECLARE_REASSUREURS &&
        sinistre.statut !== SinistreStatut.COMPTABILISE
      ) {
        throw new BadRequestException(
          "Une récupération ne peut être créée qu’après comptabilisation",
        );
      }
      const participation = await tx.sinistreParticipation.findFirst({
        where: {
          sinistreId,
          reassureurId: dto.reassureurId,
          layerId: dto.layerId ?? null,
        },
      });
      if (!participation) {
        throw new BadRequestException(
          "Le réassureur/couche ne correspond pas à la participation du sinistre",
        );
      }

      if (dto.methode === "ENCAISSEMENT_DIRECT") {
        if (!dto.encaissementId || dto.compensationDecaissementId) {
          throw new BadRequestException(
            "Un encaissement direct exige encaissementId et aucune compensation",
          );
        }
        const receipt = await tx.encaissement.findUnique({
          where: { id: dto.encaissementId },
        });
        if (
          !receipt ||
          receipt.sinistreId !== sinistreId ||
          receipt.affaireId !== sinistre.affaireId ||
          receipt.partyType !== FinancialPartyType.REASSUREUR ||
          receipt.reassureurId !== dto.reassureurId ||
          receipt.currency !== sinistre.affaire.currency
        ) {
          throw new BadRequestException(
            "L’encaissement ne correspond pas au sinistre, réassureur, affaire et devise",
          );
        }
      } else if (!dto.compensationDecaissementId || dto.encaissementId) {
        throw new BadRequestException(
          "Une compensation exige compensationDecaissementId et aucun encaissement",
        );
      } else {
        const movement = await tx.decaissement.findUnique({
          where: { id: dto.compensationDecaissementId },
        });
        if (
          !movement ||
          movement.affaireId !== sinistre.affaireId ||
          movement.sinistreId !== sinistreId ||
          movement.partyType !== FinancialPartyType.REASSUREUR ||
          movement.reassureurId !== dto.reassureurId ||
          movement.currency !== sinistre.affaire.currency
        ) {
          throw new BadRequestException(
            "Le décaissement ne correspond pas au sinistre, réassureur, affaire et devise",
          );
        }
      }

      const recovery = await tx.sinistreRecovery.create({
        data: {
          sinistreId,
          reassureurId: dto.reassureurId,
          layerId: dto.layerId,
          methode: dto.methode,
          statut: SinistreRecoveryStatut.ATTENDU,
          montant: dto.montant,
          currency: sinistre.affaire.currency,
          encaissementId:
            dto.methode === "ENCAISSEMENT_DIRECT" ? dto.encaissementId : null,
          compensationDecaissementId:
            dto.methode === "COMPENSATION"
              ? dto.compensationDecaissementId
              : null,
        },
      });
      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "SERVICE_IRDS",
          type: SinistreEventType.MISE_A_JOUR,
          action: "Récupération enregistrée",
          note: `${dto.montant} ${sinistre.affaire.currency}`,
        },
      });
      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "RECOVERY_CREATED",
          before: null,
          after: {
            recoveryId: recovery.id,
            reassureurId: dto.reassureurId,
            layerId: dto.layerId ?? null,
            methode: dto.methode,
            montant: String(recovery.montant),
            currency: recovery.currency,
          },
          userId,
        },
      });
      return recovery;
    });
  }

  async cancelRecovery(
    sinistreId: string,
    recoveryId: string,
    dto: CancelSinistreRecoveryDto,
    userId: string,
  ) {
    const reason = dto.reason.trim();
    if (!reason) {
      throw new BadRequestException("Le motif d’annulation est obligatoire");
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "Sinistre" WHERE "id" = ${sinistreId} FOR UPDATE
      `;
      const recovery = await tx.sinistreRecovery.findFirst({
        where: { id: recoveryId, sinistreId },
      });
      if (!recovery) {
        throw new NotFoundException("Récupération introuvable");
      }
      const cancelledAt = new Date();
      const changed = await tx.sinistreRecovery.updateMany({
        where: {
          id: recoveryId,
          sinistreId,
          statut: SinistreRecoveryStatut.ATTENDU,
        },
        data: {
          statut: SinistreRecoveryStatut.ANNULE,
          annuleAt: cancelledAt,
          annuleReason: reason,
          annuleByUserId: userId,
          encaissementId: null,
          compensationDecaissementId: null,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          "Seule une récupération en attente peut être annulée",
        );
      }
      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "SERVICE_IRDS",
          type: SinistreEventType.RECUPERATION_ANNULEE,
          action: "Récupération annulée",
          note: reason,
        },
      });
      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "RECOVERY_CANCELLED",
          before: { recoveryId, statut: SinistreRecoveryStatut.ATTENDU },
          after: {
            recoveryId,
            statut: SinistreRecoveryStatut.ANNULE,
            annuleReason: reason,
          },
          userId,
        },
      });
      return tx.sinistreRecovery.findUniqueOrThrow({
        where: { id: recoveryId },
      });
    });
  }

  async settleRecovery(
    sinistreId: string,
    recoveryId: string,
    dto: SettleSinistreRecoveryDto,
    userId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "Sinistre" WHERE "id" = ${sinistreId} FOR UPDATE
      `;
      const recovery = await tx.sinistreRecovery.findFirst({
        where: { id: recoveryId, sinistreId },
      });
      if (!recovery || recovery.statut !== SinistreRecoveryStatut.ATTENDU) {
        throw new BadRequestException(
          "Récupération introuvable ou déjà réglée",
        );
      }
      const sinistre = await tx.sinistre.findUniqueOrThrow({
        where: { id: sinistreId },
        include: { affaire: true },
      });
      if (recovery.methode === "ENCAISSEMENT_DIRECT") {
        const receiptId = dto.encaissementId ?? recovery.encaissementId;
        if (!receiptId) {
          throw new BadRequestException("encaissementId est requis");
        }
        const receipt = await tx.encaissement.findUnique({
          where: { id: receiptId },
        });
        if (
          !receipt ||
          receipt.sinistreId !== sinistreId ||
          receipt.affaireId !== sinistre.affaireId ||
          receipt.partyType !== FinancialPartyType.REASSUREUR ||
          receipt.reassureurId !== recovery.reassureurId ||
          receipt.currency !== recovery.currency ||
          toMillimes(receipt.montant) < toMillimes(recovery.montant)
        ) {
          throw new BadRequestException(
            "Encaissement incompatible avec la récupération",
          );
        }
        await tx.sinistreRecovery.update({
          where: { id: recoveryId },
          data: {
            encaissementId: receiptId,
            statut: SinistreRecoveryStatut.RECU,
            dateRecovery: new Date(),
          },
        });
      } else {
        const movementId =
          dto.compensationDecaissementId ?? recovery.compensationDecaissementId;
        if (!movementId) {
          throw new BadRequestException(
            "compensationDecaissementId est requis",
          );
        }
        const movement = await tx.decaissement.findUnique({
          where: { id: movementId },
        });
        if (
          !movement ||
          movement.affaireId !== sinistre.affaireId ||
          movement.sinistreId !== sinistreId ||
          movement.partyType !== FinancialPartyType.REASSUREUR ||
          movement.reassureurId !== recovery.reassureurId ||
          movement.currency !== recovery.currency ||
          toMillimes(movement.montant) < toMillimes(recovery.montant)
        ) {
          throw new BadRequestException(
            "Décaissement de compensation incompatible avec la récupération",
          );
        }
        await tx.sinistreRecovery.update({
          where: { id: recoveryId },
          data: {
            compensationDecaissementId: movementId,
            statut: SinistreRecoveryStatut.COMPENSE,
            dateRecovery: new Date(),
          },
        });
      }
      await tx.sinistreEvent.create({
        data: {
          sinistreId,
          actorId: userId,
          actorLabel: "SERVICE_IRDS",
          type:
            recovery.methode === "ENCAISSEMENT_DIRECT"
              ? SinistreEventType.RECUPERATION_ENCAISSEE
              : SinistreEventType.RECUPERATION_COMPENSEE,
          action: "Récupération réglée",
          note: recovery.methode,
        },
      });
      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "RECOVERY_SETTLED",
          before: { recoveryId, statut: SinistreRecoveryStatut.ATTENDU },
          after: {
            recoveryId,
            statut:
              recovery.methode === "ENCAISSEMENT_DIRECT"
                ? SinistreRecoveryStatut.RECU
                : SinistreRecoveryStatut.COMPENSE,
          },
          userId,
        },
      });
      return tx.sinistreRecovery.findUniqueOrThrow({
        where: { id: recoveryId },
      });
    });
  }

  async findEligibleAffaires(search?: string, dateSurvenance?: string) {
    const lossDate = dateSurvenance ? new Date(dateSurvenance) : undefined;
    if (lossDate && Number.isNaN(lossDate.getTime()))
      throw new BadRequestException("Date de survenance invalide");
    const affaires = await this.prisma.affaire.findMany({
      where: {
        isActive: true,
        statut: "PLACEMENT_REALISE",
        ...(search && {
          OR: [
            { numero: { contains: search, mode: "insensitive" } },
            { nom: { contains: search, mode: "insensitive" } },
            {
              cedante: {
                raisonSociale: { contains: search, mode: "insensitive" },
              },
            },
            {
              facultativeData: {
                assure: {
                  raisonSociale: { contains: search, mode: "insensitive" },
                },
              },
            },
          ],
        }),
      },
      select: {
        id: true,
        numero: true,
        nom: true,
        type: true,
        currency: true,
        cedante: { select: { id: true, code: true, raisonSociale: true } },
        reassureurs: {
          select: {
            reassureurId: true,
            partPct: true,
            reassureur: {
              select: { id: true, code: true, raisonSociale: true },
            },
          },
        },
        facultativeData: {
          select: {
            reassuranceType: true,
            numeroPoliceCedante: true,
            dateEffet: true,
            dateEcheance: true,
            branche: true,
            produit: true,
            garantie: true,
            assure: { select: { id: true, code: true, raisonSociale: true } },
            nonProportionalLines: {
              select: {
                id: true,
                ordre: true,
                priorite: true,
                pmd: true,
                portee: true,
                placements: {
                  select: {
                    reassureurId: true,
                    partPct: true,
                    reassureur: { select: { code: true, raisonSociale: true } },
                  },
                },
              },
              orderBy: { ordre: "asc" },
            },
          },
        },
        traiteData: {
          select: {
            reassuranceType: true,
            dateEffet: true,
            dateEcheance: true,
            branche: true,
            referenceTraite: true,
            sections: {
              select: {
                id: true,
                libelle: true,
                formeCouverture: true,
                branche: true,
                anneeSouscription: true,
                placements: {
                  select: {
                    reassureurId: true,
                    partPct: true,
                    reassureur: { select: { code: true, raisonSociale: true } },
                  },
                },
              },
              orderBy: { ordre: "asc" },
            },
            nonProportionalLines: {
              select: {
                id: true,
                ordre: true,
                priorite: true,
                pmd: true,
                portee: true,
                placements: {
                  select: {
                    reassureurId: true,
                    partPct: true,
                    reassureur: { select: { code: true, raisonSociale: true } },
                  },
                },
              },
              orderBy: { ordre: "asc" },
            },
            parameterVersions: {
              where: {
                dateDebut: { lte: lossDate ?? new Date() },
                dateFin: { gte: lossDate ?? new Date() },
              },
              select: { id: true, version: true, seuilNotification: true },
              take: 1,
              orderBy: { version: "desc" },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    if (!lossDate) return affaires;
    return affaires.filter((affaire) => {
      const period =
        affaire.type === "FACULTATIVE"
          ? affaire.facultativeData
          : affaire.traiteData;
      return (
        period &&
        lossDate >= period.dateEffet &&
        lossDate <= period.dateEcheance
      );
    });
  }

  async findOne(id: string) {
    const s = await this.prisma.sinistre.findUnique({
      where: { id },
      include: {
        affaire: {
          include: {
            cedante: true,
            reassureurs: { include: { reassureur: true } },
            traiteData: {
              include: {
                nonProportionalLines: {
                  select: { id: true, ordre: true, priorite: true, pmd: true, portee: true },
                },
              },
            },
            facultativeData: {
              include: {
                nonProportionalLines: {
                  select: { id: true, ordre: true, priorite: true, pmd: true, portee: true },
                },
              },
            },
          },
        },
        section: {
          select: {
            id: true,
            libelle: true,
            formeCouverture: true,
            branche: true,
            anneeSouscription: true,
          },
        },
        events: { orderBy: { date: "asc" } },
        cashCalls: true,
        recoveries: {
          include: {
            reassureur: { select: { id: true, code: true, raisonSociale: true } },
          },
          orderBy: { createdAt: "asc" },
        },
        participations: {
          include: {
            reassureur: { select: { code: true, raisonSociale: true } },
          },
        },
        saps: true,
        payments: {
          orderBy: { datePaiement: "asc" },
          include: {
            participations: {
              include: { reassureur: { select: { code: true } } },
              orderBy: { reassureurId: "asc" },
            },
          },
        },
        journalEntries: {
          where: { type: "SAP_RECONSTITUTION" },
          orderBy: { createdAt: "desc" },
        },
        documents: { include: { document: true } },
        auditRecords: { orderBy: { createdAt: "desc" }, take: 10 },
        reserveSnapshots: {
          orderBy: { exercice: "desc" },
        },
      },
    });
    if (!s) throw new NotFoundException("Sinistre introuvable");
    return s;
  }

  async create(dto: CreateSinistreDto, userId: string) {
    if (!dto.numerPolice?.trim() || !dto.numeroSinistreCedante?.trim()) {
      throw new BadRequestException(
        "Le numéro de police et le numéro de sinistre de la cédante sont obligatoires",
      );
    }
    if (Number(dto.partReassureurs ?? 0) !== 0) {
      throw new BadRequestException(
        "La part des réassureurs est calculée à partir des participations et des règlements enregistrés",
      );
    }
    const affaire = await this.prisma.affaire.findUnique({
      where: { id: dto.affaireId },
      include: {
        reassureurs: { include: { reassureur: true } },
        facultativeData: {
          include: { nonProportionalLines: { include: { placements: true } } },
        },
        traiteData: {
          include: {
            sections: {
              include: { placements: true },
              orderBy: { ordre: "asc" },
            },
            nonProportionalLines: { include: { placements: true } },
          },
        },
      },
    });
    if (!affaire || !affaire.isActive)
      throw new NotFoundException("Affaire introuvable");
    if (affaire.statut !== "PLACEMENT_REALISE") {
      throw new BadRequestException(
        "Impossible d'enregistrer un sinistre sur une affaire non placée",
      );
    }
    const coverage =
      affaire.type === "FACULTATIVE"
        ? await this.prisma.facultativeAffaire.findUnique({
            where: { affaireId: affaire.id },
            select: { dateEffet: true, dateEcheance: true },
          })
        : await this.prisma.traiteAffaire.findUnique({
            where: { affaireId: affaire.id },
            select: { dateEffet: true, dateEcheance: true },
          });
    const lossDate = new Date(dto.dateSurvenance);
    const requestedCoverageStart = dto.periodeCouvertureDebut
      ? new Date(dto.periodeCouvertureDebut)
      : coverage?.dateEffet;
    const requestedCoverageEnd = dto.periodeCouvertureFin
      ? new Date(dto.periodeCouvertureFin)
      : coverage?.dateEcheance;
    if (
      requestedCoverageStart &&
      requestedCoverageEnd &&
      (requestedCoverageStart > requestedCoverageEnd ||
        (coverage &&
          (requestedCoverageStart < coverage.dateEffet ||
            requestedCoverageEnd > coverage.dateEcheance)) ||
        lossDate < requestedCoverageStart ||
        lossDate > requestedCoverageEnd)
    ) {
      throw new BadRequestException(
        "La période de couverture doit être valide, comprise dans celle de l’affaire et inclure la date de survenance",
      );
    }
    const nonProportionalLines =
      affaire.facultativeData?.nonProportionalLines ??
      affaire.traiteData?.nonProportionalLines ??
      [];
    if (
      affaire.type !== "FACULTATIVE" &&
      dto.sectionId == null &&
      affaire.traiteData &&
      affaire.traiteData.sections.length > 0
    ) {
      throw new BadRequestException(
        "Une section de traité est obligatoire pour ce sinistre proportionnel",
      );
    }
    let section: {
      id: string;
      anneeSouscription: number;
      placements: Array<{ reassureurId: string; partPct: Prisma.Decimal }>;
    } | null = null;
    if (dto.sectionId) {
      section =
        affaire.traiteData?.sections.find(
          (candidate) => candidate.id === dto.sectionId,
        ) ?? null;
      if (!section) {
        throw new BadRequestException(
          "La section choisie n’appartient pas à ce traité",
        );
      }
      if (
        dto.anneeSouscription !== undefined &&
        dto.anneeSouscription !== section.anneeSouscription
      ) {
        throw new BadRequestException(
          "L’année de souscription doit correspondre à la section choisie",
        );
      }
    }
    const hasXolPlacements = nonProportionalLines.some(
      (line) => line.placements.length > 0,
    );
    const isTreatyProportional =
      affaire.type !== "FACULTATIVE" &&
      affaire.traiteData?.reassuranceType === "PROPORTIONNEL";
    const proportionalPlacements = isTreatyProportional
      ? resolveEffectiveTreatyPlacements(
          section?.placements,
          affaire.reassureurs,
        )
      : affaire.reassureurs;
    if (
      isTreatyProportional &&
      !hasXolPlacements &&
      proportionalPlacements.length === 0
    ) {
      throw new BadRequestException(
        "Aucun placement proportionnel effectif n’est défini pour cette section ou cette affaire",
      );
    }
    const participationRows = hasXolPlacements
      ? nonProportionalLines.flatMap((line) =>
          line.placements.map((placement) => ({
            reassureurId: placement.reassureurId,
            layerId: line.id,
            partPct: placement.partPct,
            montantPart: 0,
          })),
        )
      : proportionalPlacements.map((reassureur) => ({
          reassureurId: reassureur.reassureurId,
          partPct: reassureur.partPct,
          montantPart: 0,
        }));
    const xolTermsSnapshot = hasXolPlacements
      ? {
          layers: nonProportionalLines.map((line) => ({
            layerId: line.id,
            priority: String(line.priorite),
            limit: String(line.portee),
          })),
          createdAt: new Date().toISOString(),
        }
      : null;

    const numero = await this.sequence.next("SINISTRE");
    const currentExercise = new Date().getUTCFullYear();
    const created = await this.prisma.$transaction(async (tx) => {
      const sinistre = await tx.sinistre.create({
        data: {
          numero,
          affaireId: dto.affaireId,
          sectionId: section?.id,
          anneeSouscription:
            dto.anneeSouscription ?? section?.anneeSouscription,
          statut: SinistreStatut.DECLARE,
          numeroPolice: dto.numerPolice,
          numeroSinistreCedante: dto.numeroSinistreCedante,
          periodeCouvertureDebut: dto.periodeCouvertureDebut
            ? new Date(dto.periodeCouvertureDebut)
            : coverage?.dateEffet,
          periodeCouvertureFin: dto.periodeCouvertureFin
            ? new Date(dto.periodeCouvertureFin)
            : coverage?.dateEcheance,
          dateSurvenance: new Date(dto.dateSurvenance),
          reglementExerciceN: 0,
          cumulReglementAnterieurs: 0,
          cumulReglementAnterieursInitial: dto.cumulReglementAnterieurs ?? 0,
          cumulReglementAnterieursJusquaExercice: currentExercise - 1,
          reserves: dto.reserves,
          partReassureurs: 0,
          appelAuComptant: dto.appelAuComptant ?? false,
          description: dto.description,
          cause: dto.cause,
          lieu: dto.lieu,
          sourceDeclaration: dto.sourceDeclaration ?? SinistreSource.CEDANTE,
          xolTermsSnapshot,
        },
        include: { affaire: { include: { cedante: true } } },
      });

      if (participationRows.length > 0) {
        await tx.sinistreParticipation.createMany({
          data: participationRows.map((row) => ({
            ...row,
            sinistreId: sinistre.id,
          })),
        });
      }

      let initialPaymentId: string | undefined;
      if (Number(dto.reglementExerciceN ?? 0) > 0) {
        const initialPayment = await tx.sinistrePayment.create({
          data: {
            sinistreId: sinistre.id,
            datePaiement: new Date(),
            exercice: currentExercise,
            montant100: dto.reglementExerciceN!,
            notes: "Règlement initial déclaré à la création du sinistre",
            createdByUserId: userId,
          },
        });
        initialPaymentId = initialPayment.id;
        await tx.sinistreEvent.create({
          data: {
            sinistreId: sinistre.id,
            actorId: userId,
            actorLabel: "Direction Réassurance",
            type: SinistreEventType.MISE_A_JOUR,
            action: `Règlement de l'exercice ${currentExercise} saisi à la déclaration`,
            note: String(dto.reglementExerciceN),
          },
        });
        await tx.sinistreAudit.create({
          data: {
            sinistreId: sinistre.id,
            action: "INITIAL_PAYMENT_CREATED",
            before: null,
            after: {
              paymentId: initialPayment.id,
              exercice: currentExercise,
              montant100: String(dto.reglementExerciceN),
            },
            userId,
          },
        });
      }

      if (dto.sap !== undefined) {
        const dateArrete = new Date(Date.UTC(currentExercise, 11, 31));
        await tx.sinistreReserveSnapshot.create({
          data: {
            sinistreId: sinistre.id,
            exercice: currentExercise,
            dateArrete,
            reserves: dto.reserves ?? 0,
          },
        });
        await tx.sinistreSap.create({
          data: {
            sinistreId: sinistre.id,
            exercice: currentExercise,
            dateArrete,
            reserves: dto.reserves ?? 0,
            sap: dto.sap,
            declaredAt: new Date(),
          },
        });
      }
      await this.recalculatePaymentTotals(tx, sinistre.id, initialPaymentId);

      await tx.sinistreEvent.create({
        data: {
          sinistreId: sinistre.id,
          actorId: userId,
          actorLabel: "Direction Réassurance",
          type: SinistreEventType.DECLARATION_RECUE,
          action:
            (dto.sourceDeclaration ?? SinistreSource.CEDANTE) ===
            SinistreSource.CLIENT
              ? "Déclaration reçue client"
              : "Déclaration reçue cédante",
          note: `Sinistre déclaré le ${new Date().toLocaleDateString("fr-TN")}`,
        },
      });

      await tx.sinistreAudit.create({
        data: {
          sinistreId: sinistre.id,
          action: "CREATED",
          after: {
            numero,
            statut: SinistreStatut.DECLARE,
            sourceDeclaration: dto.sourceDeclaration ?? SinistreSource.CEDANTE,
            exerciceInitial: currentExercise,
            reglementExerciceN: String(dto.reglementExerciceN ?? 0),
            cumulReglementAnterieursInitial: String(dto.cumulReglementAnterieurs ?? 0),
            sapInitial: dto.sap === undefined ? null : String(dto.sap),
          },
          userId,
        },
      });

      await tx.workflowTask.create({
        data: {
          type: "VERIFIER_REGLEMENT_CEDANTE",
          statut: "EN_ATTENTE",
          affaireId: dto.affaireId,
          sinistreId: sinistre.id,
          description: `Vérifier le règlement de la cédante pour le sinistre ${numero}`,
          createdById: userId,
        },
      });

      return sinistre;
    });
    return this.findOne(created.id);
  }

  async update(id: string, dto: UpdateSinistreDto, userId: string) {
    if (
      dto.reglementExerciceN !== undefined ||
      dto.cumulReglementAnterieurs !== undefined ||
      dto.partReassureurs !== undefined
    ) {
      throw new BadRequestException(
        "Les règlements et leurs parts doivent être modifiés dans l’onglet Règlements",
      );
    }
    const data: Prisma.SinistreUpdateManyMutationInput = {
      ...(dto.reserves !== undefined && { reserves: dto.reserves }),
      ...(dto.periodeCouvertureDebut !== undefined && {
        periodeCouvertureDebut: new Date(dto.periodeCouvertureDebut),
      }),
      ...(dto.periodeCouvertureFin !== undefined && {
        periodeCouvertureFin: new Date(dto.periodeCouvertureFin),
      }),
      ...(dto.numerPolice !== undefined && { numeroPolice: dto.numerPolice }),
      ...(dto.numeroSinistreCedante !== undefined && {
        numeroSinistreCedante: dto.numeroSinistreCedante,
      }),
      ...(dto.recoveryMethod !== undefined && {
        recoveryMethod: dto.recoveryMethod,
      }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.cause !== undefined && { cause: dto.cause }),
      ...(dto.lieu !== undefined && { lieu: dto.lieu }),
    };

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "Sinistre" WHERE "id" = ${id} FOR NO KEY UPDATE
      `;
      const current = await tx.sinistre.findUniqueOrThrow({
        where: { id },
        select: {
          statut: true,
          reserves: true,
          partReassureurs: true,
          periodeCouvertureDebut: true,
          periodeCouvertureFin: true,
          numeroPolice: true,
          numeroSinistreCedante: true,
          recoveryMethod: true,
          description: true,
          cause: true,
          lieu: true,
        },
      });
      if (
        current.statut === SinistreStatut.CLOS ||
        current.statut === SinistreStatut.REJETE
      ) {
        throw new BadRequestException(
          "Impossible de modifier un sinistre clos ou rejeté",
        );
      }

      const toSnapshot = (claim: typeof current) => ({
        statut: claim.statut,
        reserves: claim.reserves?.toString() ?? null,
        partReassureurs: claim.partReassureurs?.toString() ?? null,
        periodeCouvertureDebut:
          claim.periodeCouvertureDebut?.toISOString() ?? null,
        periodeCouvertureFin: claim.periodeCouvertureFin?.toISOString() ?? null,
        numeroPolice: claim.numeroPolice,
        numeroSinistreCedante: claim.numeroSinistreCedante,
        recoveryMethod: claim.recoveryMethod,
        description: claim.description,
        cause: claim.cause,
        lieu: claim.lieu,
      });
      const before = toSnapshot(current);
      const changed = await tx.sinistre.updateMany({
        where: { id, statut: current.statut },
        data,
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          "Sinistre state changed before the update; reload and retry.",
        );
      }

      const updated = await tx.sinistre.findUniqueOrThrow({
        where: { id },
        select: {
          statut: true,
          reserves: true,
          partReassureurs: true,
          periodeCouvertureDebut: true,
          periodeCouvertureFin: true,
          numeroPolice: true,
          numeroSinistreCedante: true,
          recoveryMethod: true,
          description: true,
          cause: true,
          lieu: true,
        },
      });
      await tx.sinistreEvent.create({
        data: {
          sinistreId: id,
          actorId: userId,
          actorLabel: "Direction Réassurance",
          type: SinistreEventType.MISE_A_JOUR,
          action: "Dossier mis à jour",
        },
      });
      await tx.sinistreAudit.create({
        data: {
          sinistreId: id,
          action: "UPDATED",
          before,
          after: toSnapshot(updated),
          userId,
        },
      });
      return updated;
    });
  }

  async adjustSap(id: string, dto: AdjustSapDto, userId: string) {
    const s = await this.findOne(id);
    const exercice = dto.exercice ?? new Date().getUTCFullYear();
    const existingSap = s.saps.find((sap) => sap.exercice === exercice);
    const dateArrete = new Date(Date.UTC(exercice, 11, 31));
    const reserveSnapshot = s.reserveSnapshots?.find(
      (snapshot) => snapshot.exercice === exercice,
    );
    const reserves =
      dto.exercice === undefined
        ? Number(s.reserves ?? 0)
        : reserveSnapshot
          ? Number(reserveSnapshot.reserves)
          : (() => {
              throw new BadRequestException(
                `Aucun snapshot de réserves n’est disponible pour l’exercice ${exercice}`,
              );
            })();
    const operations: Prisma.PrismaPromise<unknown>[] = [
      this.prisma.sinistreSap.upsert({
        where: { sinistreId_exercice: { sinistreId: id, exercice } },
        update: { sap: dto.sap, reserves, dateArrete, declaredAt: new Date() },
        create: {
          sinistreId: id,
          exercice,
          dateArrete,
          reserves,
          sap: dto.sap,
          declaredAt: new Date(),
        },
      }),
      this.prisma.sinistreEvent.create({
        data: {
          sinistreId: id,
          actorId: userId,
          actorLabel: "SERVICE_IRDS",
          type: SinistreEventType.SAP_DECLARE,
          action: `SAP ajusté: ${dto.sap} ${s.affaire.currency}`,
          note: dto.note,
        },
      }),
      this.prisma.sinistreAudit.create({
        data: {
          sinistreId: id,
          action: "SAP_ADJUSTED",
          before: {
            sap: existingSap ? Number(existingSap.sap) : null,
            reserves: existingSap ? Number(existingSap.reserves) : null,
            exercice,
          },
          after: { sap: dto.sap, reserves, exercice },
          userId,
        },
      }),
    ];
    if (dto.exercice !== undefined) {
      operations.unshift(
        this.prisma.sinistreReserveSnapshot.upsert({
          where: { sinistreId_exercice: { sinistreId: id, exercice } },
          update: { reserves, dateArrete },
          create: { sinistreId: id, exercice, dateArrete, reserves },
        }),
      );
    }
    await this.prisma.$transaction(operations);
    return this.findOne(id);
  }

  // ── Workflow delegation ──────────────────────────────────────────
  verifyCedanteSettlement(id: string, userId: string, note?: string) {
    return this.validation.verifyCedanteSettlement(id, userId, note);
  }

  submitForValidation(id: string, userId: string, note?: string) {
    return this.validation.submitForValidation(id, userId, note);
  }

  approve(id: string, userId: string, note?: string) {
    return this.validation.approve(id, userId, note);
  }

  reject(id: string, userId: string, motif: string) {
    return this.validation.reject(id, userId, motif);
  }

  declareToReassureurs(id: string, userId: string, note?: string) {
    return this.notificationSvc.declareToReassureurs(id, userId, note);
  }

  markInRecovery(id: string, userId: string, note?: string) {
    return this.notificationSvc.markInRecovery(id, userId, note);
  }

  comptabilize(id: string, userId: string, note?: string) {
    return this.notificationSvc.comptabilize(id, userId, note);
  }

  finalizeRecovery(id: string, userId: string, note?: string) {
    return this.notificationSvc.finalizeRecovery(id, userId, note);
  }

  close(id: string, userId: string, note?: string) {
    return this.notificationSvc.close(id, userId, note);
  }

  triggerCashCall(id: string, dto: CreateCashCallDto, userId: string) {
    return this.cashCallSvc.trigger(id, dto, userId);
  }

  advanceCashCall(
    sinistreId: string,
    cashCallId: string,
    statut: CashCallStatut,
    userId: string,
    note?: string,
  ) {
    return this.cashCallSvc.advanceStatut(
      sinistreId,
      cashCallId,
      statut,
      userId,
      note,
    );
  }

  recordCashCallPayment(
    sinistreId: string,
    cashCallId: string,
    montantRecu: number,
    userId: string,
    encaissementId?: string,
  ) {
    return this.cashCallSvc.recordPayment(
      sinistreId,
      cashCallId,
      montantRecu,
      userId,
      encaissementId,
    );
  }

  getEvents(sinistreId: string) {
    return this.prisma.sinistreEvent.findMany({
      where: { sinistreId },
      include: { actor: { select: { nom: true, prenom: true, role: true } } },
      orderBy: { date: "asc" },
    });
  }
}
