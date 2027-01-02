import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { FxGainLossType, FxSens, JournalEntryType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
// FIX (Finances pass): was '@/shared/services/sequence.service' — no other
// file in this codebase uses the '@/' alias; everything else uses relative
// imports. This would only compile if a matching tsconfig path alias
// happens to exist, which is unverified and inconsistent with every other
// reviewed file. Switched to the relative import used everywhere else.
import { SequenceService } from '../../shared/services/sequence.service';
import {
  fxDifferenceMillimes,
  millimesToString,
  toMillimes,
  toScaled,
  absMillimes,
  MoneyInput,
} from '../../utils/money.util';

export interface FxComputeInput {
  montantDevise: MoneyInput;
  currency: string;
  tauxRealisation: string;
  tauxReglement: string;
  sourceType: 'encaissement' | 'decaissement' | 'settlement';
  sourceId: string;
  sens?: FxSens;
  affaireId?: string;
}

export interface FxComputeResult {
  fxGainLossId: string;
  journalEntryId: string;
  type: FxGainLossType;
  montantDiff: string;
}

@Injectable()
export class FxGainLossService {
  private readonly logger = new Logger(FxGainLossService.name);

  constructor(
    private prisma: PrismaService,
    private sequence: SequenceService,
  ) {}

  /**
   * Core FX logic from the CDC (schema.prisma FxGainLoss [SERVICE-RULE]):
   *   diff = (tauxReglement - tauxRealisation) x montantDevise
   *   CREANCE (receivable): diff > 0 → GAIN (crédit 776), diff < 0 → PERTE (débit 676)
   *   DETTE   (payable):    diff > 0 → PERTE (débit 676), diff < 0 → GAIN (crédit 776)
   * The sign depends on the sens, NOT on the rate difference alone: a payable
   * that costs more TND at settlement than at realization is a loss for ARS.
   * Auto-generates a balanced BROUILLON journal entry.
   */
  async compute(input: FxComputeInput, txOverride?: Prisma.TransactionClient): Promise<FxComputeResult | null> {
    if (input.currency === 'TND') return null;
    const realizationRate = toScaled(input.tauxRealisation, 6);
    const settlementRate = toScaled(input.tauxReglement, 6);
    if (realizationRate <= 0n || settlementRate <= 0n) {
      throw new BadRequestException('Les taux de réalisation et de règlement doivent être strictement positifs');
    }
    if (realizationRate === settlementRate) return null;
    if (toMillimes(input.montantDevise) === 0n) return null;
    const db = txOverride ?? this.prisma;

    // FIX (Finances pass): FxGainLoss has a @unique constraint on each of
    // encaissementId/decaissementId/settlementId — calling compute() twice
    // for the same source previously threw a raw, uncaught Prisma unique-
    // constraint violation (500). Now checked up front and made idempotent:
    // a repeat call returns the existing record instead of erroring.
    const existingWhere =
      input.sourceType === 'encaissement' ? { encaissementId: input.sourceId }
      : input.sourceType === 'decaissement' ? { decaissementId: input.sourceId }
      : { settlementId: input.sourceId };
    const existing = await db.fxGainLoss.findFirst({ where: existingWhere });
    if (existing) {
      this.logger.warn(`FX gain/loss already computed for ${input.sourceType} ${input.sourceId} — returning existing record`);
      return {
        fxGainLossId: existing.id,
        journalEntryId: existing.journalEntryId ?? '',
        type: existing.type,
        montantDiff: millimesToString(toMillimes(existing.montantDiff)),
      };
    }

    const signedDiff = fxDifferenceMillimes(
      input.montantDevise,
      input.tauxRealisation,
      input.tauxReglement,
    );
    const differenceRate1e6 = settlementRate - realizationRate;
    const negativeRate = differenceRate1e6 < 0n;
    const absRate = negativeRate ? -differenceRate1e6 : differenceRate1e6;
    const differenceRateText =
      `${negativeRate ? '-' : ''}${absRate / 1_000_000n}.${(absRate % 1_000_000n).toString().padStart(6, '0')}`;
    const montantDiff = absMillimes(signedDiff);
    // A difference that rounds to zero must not create an empty journal entry
    if (montantDiff === 0n) return null;

    // [SERVICE-RULE] resolve sens FIRST, then derive the type from it — the same
    // rate move is a gain on a receivable and a loss on a payable (and vice versa).
    // Defaults encaissement→CREANCE / decaissement→DETTE fit the current flows;
    // future refund / credit-note flows must pass `sens` explicitly.
    const sens = input.sens
      ?? (input.sourceType === 'encaissement'
        ? FxSens.CREANCE
        : input.sourceType === 'decaissement'
          ? FxSens.DETTE
          : undefined);
    if (!sens) {
      throw new BadRequestException('Le sens CREANCE/DETTE est requis pour un règlement de change');
    }
    const favorable = sens === FxSens.CREANCE
      ? differenceRate1e6 > 0n
      : differenceRate1e6 < 0n;
    const type: FxGainLossType = favorable ? FxGainLossType.GAIN : FxGainLossType.PERTE;

    this.logger.log(
      `FX ${type}: ${input.currency} ${millimesToString(toMillimes(input.montantDevise))} — diff rate ${differenceRateText} → TND diff ${millimesToString(montantDiff)}`,
    );

    const gainAccount = await db.planComptable.findFirst({
      where: { compte: { startsWith: '776' }, isActive: true },
    });
    const perteAccount = await db.planComptable.findFirst({
      where: { compte: { startsWith: '676' }, isActive: true },
    });
    const bankAccount = await db.planComptable.findFirst({
      where: { compte: { startsWith: '532' }, isActive: true },
    });

    // FIX (Finances pass): previously, a missing account produced an empty
    // planComptableId that was silently filtered out of `lines`, so the
    // resulting JournalEntry could end up with only ONE line instead of a
    // balanced debit=credit pair — a real double-entry-bookkeeping
    // integrity violation that would pass silently. Now a hard error
    // instead, since this is a configuration problem that must be fixed in
    // the plan comptable, not swallowed.
    if (type === FxGainLossType.GAIN && !gainAccount) {
      throw new BadRequestException("Compte de gain de change (classe 776) introuvable dans le plan comptable — configuration requise avant de comptabiliser cet écart.");
    }
    if (type === FxGainLossType.PERTE && !perteAccount) {
      throw new BadRequestException("Compte de perte de change (classe 676) introuvable dans le plan comptable — configuration requise avant de comptabiliser cet écart.");
    }
    if (!bankAccount) {
      throw new BadRequestException("Compte de banque (classe 532) introuvable dans le plan comptable — configuration requise avant de comptabiliser cet écart.");
    }

    const lines =
      type === FxGainLossType.GAIN
        ? [
            {
              planComptableId: bankAccount.id,
              debit: millimesToString(montantDiff),
              credit: null as number | null,
              libelle: `Gain de change ${input.currency} — taux réal. ${input.tauxRealisation} vs règl. ${input.tauxReglement}`,
            },
            {
              planComptableId: gainAccount!.id,
              debit: null as number | null,
              credit: millimesToString(montantDiff),
              libelle: `Gain de change ${input.currency}`,
            },
          ]
        : [
            {
              planComptableId: perteAccount!.id,
              debit: millimesToString(montantDiff),
              credit: null as number | null,
              libelle: `Perte de change ${input.currency} — taux réal. ${input.tauxRealisation} vs règl. ${input.tauxReglement}`,
            },
            {
              planComptableId: bankAccount.id,
              debit: null as number | null,
              credit: millimesToString(montantDiff),
              libelle: `Perte de change ${input.currency}`,
            },
          ];

    const persist = async (tx: Prisma.TransactionClient) => {
      // Fiscal period is anchored on the source event's date, and looked up
      // inside the transaction. A posted entry must never lack a period.
      const operationDate = await this.getSourceDate(tx, input.sourceType, input.sourceId);
      const operationDay = new Date(operationDate);
      operationDay.setUTCHours(0, 0, 0, 0);
      const fiscalPeriod = await tx.fiscalPeriod.findFirst({
        where: { dateDebut: { lte: operationDate }, dateFin: { gte: operationDay }, isClosed: false },
      });
      if (!fiscalPeriod) {
        throw new BadRequestException(
          `Aucun exercice comptable ouvert pour la date du ${operationDate.toLocaleDateString('fr-FR')}`,
        );
      }

      if (input.affaireId) {
        const affaire = await tx.affaire.findUnique({ where: { id: input.affaireId }, select: { id: true } });
        if (!affaire) throw new BadRequestException(`Affaire introuvable: ${input.affaireId}`);
      }

      const entryNumero = await this.sequence.next('JOURNAL_ENTRY', tx);

      const journalEntry = await tx.journalEntry.create({
        data: {
          numero: entryNumero,
          statut: 'BROUILLON',
          type: type === FxGainLossType.GAIN ? JournalEntryType.GAIN_DE_CHANGE : JournalEntryType.PERTE_DE_CHANGE,
          affaireId: input.affaireId,
          fiscalPeriodId: fiscalPeriod.id,
          dateEcriture: operationDate,
          description: `${type} de change ${input.currency} — montant devise: ${input.montantDevise}`,
          currency: 'TND',
          lines: {
            create: lines.map((l, i) => ({
              planComptableId: l.planComptableId,
              debit: l.debit,
              credit: l.credit,
              libelle: l.libelle,
              ordre: i + 1,
            })),
          },
        },
      });

      const sourceRelation =
        input.sourceType === 'encaissement'
          ? { encaissement: { connect: { id: input.sourceId } } }
          : input.sourceType === 'decaissement'
            ? { decaissement: { connect: { id: input.sourceId } } }
            : { settlement: { connect: { id: input.sourceId } } };
      const fxGainLoss = await tx.fxGainLoss.create({
        data: {
          type,
          sens,
          tauxRealisation: input.tauxRealisation,
          tauxReglement: input.tauxReglement,
          montantDevise: millimesToString(toMillimes(input.montantDevise)),
          differenceRate: differenceRateText,
          montantDiff: millimesToString(montantDiff),
          journalEntry: { connect: { id: journalEntry.id } },
          ...sourceRelation,
        },
      });

      // FIX (Finances pass): compute() previously returned void — callers
      // had no way to link back to the created records.
      return {
        fxGainLossId: fxGainLoss.id,
        journalEntryId: journalEntry.id,
        type,
        montantDiff: millimesToString(montantDiff),
      };
    };

    if (txOverride) return persist(txOverride);
    return this.prisma.$transaction(persist);
  }

  private async getSourceDate(
    tx: Prisma.TransactionClient,
    sourceType: FxComputeInput['sourceType'],
    sourceId: string,
  ): Promise<Date> {
    let date: Date | null | undefined;
    if (sourceType === 'encaissement') {
      const row = await tx.encaissement.findUnique({ where: { id: sourceId }, select: { dateEncaissement: true } });
      date = row?.dateEncaissement;
    } else if (sourceType === 'decaissement') {
      const row = await tx.decaissement.findUnique({ where: { id: sourceId }, select: { dateDecaissement: true } });
      date = row?.dateDecaissement;
    } else {
      const row = await tx.settlement.findUnique({ where: { id: sourceId }, select: { dateSettlement: true } });
      date = row?.dateSettlement;
    }
    if (!date) throw new BadRequestException(`Date de l'opération source introuvable (${sourceType} ${sourceId})`);
    return date;
  }
}