import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PaymentMode, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';
import { CreateLettrageDto } from './dto/lettrage.dto';
import { acquireContractMutationLock } from '../affaires/affaire-mutation-lock';
import { fxDifferenceMillimes, millimesToString, sumMillimes, toMillimes } from '../../utils/money.util';

@Injectable()
export class LettrageService {
  constructor(private prisma: PrismaService, private sequence: SequenceService) {}

  async diagnoseHistoricalAllocations(page = 1, limit = 100) {
    const boundedLimit = Math.min(Math.max(Number.isFinite(limit) ? Math.trunc(limit) : 100, 1), 1000);
    if (!Number.isInteger(page)) {
      throw new BadRequestException('La page doit être un entier');
    }
    const requestedPage = Number.isFinite(page) ? Math.trunc(page) : 1;
    if (requestedPage < 1) {
      throw new BadRequestException('La page doit être supérieure ou égale à 1');
    }
    if (requestedPage > 1_000_000) {
      throw new BadRequestException('La page demandée dépasse la limite maximale autorisée');
    }

    return this.prisma.$transaction(async (tx) => {
      const unresolvedWhere = {
        isLettre: true,
        bordereauPayments: { none: {} },
      } as const;

      const [
        totalItems,
        projectedItems,
        unprojectedItems,
        directPayments,
        projectionPayments,
        unprojectedAggregate,
        encaissementGroups,
        decaissementGroups,
        duplicateProjectionRows,
        duplicateProjectionCountRows,
        inconsistentReferenceCount,
        missingMovementReferenceCount,
      ] = await Promise.all([
        tx.lettrageItem.count(),
        tx.lettrageItem.count({ where: { bordereauPayments: { some: {} } } }),
        tx.lettrageItem.count({ where: unresolvedWhere }),
        tx.bordereauPayment.count({
          where: { OR: [{ encaissementId: { not: null } }, { decaissementId: { not: null } }] },
        }),
        tx.bordereauPayment.count({ where: { lettrageItemId: { not: null } } }),
        tx.lettrageItem.aggregate({
          where: unresolvedWhere,
          _sum: { montant: true },
        }),
        tx.lettrageItem.groupBy({
          by: ['encaissementId'],
          where: { ...unresolvedWhere, encaissementId: { not: null } },
          _sum: { montant: true },
        }),
        tx.lettrageItem.groupBy({
          by: ['decaissementId'],
          where: { ...unresolvedWhere, decaissementId: { not: null } },
          _sum: { montant: true },
        }),
        tx.bordereauPayment.groupBy({
          by: ['lettrageItemId'],
          where: { lettrageItemId: { not: null } },
          _count: { _all: true },
          having: {
            lettrageItemId: { _count: { gt: 1 } },
          },
          take: 1000,
          orderBy: { lettrageItemId: 'asc' },
        }),
        tx.$queryRaw<Array<{ count: bigint }>>`
          SELECT count(*)::bigint AS "count"
          FROM (
            SELECT "lettrageItemId"
            FROM "BordereauPayment"
            WHERE "lettrageItemId" IS NOT NULL
            GROUP BY "lettrageItemId"
            HAVING count(*) > 1
          ) duplicates
        `,
        tx.lettrageItem.count({
          where: {
            isLettre: true,
            bordereauPayments: { none: {} },
            encaissementId: { not: null },
            decaissementId: { not: null },
          },
        }),
        tx.lettrageItem.count({
          where: {
            isLettre: true,
            bordereauPayments: { none: {} },
            encaissementId: null,
            decaissementId: null,
          },
        }),
      ]);

      const unprojectedAmount = unprojectedAggregate._sum.montant
        ? toMillimes(unprojectedAggregate._sum.montant)
        : 0n;
      const totalPages = unprojectedItems === 0
        ? 0
        : Math.ceil(unprojectedItems / boundedLimit);
      const effectivePage = Math.min(requestedPage, totalPages);
      const unresolved = totalPages === 0 || requestedPage > totalPages
        ? []
        : await tx.lettrageItem.findMany({
            where: unresolvedWhere,
            select: {
              id: true,
              lettrageId: true,
              bordereauId: true,
              encaissementId: true,
              decaissementId: true,
              montant: true,
              isLettre: true,
              lettreAt: true,
            },
            skip: (effectivePage - 1) * boundedLimit,
            take: boundedLimit,
            orderBy: [{ lettreAt: 'asc' }, { id: 'asc' }],
          });

      const classified = unresolved.map((item) => {
        const missingMovement = !item.encaissementId && !item.decaissementId;
        const inconsistentMovement = Boolean(item.encaissementId && item.decaissementId);
        const classification = missingMovement
          ? 'MISSING_MOVEMENT_REFERENCE'
          : inconsistentMovement
            ? 'INCONSISTENT_REFERENCE'
            : 'UNPROJECTED_HISTORICAL';
        return {
          ...item,
          classification,
          canBeReconciledDeterministically: !missingMovement && !inconsistentMovement && Boolean(item.bordereauId),
          requiresManualReconciliation: missingMovement || inconsistentMovement || !item.bordereauId,
        };
      });

      return {
        page: requestedPage,
        limit: boundedLimit,
        totalPages,
        hasNextPage: totalPages > 0 && requestedPage < totalPages,
        totalItems,
        projectedItems,
        totalUnresolved: unprojectedItems,
        pageResultCount: unresolved.length,
        directPayments,
        projectionPayments,
        unprojectedAmount: millimesToString(unprojectedAmount),
        unprojectedItems,
        duplicateProjectionCount: Number(duplicateProjectionCountRows[0]?.count ?? 0n),
        duplicateProjectionItemIds: duplicateProjectionRows
          .map((row: any) => row.lettrageItemId)
          .filter(Boolean)
          .slice(0, 1000),
        inconsistentReferenceCount,
        missingMovementReferenceCount,
        byEncaissement: encaissementGroups.map((row: any) => ({
          movementId: row.encaissementId,
          amount: millimesToString(row._sum.montant ? toMillimes(row._sum.montant) : 0n),
        })),
        byDecaissement: decaissementGroups.map((row: any) => ({
          movementId: row.decaissementId,
          amount: millimesToString(row._sum.montant ? toMillimes(row._sum.montant) : 0n),
        })),
        unresolved: classified,
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  /**
   * FIX (Finances pass): the `lettrageItems: { none: { isLettre: true } }`
   * clause actively excluded PARTIALLY paid bordereaux from the open-items
   * list — any prior partial match made this condition false even though a
   * real outstanding balance remained (the bordereau's own statut stays
   * EMIS, not ACQUITTE, until fully covered). Removed; statut alone is the
   * correct completeness signal. Now also surfaces `montantRestant` using
   * the new Bordereau.montantRegle cached field, so the UI doesn't need to
   * re-derive it from lettrageItems sums.
   */
  async getOpenItems(cedanteId: string) {
    const bordereaux = await this.prisma.bordereau.findMany({
      where: { cedanteId, statut: 'EMIS' },
      include: {
        affaire: { select: { numero: true } },
        situation: { select: { cote: true } },
      },
      orderBy: { dateEmission: 'asc' },
    });

    const cédantePayable = (b: typeof bordereaux[number]) =>
      b.type !== 'CESSION_REASSUREUR'
      && b.situation?.cote !== 'REASSUREUR';

    return bordereaux.filter(cédantePayable).map((b) => {
      const remaining = toMillimes(b.montantTotal ?? 0) - toMillimes(b.montantRegle ?? 0);
      return { ...b, montantRestant: millimesToString(remaining > 0n ? remaining : 0n) };
    });
  }

  /**
   * Perform full lettrage workflow:
   * 1. Validate the encaissement and every targeted bordereau up front
   * 2. Match selected bordereaux against the encaissement
   * 3. Record a BordereauPayment + bump montantRegle on each bordereau
   * 4. Mark fully-covered bordereaux ACQUITTE
   *
   * FIX (Finances pass): previously this method only ever touched
   * Lettrage/LettrageItem and the bordereau's statut — the new
   * BordereauPayment model and Bordereau.montantRegle cache (added since
   * the last schema pass) were never written to at all, leaving two
   * disconnected sources of truth for "how much of this bordereau has been
   * paid." Now they move together atomically. Also added: over-lettrage
   * guards (can't match more than was received, can't match more than a
   * bordereau's remaining balance), a guard against targeting an
   * already-closed bordereau, and an audit log entry — this touches real
   * money and every other financial mutation in the app logs one.
   */
  async lettre(dto: CreateLettrageDto, userId?: string) {
    const { encaissementId, matches, cedanteId, reassureurId, reassureurCode } = dto;

    const matchAmounts = matches.map((match) => toMillimes(match.montant));
    if (matchAmounts.some((amount) => amount <= 0n)) {
      throw new BadRequestException('Montant lettré doit être > 0');
    }
    const totalMatched = sumMillimes(matchAmounts);

    return this.prisma.$transaction(async (tx) => {
      await acquireContractMutationLock(tx);
      await tx.$queryRaw`SELECT "id" FROM "Encaissement" WHERE "id" = ${encaissementId} FOR UPDATE`;
      const enc = await tx.encaissement.findUnique({
        where: { id: encaissementId },
        include: { bankMovement: true },
      });
      if (!enc) throw new NotFoundException('Encaissement introuvable');
      if (!enc.isValidated || !enc.validatedAt || !enc.validatedByUserId
        || !enc.bankMovementId || !enc.bankMovement?.isReconciled) {
        throw new BadRequestException("L'encaissement n'est pas confirmé bancaireement");
      }
      if (enc.partyType !== 'CEDANTE' || !enc.cedanteId) {
        throw new BadRequestException('Encaissement incompatible: un paiement cédante doit être associé à une cédante');
      }
      if (cedanteId && enc.cedanteId !== cedanteId) {
        throw new BadRequestException('Encaissement incompatible avec la cédante demandée');
      }
      const encAmount = toMillimes(enc.montant);
      if (totalMatched > encAmount) {
      throw new BadRequestException('Le montant total lettré ne peut pas dépasser le montant encaissé');
      }

      const encAllocatedDirect = await tx.bordereauPayment.findMany({
        where: { encaissementId },
        select: { montant: true },
      });
      const encAllocatedItems = await tx.lettrageItem.findMany({
        where: { encaissementId },
        select: { montant: true },
      });
      const allocatedDirect = sumMillimes(encAllocatedDirect.map((payment) => toMillimes(payment.montant)));
      const allocatedItems = sumMillimes(encAllocatedItems.map((item) => toMillimes(item.montant)));
      if (allocatedDirect + allocatedItems + totalMatched > encAmount) {
        throw new BadRequestException("L'allocation dépasse le montant disponible de l'encaissement");
      }

      const bordereaux = await tx.bordereau.findMany({
        where: { id: { in: matches.map((m) => m.bordereauId) } },
        include: {
          cedante: { select: { id: true } },
          situation: { select: { cote: true } },
        },
      });
      const byId = new Map(bordereaux.map((b) => [b.id, b]));
      const uniqueBordereaux = new Set(matches.map((match) => match.bordereauId));
      if (uniqueBordereaux.size !== matches.length) {
        throw new BadRequestException('Chaque bordereau ne peut apparaître qu’une fois dans un lettrage');
      }
      for (let index = 0; index < matches.length; index += 1) {
        const match = matches[index];
        const amount = matchAmounts[index];
        await tx.$queryRaw`SELECT "id" FROM "Bordereau" WHERE "id" = ${match.bordereauId} FOR UPDATE`;
        const locked = await tx.bordereau.findUnique({
          where: { id: match.bordereauId },
          include: {
            cedante: { select: { id: true } },
            situation: { select: { cote: true } },
          },
        });
        if (!locked) throw new NotFoundException(`Bordereau ${match.bordereauId} introuvable`);
        if (locked.statut === 'ACQUITTE' || locked.statut === 'ARCHIVE') {
          throw new BadRequestException(`Le bordereau ${locked.numero} est déjà ${locked.statut === 'ACQUITTE' ? 'acquitté' : 'archivé'}`);
        }
        if (locked.type === 'CESSION_REASSUREUR'
          || locked.situation?.cote === 'REASSUREUR') {
          throw new BadRequestException('Ce bordereau n’est pas payable par une cédante');
        }
        if (enc.cedanteId && locked.cedanteId !== enc.cedanteId) {
          throw new BadRequestException('Bordereau incompatible avec la cédante de l’encaissement');
        }
        if (cedanteId && locked.cedanteId !== cedanteId) {
          throw new BadRequestException('Bordereau incompatible avec la cédante demandée');
        }
        if (locked.currency !== enc.currency) {
          throw new BadRequestException('Devise incompatible entre l’encaissement et le bordereau');
        }
        const remaining = toMillimes(locked.montantTotal ?? 0) - toMillimes(locked.montantRegle ?? 0);
        if (amount > remaining) {
          throw new BadRequestException(`Le montant lettré dépasse le solde restant du bordereau ${locked.numero}`);
        }
      }

      const reference = await this.sequence.next('LETTRAGE', tx);
      const residuel = encAmount - totalMatched;
      const reassureur = reassureurId
        ? await tx.reassureur.findUnique({ where: { id: reassureurId }, select: { id: true } })
        : reassureurCode
          ? await tx.reassureur.findUnique({ where: { code: reassureurCode }, select: { id: true } })
          : null;
      if ((reassureurId || reassureurCode) && !reassureur) {
        throw new BadRequestException(`Réassureur introuvable: ${reassureurId ?? reassureurCode}`);
      }

      const l = await tx.lettrage.create({
        data: {
          reference,
          cedanteId,
          reassureurId: reassureur?.id,
          currency: enc.currency,
          createdByUserId: userId,
          montantEncaisse: enc.montant,
          montantLettre: millimesToString(totalMatched),
          residuel: millimesToString(residuel),
          isComplete: residuel === 0n,
          items: {
            create: matches.map((m, index) => ({
              bordereauId: m.bordereauId,
              encaissementId,
              montant: millimesToString(matchAmounts[index]),
              isLettre: true,
              lettreAt: new Date(),
              tauxRealisation: enc.tauxRealisation ?? undefined,
              tauxReglement: enc.tauxReglement ?? undefined,
              ecartChangeTnd: enc.currency !== 'TND'
                && enc.tauxRealisation != null
                && enc.tauxReglement != null
                ? millimesToString(fxDifferenceMillimes(
                    millimesToString(matchAmounts[index]),
                    enc.tauxRealisation,
                    enc.tauxReglement,
                  ))
                : undefined,
            })),
          },
        },
        include: { items: { include: { bordereau: true } } },
      });

      for (let index = 0; index < matches.length; index += 1) {
        const match = matches[index];
        const bdr = byId.get(match.bordereauId)!;
        const item = l.items[index];
        if (!item) throw new BadRequestException(`LettrageItem introuvable pour le bordereau ${bdr.numero}`);

        await tx.bordereauPayment.create({
          data: {
            bordereauId: match.bordereauId,
            montant: millimesToString(matchAmounts[index]),
            modePaiement: PaymentMode.COMPENSATION,
            datePaiement: enc.dateEncaissement,
            referenceBancaire: enc.reference,
            notes: `Lettrage ${reference}`,
            recordedByUserId: userId,
            lettrageId: l.id,
            lettrageItemId: item.id,
          },
        });

        const updated = await tx.bordereau.update({
          where: { id: match.bordereauId },
          data: { montantRegle: { increment: millimesToString(matchAmounts[index]) } },
        });

        if (toMillimes(updated.montantRegle) === toMillimes(updated.montantTotal ?? 0)) {
          await tx.bordereau.update({ where: { id: match.bordereauId }, data: { statut: 'ACQUITTE' } });
        }
      }

      if (userId) {
        await tx.auditLog.create({
          data: {
            userId,
            action: 'LETTRAGE_CREATED',
            entityType: 'Lettrage',
            entityId: l.id,
            after: {
              reference,
              encaissementId,
              totalMatched: millimesToString(totalMatched),
              residuel: millimesToString(residuel),
              bordereauIds: matches.map((m) => m.bordereauId),
            },
          },
        });
      }

      return l;
    });
  }

  async findAll(cedanteId?: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const where: any = {};
    if (cedanteId) where.cedanteId = cedanteId;
    const [data, total] = await Promise.all([
      this.prisma.lettrage.findMany({
        where,
        include: {
          items: {
            include: {
              bordereau: true,
              bordereauPayments: { select: { id: true } },
            },
          },
        },
        skip, take: limit, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.lettrage.count({ where }),
    ]);
    return {
      data: data.map((lettrage) => ({
        ...lettrage,
        items: lettrage.items.map((item) => ({
          ...item,
          isAllocated: item.bordereauPayments.length > 0,
          isHistoricalUnprojected: item.isLettre && item.bordereauPayments.length === 0,
        })),
      })),
      total,
      page,
      limit,
    };
  }

  async findOne(id: string) {
    const lettrage = await this.prisma.lettrage.findUniqueOrThrow({
      where: { id },
      include: {
        items: {
          include: {
            bordereau: true,
            encaissement: true,
            bordereauPayments: { select: { id: true } },
          },
        },
      },
    });
    return {
      ...lettrage,
      items: lettrage.items.map((item) => ({
        ...item,
        isAllocated: item.bordereauPayments.length > 0,
        isHistoricalUnprojected: item.isLettre && item.bordereauPayments.length === 0,
      })),
    };
  }
}