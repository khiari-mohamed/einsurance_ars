import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { SituationSoldeDirection, WorkflowTaskStatut } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';
import { NotificationService } from '../../shared/services/notification.service';
import { CreateSituationDto } from './dto/create-situation.dto';
import { millimesToString, sumMillimes, toMillimes } from '../../utils/money.util';

@Injectable()
export class SituationService {
  constructor(
    private prisma: PrismaService,
    private sequence: SequenceService,
    private notification: NotificationService,
  ) {}

  async findAll(cedanteId?: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const where: any = {};
    if (cedanteId) where.cedanteId = cedanteId;
    const [data, total] = await Promise.all([
      this.prisma.situation.findMany({
        where,
        include: {
          cedante: { select: { code: true, raisonSociale: true } },
          traite: { select: { referenceTraite: true, periodicite: true } },
          lines: { include: { affaire: { select: { numero: true, type: true } } } },
          _count: { select: { settlements: true, bordereaux: true } },
        },
        skip, take: limit, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.situation.count({ where }),
    ]);
    return { data, total, page, limit };
  }

  async findOne(id: string) {
    const s = await this.prisma.situation.findUnique({
      where: { id },
      include: {
        cedante: true,
        traite: { include: { accountRubriques: true } },
        lines: { include: { affaire: { select: { numero: true, type: true } } } },
        settlements: true,
        bordereaux: true,
        workflowTasks: { where: { statut: 'EN_ATTENTE' } },
      },
    });
    if (!s) throw new NotFoundException('Situation introuvable');
    return s;
  }

  async create(dto: CreateSituationDto, userId: string) {
    if (dto.scope === 'REASSUREUR') {
      throw new BadRequestException('Situation réassureur non activée — décision ARS requise');
    }
    if (!dto.cedanteId) {
      throw new BadRequestException('cedanteId requis pour une situation cédante');
    }
    const dateDebut = new Date(dto.dateDebut);
    const dateFin = new Date(dto.dateFin);
    if (dateDebut >= dateFin) {
      throw new BadRequestException('La date de début doit être antérieure à la date de fin');
    }
    const situation = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Cedante" WHERE "id" = ${dto.cedanteId} FOR UPDATE`;
      const cedante = await tx.cedante.findUnique({ where: { id: dto.cedanteId } });
      if (!cedante) throw new NotFoundException('Cédante introuvable');

      // The ARS period convention currently uses inclusive shared boundaries:
      // dateDebut <= requested dateFin and dateFin >= requested dateDebut.
      // A shared boundary date is therefore an overlap.
      const overlapping = await tx.situation.findFirst({
        where: {
          cedanteId: dto.cedanteId,
          ...(dto.traiteId ? { traiteId: dto.traiteId } : {}),
          currency: dto.currency ?? 'TND',
          dateDebut: { lte: dateFin },
          dateFin: { gte: dateDebut },
        },
      });
      if (overlapping) {
        throw new BadRequestException(
          `Une situation existe déjà pour cette période (${overlapping.reference}, ${overlapping.dateDebut.toLocaleDateString('fr-FR')} → ${overlapping.dateFin.toLocaleDateString('fr-FR')})`,
        );
      }

      const reference = await this.sequence.next('SITUATION', tx);
      const whereClause: any = {
        cedanteId: dto.cedanteId,
        isActive: true,
        statut: 'PLACEMENT_REALISE',
        modePaiement: 'PAR_SITUATION',
      };
      if (dto.traiteId) {
        whereClause.traiteData = { is: { id: dto.traiteId } };
      }

      const affaires = await tx.affaire.findMany({
        where: whereClause,
        include: {
          facultativeData: true,
          traiteData: true,
          reassureurs: true,
          sinistres: {
            where: {
              dateSurvenance: { gte: dateDebut, lte: dateFin },
              statut: { in: ['VALIDE', 'DECLARE_REASSUREURS', 'EN_RECUPERATION', 'RECUPERE'] },
            },
          },
        },
      });
      if (affaires.length === 0) {
        throw new BadRequestException('Aucune affaire éligible pour cette situation (mode paiement: PAR_SITUATION)');
      }

      const situationCurrency = dto.currency ?? 'TND';
      const incompatibleCurrency = affaires.find((a) => a.currency !== situationCurrency);
      if (incompatibleCurrency) {
        throw new BadRequestException(
          `Affaire ${incompatibleCurrency.numero}: devise ${incompatibleCurrency.currency}, incompatible avec la situation ${situationCurrency}`,
        );
      }

      let totalDebit = 0n;
      let totalCredit = 0n;
      const lines = await Promise.all(affaires.map(async (a) => {
        if (a.facultativeData) {
          const existingFacLine = await tx.situationLine.findFirst({
            where: { affaireId: a.id },
            select: { id: true },
          });
          if (existingFacLine) {
            throw new BadRequestException(
              `Prime FAC ${a.numero}: inclusion répétée bloquée — la date/événement d’éligibilité ARS n’est pas confirmé`,
            );
          }
        }
        const debit = a.facultativeData
          ? toMillimes(a.facultativeData.primeCedee) - toMillimes(a.facultativeData.commissionCedante)
          : await (async () => {
              if (!a.traiteData) return 0n;
              const dueInstalments = await tx.pmdInstalment.findMany({
                where: {
                  traiteId: a.traiteData.id,
                  dateEcheance: { gte: dateDebut, lte: dateFin },
                  isPaid: false,
                },
              });
              return sumMillimes(dueInstalments.map((inst) => toMillimes(inst.montant)));
            })();
        const credit = sumMillimes(a.sinistres.map((sin) => toMillimes(sin.partReassureurs)));
        const solde = debit - credit;
        totalDebit += debit;
        totalCredit += credit;
        return {
          affaireId: a.id,
          debit: millimesToString(debit),
          credit: millimesToString(credit),
          solde: millimesToString(solde),
          description: a.numero,
        };
      }));

      const soldeNet = totalDebit - totalCredit;
      let soldeDirection: SituationSoldeDirection;
      if (soldeNet === 0n) soldeDirection = SituationSoldeDirection.EQUILIBRE;
      else if (soldeNet > 0n) soldeDirection = SituationSoldeDirection.CEDANTE_DOIT;
      else soldeDirection = SituationSoldeDirection.ARS_DOIT;
      const soldeNetText = millimesToString(soldeNet);

      const created = await tx.situation.create({
        data: {
          reference,
          cedanteId: dto.cedanteId,
          traiteId: dto.traiteId,
          dateDebut,
          dateFin,
          periodicite: dto.periodicite,
          currency: situationCurrency,
          totalDebit: millimesToString(totalDebit),
          totalCredit: millimesToString(totalCredit),
          soldeNet: soldeNetText,
          soldeDirection,
          createdByUserId: userId,
          lines: { create: lines },
        },
        include: {
          cedante: true,
          lines: { include: { affaire: { select: { numero: true } } } },
        },
      });

      await tx.workflowTask.create({
        data: {
          type: 'INTER_DEPARTEMENT_HANDOFF',
          statut: 'EN_ATTENTE',
          situationId: created.id,
          description: `Situation ${reference} compilée — solde ${soldeNet > 0n ? '+' : ''}${soldeNetText} TND (${soldeDirection}). Transmission à la DAF requise.`,
          createdById: userId,
        },
      });
      return created;
    });

    const cedante = await this.prisma.cedante.findUnique({ where: { id: dto.cedanteId }, select: { raisonSociale: true } });
    const soldeNetText = situation.soldeNet ?? '0.000';
    const soldeDirection = situation.soldeDirection;

    this.notification.notifyRole(
      'DAF',
      'SITUATION_COMPILEE',
      `Nouvelle situation: ${situation.reference}`,
      `La situation ${situation.reference} pour ${cedante?.raisonSociale ?? ''} a été compilée. Solde: ${soldeNetText} TND (${soldeDirection}).`,
      { situationId: situation.id },
    );

    return situation;
  }

