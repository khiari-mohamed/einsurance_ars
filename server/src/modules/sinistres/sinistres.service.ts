import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { SinistreStatut } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';
import { SinistreValidationService } from './sinistre-validation.service';
import { SinistreNotificationService } from './sinistre-notification.service';
import { CashCallService } from './cash-call.service';
import { CreateSinistreDto } from './dto/create-sinistre.dto';
import { UpdateSinistreDto } from './dto/update-sinistre.dto';
import { CreateCashCallDto } from './dto/cash-call.dto';
import { AdjustSapDto } from './dto/adjust-sap.dto';
import { CreateSinistrePaymentDto, UpdateSinistrePaymentDto } from './dto/sinistre-payment.dto';
import { CashCallStatut } from '@prisma/client';

@Injectable()
export class SinistresService {
  constructor(
    private prisma: PrismaService,
    private sequence: SequenceService,
    private validation: SinistreValidationService,
    private notificationSvc: SinistreNotificationService,
    private cashCallSvc: CashCallService,
  ) {}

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
          affaire: { include: { cedante: { select: { code: true, raisonSociale: true } } } },
          cashCall: true,
          participations: true,
          payments: { orderBy: { datePaiement: 'asc' } },
          events: { orderBy: { date: 'desc' }, take: 1 },
        },
        skip, take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.sinistre.count({ where }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async listPayments(sinistreId: string) {
    await this.findOne(sinistreId);
    return this.prisma.sinistrePayment.findMany({ where: { sinistreId }, orderBy: { datePaiement: 'asc' } });
  }

  private async recalculatePaymentTotals(tx: any, sinistreId: string) {
    const payments = await tx.sinistrePayment.findMany({ where: { sinistreId } });
    const currentYear = new Date().getFullYear();
    const current = payments.filter((p: any) => p.exercice === currentYear)
      .reduce((sum: number, p: any) => sum + Number(p.montant100), 0);
    const prior = payments.filter((p: any) => p.exercice !== currentYear)
      .reduce((sum: number, p: any) => sum + Number(p.montant100), 0);
    const sinistre = await tx.sinistre.findUnique({
      where: { id: sinistreId },
      include: { affaire: { include: { reassureurs: true } } },
    });
    if (!sinistre) throw new NotFoundException('Sinistre introuvable');
    const total = current + prior;
    const totalPart = sinistre.affaire.reassureurs.reduce((sum: number, r: any) => sum + Number(r.partPct), 0);
    await tx.sinistre.update({
      where: { id: sinistreId },
      data: {
        reglementExerciceN: current,
        cumulReglementAnterieurs: prior,
        partReassureurs: total * totalPart / 100,
      },
    });
    for (const participation of await tx.sinistreParticipation.findMany({ where: { sinistreId } })) {
      await tx.sinistreParticipation.update({
        where: { id: participation.id },
        data: { montantPart: total * Number(participation.partPct) / 100 },
      });
    }
  }

  async addPayment(sinistreId: string, dto: CreateSinistrePaymentDto, userId: string) {
    const sinistre = await this.findOne(sinistreId);
    if (sinistre.statut === SinistreStatut.CLOS || sinistre.statut === SinistreStatut.REJETE) {
      throw new BadRequestException('Impossible de modifier un sinistre clos ou rejeté');
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const payment = await tx.sinistrePayment.create({
        data: { sinistreId, datePaiement: new Date(dto.datePaiement), montant100: dto.montant100, exercice: dto.exercice, notes: dto.notes },
      });
      await this.recalculatePaymentTotals(tx, sinistreId);
      return payment;
    });
    await this.prisma.sinistreEvent.create({ data: { sinistreId, actorId: userId, actorLabel: 'Direction Réassurance', action: 'Règlement ajouté', note: `${dto.montant100} en ${dto.exercice}` } });
    return result;
  }

  async updatePayment(sinistreId: string, paymentId: string, dto: UpdateSinistrePaymentDto, userId: string) {
    const sinistre = await this.findOne(sinistreId);
    if (sinistre.statut === SinistreStatut.CLOS || sinistre.statut === SinistreStatut.REJETE) throw new BadRequestException('Impossible de modifier un sinistre clos ou rejeté');
    const payment = await this.prisma.sinistrePayment.findFirst({ where: { id: paymentId, sinistreId } });
    if (!payment) throw new NotFoundException('Règlement introuvable');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.sinistrePayment.update({ where: { id: paymentId }, data: {
        ...(dto.datePaiement !== undefined && { datePaiement: new Date(dto.datePaiement) }),
        ...(dto.montant100 !== undefined && { montant100: dto.montant100 }),
        ...(dto.exercice !== undefined && { exercice: dto.exercice }),
        ...(dto.notes !== undefined && { notes: dto.notes }),
      }});
      await this.recalculatePaymentTotals(tx, sinistreId);
      return updated;
    });
  }

  async deletePayment(sinistreId: string, paymentId: string, userId: string) {
    const sinistre = await this.findOne(sinistreId);
    if (sinistre.statut === SinistreStatut.CLOS || sinistre.statut === SinistreStatut.REJETE) throw new BadRequestException('Impossible de modifier un sinistre clos ou rejeté');
    const payment = await this.prisma.sinistrePayment.findFirst({ where: { id: paymentId, sinistreId } });
    if (!payment) throw new NotFoundException('Règlement introuvable');
    await this.prisma.$transaction(async (tx) => {
      await tx.sinistrePayment.delete({ where: { id: paymentId } });
      await this.recalculatePaymentTotals(tx, sinistreId);
    });
    await this.prisma.sinistreEvent.create({ data: { sinistreId, actorId: userId, actorLabel: 'Direction Réassurance', action: 'Règlement supprimé' } });
    return { success: true };
  }

  async findEligibleAffaires(search?: string, dateSurvenance?: string) {
    const lossDate = dateSurvenance ? new Date(dateSurvenance) : undefined;
    if (lossDate && Number.isNaN(lossDate.getTime())) throw new BadRequestException('Date de survenance invalide');
    const affaires = await this.prisma.affaire.findMany({
      where: {
        isActive: true,
        statut: 'PLACEMENT_REALISE',
        ...(search && {
          OR: [
            { numero: { contains: search, mode: 'insensitive' } },
            { nom: { contains: search, mode: 'insensitive' } },
            { cedante: { raisonSociale: { contains: search, mode: 'insensitive' } } },
            { facultativeData: { assure: { raisonSociale: { contains: search, mode: 'insensitive' } } } },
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
            reassureur: { select: { id: true, code: true, raisonSociale: true } },
          },
        },
        facultativeData: {
          select: { numeroPoliceCedante: true, dateEffet: true, dateEcheance: true, branche: true, produit: true, garantie: true, assure: { select: { raisonSociale: true } } },
        },
        traiteData: {
          select: { dateEffet: true, dateEcheance: true, branche: true, referenceTraite: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!lossDate) return affaires;
    return affaires.filter((affaire) => {
      const period = affaire.type === 'FACULTATIVE' ? affaire.facultativeData : affaire.traiteData;
      return period && lossDate >= period.dateEffet && lossDate <= period.dateEcheance;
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
            traiteData: true,
            facultativeData: true,
          },
        },
        events: { orderBy: { date: 'asc' } },
        cashCall: true,
        participations: true,
        payments: { orderBy: { datePaiement: 'asc' } },
        journalEntries: { orderBy: { createdAt: 'desc' }, take: 5 },
        documents: { include: { document: true } },
        auditRecords: { orderBy: { createdAt: 'desc' }, take: 10 },
      },
    });
    if (!s) throw new NotFoundException('Sinistre introuvable');
    return s;
  }

  async create(dto: CreateSinistreDto, userId: string) {
    const affaire = await this.prisma.affaire.findUnique({
      where: { id: dto.affaireId },
      include: { reassureurs: { include: { reassureur: true } } },
    });
    if (!affaire || !affaire.isActive) throw new NotFoundException('Affaire introuvable');
    if (affaire.statut !== 'PLACEMENT_REALISE') {
      throw new BadRequestException('Impossible d\'enregistrer un sinistre sur une affaire non placée');
    }
    const coverage = affaire.type === 'FACULTATIVE'
      ? await this.prisma.facultativeAffaire.findUnique({ where: { affaireId: affaire.id }, select: { dateEffet: true, dateEcheance: true } })
      : await this.prisma.traiteAffaire.findUnique({ where: { affaireId: affaire.id }, select: { dateEffet: true, dateEcheance: true } });
    const lossDate = new Date(dto.dateSurvenance);
    if (coverage && (lossDate < coverage.dateEffet || lossDate > coverage.dateEcheance)) {
      throw new BadRequestException('La date du sinistre doit être comprise dans la période de couverture');
    }

    const numero = await this.sequence.next('SINISTRE');
    const paid100 = Number(dto.reglementExerciceN ?? 0) + Number(dto.cumulReglementAnterieurs ?? 0);
    const totalParts = affaire.reassureurs.reduce((sum, item) => sum + Number(item.partPct), 0);
    const derivedReinsurersShare = paid100 * (totalParts / 100);

    const sinistre = await this.prisma.sinistre.create({
      data: {
        numero,
        affaireId: dto.affaireId,
        statut: SinistreStatut.DECLARE,
        numerPolice: dto.numerPolice,
        numeroSinistreCedante: dto.numeroSinistreCedante,
        periodeCouverture: dto.periodeCouverture,
        dateSurvenance: new Date(dto.dateSurvenance),
        reglementExerciceN: dto.reglementExerciceN,
        cumulReglementAnterieurs: dto.cumulReglementAnterieurs,
        reserves: dto.reserves,
        partReassureurs: dto.partReassureurs ?? derivedReinsurersShare,
        appelAuComptant: dto.appelAuComptant ?? false,
        description: dto.description,
        cause: dto.cause,
        lieu: dto.lieu,
      },
      include: { affaire: { include: { cedante: true } } },
    });

    const total = Number(dto.partReassureurs ?? derivedReinsurersShare);
    if (affaire.reassureurs.length > 0) {
      await this.prisma.sinistreParticipation.createMany({
        data: affaire.reassureurs.map((reassureur) => ({
          sinistreId: sinistre.id,
          reassureurCode: reassureur.reassureur.code,
          partPct: reassureur.partPct,
          montantPart: Math.round(total * Number(reassureur.partPct) / 100 * 1000) / 1000,
        })),
      });
    }

    await this.prisma.sinistreEvent.create({
      data: {
        sinistreId: sinistre.id,
        actorId: userId,
        actorLabel: 'Direction Réassurance',
        action: 'Déclaration reçue cédante',
        note: `Sinistre déclaré le ${new Date().toLocaleDateString('fr-TN')}`,
      },
    });

    await this.prisma.sinistreAudit.create({
      data: {
        sinistreId: sinistre.id,
        action: 'CREATED',
        after: { numero, statut: SinistreStatut.DECLARE },
        userId,
      },
    });
    await this.checkNotificationThreshold(sinistre.id, 0, userId);

    return sinistre;
  }

  async update(id: string, dto: UpdateSinistreDto, userId: string) {
    const s = await this.findOne(id);
    if (s.statut === SinistreStatut.CLOS || s.statut === SinistreStatut.REJETE) {
      throw new BadRequestException('Impossible de modifier un sinistre clos ou rejeté');
    }
    const previousTotal =
      Number(s.reglementExerciceN ?? 0) + Number(s.cumulReglementAnterieurs ?? 0) + Number(s.reserves ?? 0);

    const before = { reserves: s.reserves, partReassureurs: s.partReassureurs };
    const updated = await this.prisma.sinistre.update({
      where: { id },
      data: {
        ...(dto.reglementExerciceN !== undefined && { reglementExerciceN: dto.reglementExerciceN }),
        ...(dto.cumulReglementAnterieurs !== undefined && { cumulReglementAnterieurs: dto.cumulReglementAnterieurs }),
        ...(dto.reserves !== undefined && { reserves: dto.reserves }),
        ...(dto.partReassureurs !== undefined && { partReassureurs: dto.partReassureurs }),
        ...(dto.periodeCouverture !== undefined && { periodeCouverture: dto.periodeCouverture }),
        ...(dto.numerPolice !== undefined && { numerPolice: dto.numerPolice }),
        ...(dto.numeroSinistreCedante !== undefined && { numeroSinistreCedante: dto.numeroSinistreCedante }),
        ...(dto.recoveryMethod !== undefined && { recoveryMethod: dto.recoveryMethod }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.cause !== undefined && { cause: dto.cause }),
        ...(dto.lieu !== undefined && { lieu: dto.lieu }),
      },
    });

    await Promise.all([
      this.prisma.sinistreEvent.create({
        data: {
          sinistreId: id, actorId: userId,
          actorLabel: 'Direction Réassurance',
          action: 'Dossier mis à jour',
        },
      }),
      this.prisma.sinistreAudit.create({
        data: { sinistreId: id, action: 'UPDATED', before, after: dto as any, userId },
      }),
    ]);
    if (dto.reglementExerciceN !== undefined || dto.cumulReglementAnterieurs !== undefined || dto.reserves !== undefined) {
      await this.checkNotificationThreshold(id, previousTotal, userId);
    }

    return updated;
  }

  async adjustSap(id: string, dto: AdjustSapDto, userId: string) {
    const s = await this.findOne(id);
    const before = { sap: s.sap };
    await this.prisma.$transaction([
      this.prisma.sinistre.update({ where: { id }, data: { sap: dto.sap } }),
      this.prisma.sinistreEvent.create({
        data: {
          sinistreId: id, actorId: userId,
          actorLabel: 'SERVICE_IRDS',
          action: `SAP ajusté: ${dto.sap} TND`,
          note: dto.note,
        },
      }),
      this.prisma.sinistreAudit.create({
        data: { sinistreId: id, action: 'SAP_ADJUSTED', before, after: { sap: dto.sap }, userId },
      }),
    ]);
    return this.findOne(id);
  }

  // ── Workflow delegation ──────────────────────────────────────────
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

  close(id: string, userId: string, note?: string) {
    return this.notificationSvc.close(id, userId, note);
  }

  triggerCashCall(id: string, dto: CreateCashCallDto, userId: string) {
    return this.cashCallSvc.trigger(id, dto, userId);
  }

  advanceCashCall(id: string, statut: CashCallStatut, userId: string, note?: string) {
    return this.cashCallSvc.advanceStatut(id, statut, userId, note);
  }

  recordCashCallPayment(id: string, montantRecu: number, userId: string) {
    return this.cashCallSvc.recordPayment(id, montantRecu, userId);
  }

  getEvents(sinistreId: string) {
    return this.prisma.sinistreEvent.findMany({
      where: { sinistreId },
      include: { actor: { select: { nom: true, prenom: true, role: true } } },
      orderBy: { date: 'asc' },
    });
  }
  private async checkNotificationThreshold(sinistreId: string, previousTotal: number, userId?: string): Promise<void> {
    const sinistre = await this.prisma.sinistre.findUniqueOrThrow({
      where: { id: sinistreId },
      include: { affaire: { include: { traiteData: true } } },
    });

    if (sinistre.affaire.type !== 'TRAITE' || !sinistre.affaire.traiteData) return;
    if (sinistre.affaire.traiteData.reassuranceType !== 'PROPORTIONNEL') return;

    const seuil = sinistre.affaire.traiteData.seuilNotification;
    if (seuil === null || Number(seuil) <= 0) return;

    const threshold = Number(seuil);
    const currentTotal =
      Number(sinistre.reglementExerciceN ?? 0) +
      Number(sinistre.cumulReglementAnterieurs ?? 0) +
      Number(sinistre.reserves ?? 0);

    const crossedUpward = previousTotal < threshold && currentTotal >= threshold;
    if (!crossedUpward) return;

    const existingOpenTask = await this.prisma.workflowTask.findFirst({
      where: {
        type: 'AVIS_SINISTRE_REASSUREUR',
        affaireId: sinistre.affaireId,
        description: { contains: sinistre.numero },
        statut: { in: ['EN_ATTENTE', 'EN_COURS'] },
      },
    });
    if (existingOpenTask) return;

    await this.prisma.workflowTask.create({
      data: {
        type: 'AVIS_SINISTRE_REASSUREUR',
        affaireId: sinistre.affaireId,
        createdById: userId,
        description:
          `Sinistre ${sinistre.numero} — montant total (${currentTotal.toFixed(3)} ${sinistre.affaire.currency}) ` +
          `a dépassé le seuil de notification (${threshold.toFixed(3)} ${sinistre.affaire.currency}). ` +
          `Avis obligatoire aux réassureurs proportionnels.`,
        dueDate: new Date(),
      },
    });
  }
}