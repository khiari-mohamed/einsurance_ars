import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';
import { FxGainLossService } from './fx-gain-loss.service';
import { ExchangeRateResolverService } from './exchange-rate-resolver.service';
import { CreateSettlementDto } from './dto/create-settlement.dto';
import { fxToTndMillimes, millimesToString, rate6ToString, toMillimes, toScaled } from '../../utils/money.util';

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

    const amountMillimes = toMillimes(dto.montant);
    if (amountMillimes <= 0n) throw new BadRequestException('Le montant du règlement doit être strictement positif');
    const currency = dto.currency ?? 'TND';
    const dateSettlement = dto.dateSettlement ? new Date(dto.dateSettlement) : new Date();

    // FIX (Finances pass): FxGainLoss.sens is non-nullable, and a 'settlement'
    // source cannot auto-derive it the way encaissement→CREANCE /
    // decaissement→DETTE do. Without an explicit sens a foreign-currency
    // settlement would persist the Settlement row and THEN throw inside
    // fxService.compute(), leaving a settlement with no FX entry. Require it
    // up front so nothing is written on an incomplete request.
    if (currency !== 'TND' && !dto.sens) {
      throw new BadRequestException(
        'Le sens (CREANCE/DETTE) est requis pour un règlement en devise étrangère — il détermine le signe du gain ou de la perte de change.',
      );
    }

    // FIX (Finances pass): taux previously defaulted to `1` for ANY unsupplied
    // rate, including foreign currencies — a EUR/USD settlement with a missing
    // rate was silently booked 1:1 with TND, producing a wrong TND equivalent
    // and a wrong (or zero) FX gain/loss. Now resolved from the BCT referential;
    // tauxRealisation falls back to the affaire's realization rate (roe) when the
    // caller did not supply one, since that is the rate the gain/loss is measured against.
    const tauxReglement = await this.exchangeRates.resolve(currency, dto.tauxReglement, dateSettlement);
    let tauxRealisation: string;
    if (dto.tauxRealisation !== undefined && dto.tauxRealisation !== null) {
      tauxRealisation = dto.tauxRealisation;
    } else if (dto.affaireId) {
      const aff = await this.prisma.affaire.findUnique({ where: { id: dto.affaireId }, select: { roe: true } });
      tauxRealisation = aff?.roe != null
        ? rate6ToString(aff.roe)
        : await this.exchangeRates.resolve(currency, undefined, dateSettlement);
    } else {
      tauxRealisation = await this.exchangeRates.resolve(currency, undefined, dateSettlement);
    }
    const montantTnd = currency !== 'TND'
      ? fxToTndMillimes(millimesToString(amountMillimes), tauxReglement)
      : amountMillimes;

    return this.prisma.$transaction(async (tx) => {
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

      if (currency !== 'TND'
        && toScaled(tauxRealisation, 6) !== toScaled(tauxReglement, 6)) {
        await this.fxService.compute({
          montantDevise: millimesToString(amountMillimes),
          currency,
          tauxRealisation,
          tauxReglement,
          sourceType: 'settlement',
          sourceId: settlement.id,
          sens: dto.sens,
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
    const currency = s.currency ?? 'TND';
    const tauxReglement = s.tauxReglement ?? 1;
    const amountMillimes = toMillimes(s.montant);
    const montantTnd = currency !== 'TND'
      ? fxToTndMillimes(millimesToString(amountMillimes), tauxReglement)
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
    if ((s as any).validatedAt) {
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
    // rows' settlementId FK and, if the settlement had already generated an
    // FX gain/loss journal entry, orphaning that too.
    const dec = await this.prisma.decaissement.count({ where: { settlementId: id } });
    if (dec > 0) throw new BadRequestException('Impossible de supprimer un settlement avec des décaissements liés');

    const fx = await this.prisma.fxGainLoss.findUnique({ where: { settlementId: id } });
    if (fx) throw new BadRequestException('Impossible de supprimer un settlement ayant généré un écart de change comptabilisé');

    return this.prisma.settlement.delete({ where: { id } });
  }
}