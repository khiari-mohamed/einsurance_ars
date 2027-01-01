import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { FxSens, Prisma, SituationSoldeDirection } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';
import { FxGainLossService } from './fx-gain-loss.service';
import { ExchangeRateResolverService } from './exchange-rate-resolver.service';
import { CreateSettlementDto } from './dto/create-settlement.dto';
import { absMillimes, fxToTndMillimes, millimesToString, rate6ToString, toMillimes, toScaled } from '../../utils/money.util';

@Injectable()
export class SettlementService {
  constructor(
    private prisma: PrismaService,
    private sequence: SequenceService,
    private fxService: FxGainLossService,
    private exchangeRates: ExchangeRateResolverService,
  ) {}

  async findAll(affaireId?: string, situationId?: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const where: any = {};
    if (affaireId) where.affaireId = affaireId;
    if (situationId) where.situationId = situationId;
    const [data, total] = await Promise.all([
      this.prisma.settlement.findMany({ where, skip, take: limit, orderBy: { createdAt: 'desc' } }),
      this.prisma.settlement.count({ where }),
    ]);
    return { data, total, page, limit };
  }

  async create(dto: CreateSettlementDto, userId?: string) {
    if (dto.mode === 'PAR_AFFAIRE' && !dto.affaireId) {
      throw new BadRequestException('affaireId requis pour settlement PAR_AFFAIRE');
    }
    if (dto.mode === 'PAR_SITUATION' && !dto.situationId) {
      throw new BadRequestException('situationId requis pour settlement PAR_SITUATION');
    }
    if (dto.mode === 'PAR_AFFAIRE' && dto.situationId) {
      throw new BadRequestException('situationId non autorisé pour settlement PAR_AFFAIRE');
    }
    if (dto.mode === 'PAR_SITUATION' && dto.affaireId) {
      throw new BadRequestException('affaireId non autorisé pour settlement PAR_SITUATION');
    }

    const amountMillimes = toMillimes(dto.montant);
    if (amountMillimes <= 0n) throw new BadRequestException('Le montant du règlement doit être strictement positif');
    const currency = (dto.currency ?? 'TND').trim().toUpperCase();
    const dateSettlement = dto.dateSettlement ? new Date(dto.dateSettlement) : new Date();

    // FIX (Finances pass): FxGainLoss.sens is non-nullable, and a 'settlement'
    // source cannot auto-derive it the way encaissement→CREANCE /
    // decaissement→DETTE do. Require it up front so nothing is written on an
    // incomplete request. PAR_SITUATION derives it from the situation.
    if (dto.mode !== 'PAR_SITUATION' && currency !== 'TND' && !dto.sens) {
      throw new BadRequestException(
        'Le sens (CREANCE/DETTE) est requis pour un règlement en devise étrangère — il détermine le signe du gain ou de la perte de change.',
      );
    }

    // tauxRealisation falls back to the affaire's realization rate (roe) when the
    // caller did not supply one, since that is the rate the gain/loss is measured against.
    const tauxReglement = await this.exchangeRates.resolve(currency, dto.tauxReglement, dateSettlement);
    const hasExplicitRealisation = dto.tauxRealisation !== undefined && dto.tauxRealisation !== null;
    let tauxRealisation: string;
    if (hasExplicitRealisation) {
      tauxRealisation = await this.exchangeRates.resolve(currency, dto.tauxRealisation, dateSettlement);
    } else if (dto.affaireId) {
      const aff = await this.prisma.affaire.findUnique({ where: { id: dto.affaireId }, select: { roe: true } });
      if (!aff) throw new BadRequestException(`Affaire introuvable: ${dto.affaireId}`);
      tauxRealisation = currency !== 'TND' && aff.roe != null
        ? rate6ToString(aff.roe)
        : await this.exchangeRates.resolve(currency, undefined, dateSettlement);
    } else {
      tauxRealisation = await this.exchangeRates.resolve(currency, undefined, dateSettlement);
    }
    // Same convention as encaissements/décaissements: montantTnd at tauxRealisation
    const montantTnd = currency !== 'TND'
      ? fxToTndMillimes(millimesToString(amountMillimes), tauxRealisation)
      : amountMillimes;

    return this.prisma.$transaction(async (tx) => {
      const operationDay = new Date(dateSettlement);
      operationDay.setUTCHours(0, 0, 0, 0);
      const fiscalPeriod = await tx.fiscalPeriod.findFirst({
        where: { dateDebut: { lte: dateSettlement }, dateFin: { gte: operationDay }, isClosed: false },
        select: { id: true },
      });
      if (!fiscalPeriod) {
        throw new BadRequestException(
          `Aucun exercice comptable ouvert pour la date du ${dateSettlement.toLocaleDateString('fr-FR')}`,
        );
      }

      const sens = dto.mode === 'PAR_SITUATION'
        ? await this.checkSituation(tx, dto, amountMillimes, currency)
        : dto.sens;

      const reference = await this.sequence.next('SETTLEMENT', tx);
      const settlement = await tx.settlement.create({
        data: {
          reference,
          mode: dto.mode,
          affaireId: dto.affaireId,
          situationId: dto.situationId,
          montant: millimesToString(amountMillimes),
          currency,
          tauxRealisation,
          tauxReglement,
          montantTnd: millimesToString(montantTnd),
          dateSettlement,
          createdByUserId: userId,
        },
      });

      // A multi-affaire situation has no single realization rate: only post the
      // FX entry for PAR_SITUATION when the caller supplied one explicitly.
      const hasRealisationBase = dto.mode !== 'PAR_SITUATION' || hasExplicitRealisation;

      if (currency !== 'TND'
        && hasRealisationBase
        && toScaled(tauxRealisation, 6) !== toScaled(tauxReglement, 6)) {
        await this.fxService.compute({
          montantDevise: millimesToString(amountMillimes),
          currency,
          tauxRealisation,
          tauxReglement,
          sourceType: 'settlement',
          sourceId: settlement.id,
          sens,
          affaireId: dto.affaireId,
        }, tx);
      }

      return settlement;
    });
  }