  async delete(id: string) {
    const s = await this.findOne(id);
    if (s.validatedAt) throw new BadRequestException('Une situation validée ne peut pas être supprimée');

    const settled = await this.prisma.settlement.count({ where: { situationId: id } });
    if (settled > 0) throw new BadRequestException('Impossible de supprimer une situation avec des règlements');

    // FIX (Finances pass): bordereaux (Situation.bordereaux relation) were
    // never checked — a situation with bordereaux already generated
    // against it could be deleted, orphaning them.
    const bordereauxCount = await this.prisma.bordereau.count({ where: { situationId: id } });
    if (bordereauxCount > 0) throw new BadRequestException('Impossible de supprimer une situation avec des bordereaux générés');

    // Pending handoff task becomes moot once the situation it references is
    // gone — cancel it rather than leaving a dangling reference or blocking
    // deletion outright (this is a legitimate "compiled by mistake, redo
    // it" path with no money moved yet, unlike the two guards above).
    await this.prisma.workflowTask.updateMany({
      where: { situationId: id, statut: { in: [WorkflowTaskStatut.EN_ATTENTE, WorkflowTaskStatut.EN_COURS] } },
      data: { statut: WorkflowTaskStatut.ANNULE },
    });

    return this.prisma.situation.delete({ where: { id } });
  }
}