  async findOne(id: string) {
    const s = await this.prisma.settlement.findUnique({
      where: { id },
      include: { encaissements: true, decaissements: true, affaire: { select: { numero: true, currency: true } } },
    });
    if (!s) throw new NotFoundException('Settlement introuvable');
    return s;
  }

  async calculate(id: string) {
    const s = await this.findOne(id);
    const currency = s.currency;
    const taux = s.tauxRealisation != null
      ? rate6ToString(s.tauxRealisation)
      : await this.exchangeRates.resolve(currency, undefined, s.dateSettlement);
    const amountMillimes = toMillimes(s.montant);
    const montantTnd = currency !== 'TND'
      ? fxToTndMillimes(millimesToString(amountMillimes), taux)
      : amountMillimes;
    return this.prisma.settlement.update({
      where: { id },
      data: { montantTnd: millimesToString(montantTnd) },
    });
  }

  async validate(id: string, userId: string) {
    const s = await this.findOne(id);
    // FIX (Finances pass): previously `data: {}` — Settlement had no field
    // to record validation, so calling this endpoint changed nothing
    // observable despite being gated behind FINANCES_APPROVE.
    if (s.validatedAt) {
      throw new BadRequestException('Ce règlement est déjà validé');
    }
    const updated = await this.prisma.settlement.update({
      where: { id },
      data: { validatedAt: new Date(), validatedByUserId: userId },
    });
    await this.prisma.auditLog.create({
      data: { userId, action: 'SETTLEMENT_VALIDATED', entityType: 'Settlement', entityId: id },
    });
    return updated;
  }

  async delete(id: string) {
    const s = await this.prisma.settlement.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Settlement introuvable');
    if (s.validatedAt) throw new BadRequestException('Un règlement validé ne peut pas être supprimé');

    const enc = await this.prisma.encaissement.count({ where: { settlementId: id } });
    if (enc > 0) throw new BadRequestException('Impossible de supprimer un settlement avec des encaissements liés');

    // FIX (Finances pass): only encaissements were checked — a settlement
    // with only decaissements linked (Settlement.decaissements is a real
    // relation) could previously be deleted, orphaning those decaissement
    // rows' settlementId FK.
    const dec = await this.prisma.decaissement.count({ where: { settlementId: id } });
    if (dec > 0) throw new BadRequestException('Impossible de supprimer un settlement avec des décaissements liés');

    const fx = await this.prisma.fxGainLoss.findUnique({ where: { settlementId: id } });
    if (fx) throw new BadRequestException('Impossible de supprimer un settlement ayant généré un écart de change comptabilisé');

    return this.prisma.settlement.delete({ where: { id } });
  }

  /**
   * Validates the situation being settled and derives `sens` from its balance.
   * The no-op update locks the row so two concurrent requests cannot both
   * settle the same situation.
   */
  private async checkSituation(
    tx: Prisma.TransactionClient,
    dto: CreateSettlementDto,
    amountMillimes: bigint,
    currency: string,
  ): Promise<FxSens> {
    const situationId = dto.situationId!;
    await tx.situation.updateMany({ where: { id: situationId }, data: { id: situationId } });
    const situation = await tx.situation.findUnique({ where: { id: situationId } });
    if (!situation) throw new BadRequestException('Situation introuvable');
    if (!situation.validatedAt) throw new BadRequestException('La situation doit être validée avant règlement');
    if (situation.currency !== currency) {
      throw new BadRequestException(`La devise du règlement (${currency}) diffère de celle de la situation (${situation.currency})`);
    }
    if (
      situation.soldeNet == null
      || situation.soldeDirection == null
      || situation.soldeDirection === SituationSoldeDirection.EQUILIBRE
    ) {
      throw new BadRequestException('Situation équilibrée ou sans solde : rien à régler');
    }

    // CEDANTE_DOIT / REASSUREUR_DOIT: ARS receives. ARS_DOIT / ARS_DOIT_REASSUREUR: ARS pays.
    const arsReceives =
      situation.soldeDirection === SituationSoldeDirection.CEDANTE_DOIT
      || situation.soldeDirection === SituationSoldeDirection.REASSUREUR_DOIT;
    const sens = arsReceives ? FxSens.CREANCE : FxSens.DETTE;
    if (dto.sens && dto.sens !== sens) {
      throw new BadRequestException(`Sens incohérent avec le solde de la situation (attendu: ${sens})`);
    }

    // CDC p.13: the settlement is the balance — one settlement, full amount
    const alreadySettled = await tx.settlement.count({ where: { situationId } });
    if (alreadySettled > 0) throw new BadRequestException('Cette situation possède déjà un règlement');
    const expected = absMillimes(toMillimes(situation.soldeNet));
    if (amountMillimes !== expected) {
      throw new BadRequestException(`Le montant doit être égal au solde de la situation (${millimesToString(expected)} ${currency})`);
    }
    return sens;
  }
}