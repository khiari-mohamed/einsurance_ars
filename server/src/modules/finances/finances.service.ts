import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import {
  AffaireStatut,
  BordereauStatut,
  BordereauType,
  DecaissementStatut,
  FinancialMovementNature,
  FinancialPartyType,
  FluxFacStep,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';
import { FxGainLossService } from './fx-gain-loss.service';
import { AmlService } from './aml.service';
import { ExchangeRateResolverService } from './exchange-rate-resolver.service';
import { CreateEncaissementDto, UpdateEncaissementDto } from './dto/create-encaissement.dto';
import { CreateDecaissementDto, UpdateDecaissementDto } from './dto/create-decaissement.dto';
import { fxToTndMillimes, millimesToString, rate6ToString, sumMillimes, toMillimes } from '../../utils/money.util';

@Injectable()
export class FinancesService {
  constructor(
    private prisma: PrismaService,
    private sequence: SequenceService,
    private fxService: FxGainLossService,
    private aml: AmlService,
    private exchangeRates: ExchangeRateResolverService,
  ) {}

  // ── Encaissements ────────────────────────────────────────────────

  async findEncaissements(filters: { affaireId?: string; cedanteId?: string; page?: number; limit?: number }) {
    const { affaireId, cedanteId, page = 1, limit = 20 } = filters;
    const skip = (page - 1) * limit;
    const where: any = {};
    if (affaireId) where.affaireId = affaireId;
    if (cedanteId) where.cedanteId = cedanteId;
    const [data, total] = await Promise.all([
      this.prisma.encaissement.findMany({
        where,
        include: {
          bankMovement: { select: { id: true, isReconciled: true } },
          affaire: { select: { numero: true } },
          // FIX (Finances pass): include every party the [DB-RULE] allows on an
          // encaissement so the list shows the real counterparty name for
          // ASSURE / REASSUREUR / CO_COURTIER, not only CEDANTE.
          cedante: { select: { raisonSociale: true } },
          assure: { select: { raisonSociale: true } },
          reassureur: { select: { raisonSociale: true } },
          coCourtier: { select: { raisonSociale: true } },
        },
        skip, take: limit, orderBy: { dateEncaissement: 'desc' },
      }),
      this.prisma.encaissement.count({ where }),
    ]);
    return { data, total, page, limit };
  }

  async findEncaissement(id: string) {
    const enc = await this.prisma.encaissement.findUnique({
      where: { id },
      include: {
        affaire: true,
        cedante: true,
        assure: { select: { raisonSociale: true } },
        reassureur: { select: { raisonSociale: true } },
        coCourtier: { select: { raisonSociale: true } },
      },
    });
    if (!enc) throw new NotFoundException('Encaissement introuvable');
    return enc;
  }

  async createEncaissement(dto: CreateEncaissementDto, userId?: string) {
    if (dto.idempotencyKey) {
      const existing = await this.prisma.encaissement.findUnique({ where: { idempotencyKey: dto.idempotencyKey } });
      if (existing) return existing;
    }
    const amountMillimes = toMillimes(dto.montant);
    if (amountMillimes <= 0n) throw new BadRequestException('Le montant de l’encaissement doit être strictement positif');
    const currency = (dto.currency ?? 'TND').trim().toUpperCase();
    const dateEncaissement = dto.dateEncaissement ? new Date(dto.dateEncaissement) : new Date();

    // FIX (Finances pass): previously `cedanteId` + the deprecated `assureLabel`
    // were written for EVERY partyType, violating [DB-RULE] "exactly the party FK
    // matching partyType is set" — an ASSURE encaissement (Client ARS step 1) got
    // no assureId, a REASSUREUR claim recovery got no reassureurId, etc. Now the
    // single matching FK is resolved and validated; conflicting/missing FKs throw.
    const partyFk = this.pickPartyFk(dto.partyType, {
      assureId: dto.assureId,
      cedanteId: dto.cedanteId,
      reassureurId: dto.reassureurId,
      coCourtId: dto.coCourtId,
    });
    await this.assertAffaireCoherence(dto.affaireId, dto.partyType, partyFk.cedanteId, currency);

    // Realization rate is attached to the affaire (CDC p.8)
    const tauxRealisation = await this.resolveTauxRealisation(currency, dto.tauxRealisation, dto.affaireId, dateEncaissement);
    const tauxReglement = dto.tauxReglement !== undefined
      ? await this.exchangeRates.resolve(currency, dto.tauxReglement, dateEncaissement)
      : undefined;
    // Convention: montantTnd is always at tauxRealisation; FX variance is posted separately
    const montantTnd = this.toTnd(amountMillimes, currency, tauxRealisation);

    const reference = await this.sequence.next('ENCAISSEMENT');

    let enc;
    try {
      enc = await this.prisma.encaissement.create({
        data: {
          reference,
          affaireId: dto.affaireId,
          sinistreId: dto.sinistreId,
          partyType: dto.partyType,
          nature: dto.nature as FinancialMovementNature | undefined,
          ...partyFk,
          montant: millimesToString(amountMillimes),
          currency,
          tauxRealisation,
          tauxReglement,
          montantTnd,
          flowStep: this.toFlowStep(dto.stepNumber),
          dateEncaissement,
          description: dto.description,
          createdByUserId: userId,
          idempotencyKey: dto.idempotencyKey,
        },
      });
    } catch (error: any) {
      if (dto.idempotencyKey && error?.code === 'P2002') {
        enc = await this.prisma.encaissement.findUnique({ where: { idempotencyKey: dto.idempotencyKey } });
        if (enc) return enc;
      }
      this.rethrowPrismaError(error);
    }

    const amlResult = await this.aml.checkEncaissement(enc!.id);
    return { ...enc!, amlFlagged: amlResult.flagged, amlReason: amlResult.reason };
  }

  async updateEncaissement(id: string, dto: UpdateEncaissementDto) {
    const existing = await this.findEncaissement(id);
    if (existing.isValidated) {
      throw new BadRequestException('Impossible de modifier un encaissement déjà validé');
    }
    if (existing.bankMovementId || existing.settlementId) {
      throw new BadRequestException('Un encaissement rapproché ou lié à un règlement ne peut plus être modifié');
    }
    const lettrageCount = await this.prisma.lettrageItem.count({ where: { encaissementId: id, isLettre: true } });
    if (lettrageCount > 0) {
      throw new BadRequestException('Un encaissement déjà lettré ne peut plus être modifié');
    }

    const partyType = dto.partyType ?? existing.partyType;
    const partyInputs = {
      assureId: dto.assureId,
      cedanteId: dto.cedanteId,
      reassureurId: dto.reassureurId,
      coCourtId: dto.coCourtId,
    };
    const hasPartyUpdate = dto.partyType !== undefined || Object.values(partyInputs).some((v) => v !== undefined);
    let partyData: Record<string, unknown> = {};
    if (hasPartyUpdate) {
      // Null every party FK first so a partyType switch leaves no stale FK
      partyData = {
        assureId: null,
        cedanteId: null,
        reassureurId: null,
        coCourtId: null,
        ...this.pickPartyFk(partyType, {
          assureId: dto.assureId ?? (partyType === 'ASSURE' ? existing.assureId : undefined),
          cedanteId: dto.cedanteId ?? (partyType === 'CEDANTE' ? existing.cedanteId : undefined),
          reassureurId: dto.reassureurId ?? (partyType === 'REASSUREUR' ? existing.reassureurId : undefined),
          coCourtId: dto.coCourtId ?? (partyType === 'CO_COURTIER' ? existing.coCourtId : undefined),
        }),
      };
    }

    const amountMillimes = dto.montant !== undefined ? toMillimes(dto.montant) : toMillimes(existing.montant);
    if (amountMillimes <= 0n) throw new BadRequestException('Le montant de l’encaissement doit être strictement positif');
    const currency = (dto.currency ?? existing.currency).trim().toUpperCase();
    const date = dto.dateEncaissement ? new Date(dto.dateEncaissement) : existing.dateEncaissement;
    const affaireId = dto.affaireId !== undefined ? dto.affaireId : existing.affaireId;
    const currencyChanged = currency !== existing.currency;
    const dateChanged = !this.sameDay(date, existing.dateEncaissement);
    const affaireChanged = affaireId !== existing.affaireId;

    if (currencyChanged || affaireChanged || hasPartyUpdate) {
      const cedanteId = hasPartyUpdate ? (partyData.cedanteId as string | null) : existing.cedanteId;
      await this.assertAffaireCoherence(affaireId, partyType, cedanteId, currency);
    }

    // Stored rates are kept unless something that determines them changed
    const tauxRealisation = dto.tauxRealisation === undefined
      && !currencyChanged && !dateChanged && !affaireChanged
      && existing.tauxRealisation != null
      ? rate6ToString(existing.tauxRealisation)
      : await this.resolveTauxRealisation(currency, dto.tauxRealisation, affaireId, date);
    const tauxReglement = dto.tauxReglement !== undefined
      ? await this.exchangeRates.resolve(currency, dto.tauxReglement, date)
      : existing.tauxReglement == null
        ? undefined
        : currencyChanged
          ? await this.exchangeRates.resolve(currency, undefined, date)
          : rate6ToString(existing.tauxReglement);
    const montantTnd = this.toTnd(amountMillimes, currency, tauxRealisation);

    try {
      return await this.prisma.encaissement.update({
        where: { id },
        data: {
          ...partyData,
          ...(dto.affaireId !== undefined ? { affaireId: dto.affaireId } : {}),
          ...(dto.sinistreId !== undefined ? { sinistreId: dto.sinistreId } : {}),
          ...(dto.partyType !== undefined ? { partyType: dto.partyType } : {}),
          ...(dto.nature !== undefined ? { nature: dto.nature as FinancialMovementNature } : {}),
          montant: millimesToString(amountMillimes),
          currency,
          tauxRealisation,
          ...(tauxReglement !== undefined ? { tauxReglement } : {}),
          montantTnd,
          ...(dto.dateEncaissement !== undefined ? { dateEncaissement: date } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.stepNumber !== undefined ? { flowStep: this.toFlowStep(dto.stepNumber) } : {}),
        },
      });
    } catch (error: any) {
      this.rethrowPrismaError(error);
    }
  }

  /**
   * FIX (Finances pass): was `data: { ... }` — a literal no-op despite
   * being gated behind FINANCES_APPROVE. Now uses the new
   * isValidated/validatedAt/validatedByUserId fields for real.
   *
   * Validation freezes the row, so this is where the FX gain/loss is posted
   * (CDC p.8), in the same transaction.
   */
  async validateEncaissement(id: string, userId: string) {
    const enc = await this.findEncaissement(id);
    if (enc.isValidated) {
      throw new BadRequestException('Cet encaissement est déjà validé');
    }

    // A settlement-linked movement gets its FX entry from the settlement
    const needsFx = enc.currency !== 'TND' && !enc.settlementId;
    let tauxRealisation: string | undefined;
    let tauxReglement: string | undefined;
    if (needsFx) {
      tauxRealisation = enc.tauxRealisation != null
        ? rate6ToString(enc.tauxRealisation)
        : await this.resolveTauxRealisation(enc.currency, undefined, enc.affaireId, enc.dateEncaissement);
      if (enc.tauxReglement != null) {
        tauxReglement = rate6ToString(enc.tauxReglement);
      } else {
        // Settlement rate is the one of the actual bank value date when known
        const movement = enc.bankMovementId
          ? await this.prisma.bankMovement.findUnique({ where: { id: enc.bankMovementId }, select: { dateValeur: true } })
          : null;
        tauxReglement = await this.exchangeRates.resolve(enc.currency, undefined, movement?.dateValeur ?? enc.dateEncaissement);
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.encaissement.update({
        where: { id },
        data: {
          isValidated: true,
          validatedAt: new Date(),
          validatedByUserId: userId,
          ...(needsFx ? { tauxRealisation, tauxReglement } : {}),
        },
      });
      if (needsFx) {
        await this.fxService.compute({
          montantDevise: millimesToString(toMillimes(enc.montant)),
          currency: enc.currency,
          tauxRealisation: tauxRealisation!,
          tauxReglement: tauxReglement!,
          sourceType: 'encaissement',
          sourceId: id,
          affaireId: enc.affaireId ?? undefined,
        }, tx);
      }
      await tx.auditLog.create({
        data: { userId, action: 'ENCAISSEMENT_VALIDATED', entityType: 'Encaissement', entityId: id },
      });
      return updated;
    });
  }

  async deleteEncaissement(id: string) {
    const enc = await this.findEncaissement(id);

    // FIX (Finances pass): hard delete had no guards at all — deleting an
    // already-lettered, settled, or FX-journaled encaissement would either
    // FK-violate or silently orphan the referencing Lettrage/Settlement/
    // FxGainLoss/JournalEntry records.
    const lettrageCount = await this.prisma.lettrageItem.count({ where: { encaissementId: id, isLettre: true } });
    if (lettrageCount > 0) throw new BadRequestException('Impossible de supprimer un encaissement déjà lettré');
    if (enc.bankMovementId) throw new BadRequestException('Impossible de supprimer un encaissement rapproché à un mouvement bancaire');
    if (enc.settlementId) throw new BadRequestException('Impossible de supprimer un encaissement lié à un règlement');
    const fx = await this.prisma.fxGainLoss.findUnique({ where: { encaissementId: id } });
    if (fx) throw new BadRequestException('Impossible de supprimer un encaissement ayant généré un écart de change comptabilisé');
    if (enc.isValidated) throw new BadRequestException('Impossible de supprimer un encaissement validé');

    return this.prisma.encaissement.delete({ where: { id } });
  }

  // ── Décaissements ─────────────────────────────────────────────────

  async findDecaissements(filters: { affaireId?: string; page?: number; limit?: number }) {
    const { affaireId, page = 1, limit = 20 } = filters;
    const skip = (page - 1) * limit;
    const where: any = {};
    if (affaireId) where.affaireId = affaireId;
    const [data, total] = await Promise.all([
      this.prisma.decaissement.findMany({
        where,
        include: {
          bankMovement: { select: { id: true, isReconciled: true } },
          // FIX (Finances pass): include every party the [DB-RULE] allows on a
          // décaissement so the list can show the real beneficiary name for
          // CEDANTE / CO_COURTIER too, not only REASSUREUR.
          reassureur: { select: { id: true, code: true, raisonSociale: true } },
          cedante: { select: { id: true, code: true, raisonSociale: true } },
          coCourtier: { select: { id: true, code: true, raisonSociale: true } },
        },
        skip,
        take: limit,
        orderBy: { dateDecaissement: 'desc' },
      }),
      this.prisma.decaissement.count({ where }),
    ]);
    return { data, total, page, limit };
  }

  async findDecaissement(id: string) {
    // FIX (Finances pass): include the reinsurer code so the edit form can
    // repopulate its `reassureurCode` selector (the create DTO takes a code,
    // the row stores reassureurId).
    const dec = await this.prisma.decaissement.findUnique({
      where: { id },
      include: {
        reassureur: { select: { code: true, raisonSociale: true } },
        cedante: { select: { code: true, raisonSociale: true } },
        coCourtier: { select: { code: true, raisonSociale: true } },
      },
    });
    if (!dec) throw new NotFoundException('Décaissement introuvable');
    return dec;
  }

  async createDecaissement(dto: CreateDecaissementDto, userId?: string) {
    if (dto.idempotencyKey) {
      const existing = await this.prisma.decaissement.findUnique({ where: { idempotencyKey: dto.idempotencyKey } });
      if (existing) return existing;
    }
    const amountMillimes = toMillimes(dto.montant);
    if (amountMillimes <= 0n) throw new BadRequestException('Le montant du décaissement doit être strictement positif');
    const currency = (dto.currency ?? 'TND').trim().toUpperCase();
    const dateDecaissement = dto.dateDecaissement ? new Date(dto.dateDecaissement) : new Date();

    const reassureur = dto.reassureurId
      ? await this.prisma.reassureur.findUnique({ where: { id: dto.reassureurId }, select: { id: true } })
      : dto.reassureurCode
        ? await this.prisma.reassureur.findUnique({ where: { code: dto.reassureurCode }, select: { id: true } })
        : null;
    if ((dto.reassureurId || dto.reassureurCode) && !reassureur) {
      throw new BadRequestException(`Réassureur introuvable: ${dto.reassureurId ?? dto.reassureurCode}`);
    }

    // FIX (Finances pass): `reassureurId` + `coCourtId` were written for EVERY
    // partyType, violating [DB-RULE]. A CEDANTE decaissement (Client ARS step 2)
    // got no cedanteId. Now resolve + validate the single matching party FK.
    const partyFk = this.pickPartyFk(dto.partyType, {
      assureId: dto.assureId,
      cedanteId: dto.cedanteId,
      reassureurId: reassureur?.id,
      coCourtId: dto.coCourtId,
    });
    await this.assertAffaireCoherence(dto.affaireId, dto.partyType, partyFk.cedanteId, currency);

    const tauxReglement = await this.exchangeRates.resolve(currency, dto.tauxReglement, dateDecaissement);
    const tauxRealisation = await this.resolveTauxRealisation(currency, dto.tauxRealisation, dto.affaireId, dateDecaissement);
    const montantTnd = this.toTnd(amountMillimes, currency, tauxRealisation);

    const reference = await this.sequence.next('DECAISSEMENT');

    let dec;
    try {
      dec = await this.prisma.decaissement.create({
        data: {
          reference,
          affaireId: dto.affaireId,
          sinistreId: dto.sinistreId,
          partyType: dto.partyType,
          nature: dto.nature as FinancialMovementNature | undefined,
          ...partyFk,
          montant: millimesToString(amountMillimes),
          currency,
          tauxRealisation,
          tauxReglement,
          montantTnd,
          flowStep: this.toFlowStep(dto.stepNumber),
          description: dto.description,
          dateDecaissement,
          createdByUserId: userId,
          idempotencyKey: dto.idempotencyKey,
        },
      });
    } catch (error: any) {
      if (dto.idempotencyKey && error?.code === 'P2002') {
        dec = await this.prisma.decaissement.findUnique({ where: { idempotencyKey: dto.idempotencyKey } });
        if (dec) return dec;
      }
      this.rethrowPrismaError(error);
    }

    // FIX (Finances pass): AML screening previously only ran on
    // encaissements — wires OUT to reinsurers/co-courtiers were never
    // screened at all.
    const amlResult = await this.aml.checkDecaissement(dec!.id);
    return { ...dec!, amlFlagged: amlResult.flagged, amlReason: amlResult.reason };
  }

  async updateDecaissement(id: string, dto: UpdateDecaissementDto) {
    const existing = await this.findDecaissement(id);
    if (existing.statut !== DecaissementStatut.BROUILLON) {
      throw new BadRequestException('Seul un décaissement en brouillon peut être modifié');
    }
    if (existing.bankMovementId || existing.settlementId || existing.ordrePaiementId) {
      throw new BadRequestException('Un décaissement rapproché, lié ou ordonné ne peut plus être modifié');
    }

    let reassureurId = existing.reassureurId;
    if (dto.reassureurId || dto.reassureurCode) {
      const reassureur = dto.reassureurId
        ? await this.prisma.reassureur.findUnique({ where: { id: dto.reassureurId }, select: { id: true } })
        : await this.prisma.reassureur.findUnique({ where: { code: dto.reassureurCode! }, select: { id: true } });
      if (!reassureur) throw new BadRequestException(`Réassureur introuvable: ${dto.reassureurId ?? dto.reassureurCode}`);
      reassureurId = reassureur.id;
    }
    const partyType = dto.partyType ?? existing.partyType;
    const hasPartyUpdate = dto.partyType !== undefined || dto.assureId !== undefined || dto.cedanteId !== undefined
      || dto.reassureurId !== undefined || dto.reassureurCode !== undefined || dto.coCourtId !== undefined;
    let partyData: Record<string, unknown> = {};
    if (hasPartyUpdate) {
      // Null every party FK first so a partyType switch leaves no stale FK
      partyData = {
        assureId: null,
        cedanteId: null,
        reassureurId: null,
        coCourtId: null,
        ...this.pickPartyFk(partyType, {
          assureId: dto.assureId ?? (partyType === 'ASSURE' ? existing.assureId : undefined),
          cedanteId: dto.cedanteId ?? (partyType === 'CEDANTE' ? existing.cedanteId : undefined),
          reassureurId: partyType === 'REASSUREUR' ? reassureurId : undefined,
          coCourtId: dto.coCourtId ?? (partyType === 'CO_COURTIER' ? existing.coCourtId : undefined),
        }),
      };
    }

    const amountMillimes = dto.montant !== undefined ? toMillimes(dto.montant) : toMillimes(existing.montant);
    if (amountMillimes <= 0n) throw new BadRequestException('Le montant du décaissement doit être strictement positif');
    const currency = (dto.currency ?? existing.currency).trim().toUpperCase();
    const date = dto.dateDecaissement ? new Date(dto.dateDecaissement) : existing.dateDecaissement;
    const affaireId = dto.affaireId !== undefined ? dto.affaireId : existing.affaireId;
    const currencyChanged = currency !== existing.currency;
    const dateChanged = !this.sameDay(date, existing.dateDecaissement);
    const affaireChanged = affaireId !== existing.affaireId;

    if (currencyChanged || affaireChanged || hasPartyUpdate) {
      const cedanteId = hasPartyUpdate ? (partyData.cedanteId as string | null) : existing.cedanteId;
      await this.assertAffaireCoherence(affaireId, partyType, cedanteId, currency);
    }

    // Rates are resolved at the payment date (never "today"), and stored values
    // are kept unless something that determines them changed
    const tauxReglement = dto.tauxReglement === undefined
      && !currencyChanged && !dateChanged
      && existing.tauxReglement != null
      ? rate6ToString(existing.tauxReglement)
      : await this.exchangeRates.resolve(currency, dto.tauxReglement, date);
    const tauxRealisation = dto.tauxRealisation === undefined
      && !currencyChanged && !dateChanged && !affaireChanged
      && existing.tauxRealisation != null
      ? rate6ToString(existing.tauxRealisation)
      : await this.resolveTauxRealisation(currency, dto.tauxRealisation, affaireId, date);
    const montantTnd = this.toTnd(amountMillimes, currency, tauxRealisation);

    try {
      return await this.prisma.decaissement.update({
        where: { id },
        data: {
          ...partyData,
          ...(dto.affaireId !== undefined ? { affaireId: dto.affaireId } : {}),
          ...(dto.sinistreId !== undefined ? { sinistreId: dto.sinistreId } : {}),
          ...(dto.partyType !== undefined ? { partyType: dto.partyType } : {}),
          ...(dto.nature !== undefined ? { nature: dto.nature as FinancialMovementNature } : {}),
          montant: millimesToString(amountMillimes),
          currency,
          tauxRealisation,
          tauxReglement,
          montantTnd,
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.dateDecaissement !== undefined ? { dateDecaissement: date } : {}),
          ...(dto.stepNumber !== undefined ? { flowStep: this.toFlowStep(dto.stepNumber) } : {}),
        },
      });
    } catch (error: any) {
      this.rethrowPrismaError(error);
    }
  }

  /**
   * FIX (Finances pass): was `data: { ... }` — the `niveau` parameter was
   * accepted and silently discarded, and nothing transitioned.
   * Single-level approval implemented for real (BROUILLON -> APPROUVE);
   * if ARS's process needs N-level sign-off, extend with a counter rather
   * than re-deriving from scratch.
   */
  async approveDecaissement(id: string, niveau: number | undefined, userId: string, note?: string) {
    const dec = await this.findDecaissement(id);
    if (dec.statut !== DecaissementStatut.BROUILLON) {
      throw new BadRequestException('Seul un décaissement en brouillon peut être approuvé');
    }
    const updated = await this.prisma.decaissement.update({
      where: { id },
      data: { statut: DecaissementStatut.APPROUVE, approvedAt: new Date(), approvedByUserId: userId },
    });
    await this.prisma.auditLog.create({
      data: {
        userId, action: 'DECAISSEMENT_APPROVED', entityType: 'Decaissement', entityId: id,
        before: { statut: dec.statut }, after: { statut: DecaissementStatut.APPROUVE, niveau, note },
      },
    });
    return updated;
  }

  /** NEW (Finances pass): complement to approve — no reject path existed. */
  async rejectDecaissement(id: string, motif: string, userId: string) {
    const dec = await this.findDecaissement(id);
    if (dec.statut === DecaissementStatut.EXECUTE) {
      throw new BadRequestException('Un décaissement déjà exécuté ne peut plus être rejeté');
    }
    if (dec.statut === DecaissementStatut.REJETE) {
      throw new BadRequestException('Ce décaissement est déjà rejeté');
    }
    const updated = await this.prisma.decaissement.update({
      where: { id },
      data: { statut: DecaissementStatut.REJETE, rejectionReason: motif },
    });
    await this.prisma.auditLog.create({
      data: {
        userId, action: 'DECAISSEMENT_REJECTED', entityType: 'Decaissement', entityId: id,
        before: { statut: dec.statut }, after: { statut: DecaissementStatut.REJETE, motif },
      },
    });
    return updated;
  }

  /**
   * FIX (Finances pass): was `data: { ... }` — no-op.
   * Execution is when the money leaves, so the FX gain/loss is posted here.
   */
  async executeDecaissement(id: string, userId?: string) {
    const dec = await this.findDecaissement(id);
    if (dec.statut !== DecaissementStatut.APPROUVE) {
      throw new BadRequestException('Le décaissement doit être approuvé avant exécution');
    }

    const needsFx = dec.currency !== 'TND' && !dec.settlementId;
    let tauxRealisation: string | undefined;
    let tauxReglement: string | undefined;
    if (needsFx) {
      tauxRealisation = dec.tauxRealisation != null
        ? rate6ToString(dec.tauxRealisation)
        : await this.resolveTauxRealisation(dec.currency, undefined, dec.affaireId, dec.dateDecaissement);
      tauxReglement = dec.tauxReglement != null
        ? rate6ToString(dec.tauxReglement)
        : await this.exchangeRates.resolve(dec.currency, undefined, dec.dateDecaissement);
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.decaissement.update({
        where: { id },
        data: {
          statut: DecaissementStatut.EXECUTE,
          executedAt: new Date(),
          executedByUserId: userId,
          ...(needsFx ? { tauxRealisation, tauxReglement } : {}),
        },
      });
      if (needsFx) {
        await this.fxService.compute({
          montantDevise: millimesToString(toMillimes(dec.montant)),
          currency: dec.currency,
          tauxRealisation: tauxRealisation!,
          tauxReglement: tauxReglement!,
          sourceType: 'decaissement',
          sourceId: id,
          affaireId: dec.affaireId ?? undefined,
        }, tx);
      }
      if (userId) {
        await tx.auditLog.create({
          data: {
            userId, action: 'DECAISSEMENT_EXECUTED', entityType: 'Decaissement', entityId: id,
            before: { statut: dec.statut }, after: { statut: DecaissementStatut.EXECUTE },
          },
        });
      }
      return updated;
    });
  }

  async deleteDecaissement(id: string) {
    const dec = await this.findDecaissement(id);

    if (dec.statut !== DecaissementStatut.BROUILLON) {
      throw new BadRequestException('Seul un décaissement en brouillon peut être supprimé');
    }
    if (dec.bankMovementId) throw new BadRequestException('Impossible de supprimer un décaissement rapproché à un mouvement bancaire');
    if (dec.settlementId) throw new BadRequestException('Impossible de supprimer un décaissement lié à un règlement');
    if (dec.ordrePaiementId) throw new BadRequestException('Impossible de supprimer un décaissement lié à un ordre de paiement');
    const fx = await this.prisma.fxGainLoss.findUnique({ where: { decaissementId: id } });
    if (fx) throw new BadRequestException('Impossible de supprimer un décaissement ayant généré un écart de change comptabilisé');

    return this.prisma.decaissement.delete({ where: { id } });
  }

  // ── Commissions (read-only views into AffaireReassureur) ───────────
  //
  // FIX (Finances pass): createCommission(data: any) was REMOVED. It called
  // prisma.affaireReassureur.create({ data }) directly on fully unvalidated
  // input — bypassing CommissionCalculatorService.validateShares()'s
  // 100%-sum invariant that the Affaires module enforces everywhere else,
  // and risking a duplicate/garbage row on an existing affaire's
  // participation table. AffaireReassureur rows must only ever be created
  // through AffairesService (Affaires module). This section is read + a
  // real markCommissionPaid() only.

  async findCommissions(filters: { affaireId?: string; reassureurId?: string; paid?: 'paid' | 'unpaid'; page?: number; limit?: number }) {
    const { affaireId, reassureurId, paid, page = 1, limit = 20 } = filters;
    const skip = (page - 1) * limit;
    const where: any = {};
    if (affaireId) where.affaireId = affaireId;
    if (reassureurId) where.reassureurId = reassureurId;
    // FIX (Finances pass): the old `type`/`statut` query params were dead —
    // AffaireReassureur has no such columns; they never filtered anything.
    // Replaced with filters that map to real fields.
    if (paid === 'paid') where.commissionPaidAt = { not: null };
    if (paid === 'unpaid') where.commissionPaidAt = null;

    const [data, total] = await Promise.all([
      this.prisma.affaireReassureur.findMany({
        where,
        include: { reassureur: true, affaire: { select: { numero: true, currency: true } } },
        skip, take: limit, orderBy: { affaire: { createdAt: 'desc' } },
      }),
      this.prisma.affaireReassureur.count({ where }),
    ]);
    return { data, total, page, limit };
  }

  async findCommission(id: string) {
    const c = await this.prisma.affaireReassureur.findUnique({
      where: { id },
      include: { reassureur: true, affaire: { select: { numero: true, currency: true } } },
    });
    if (!c) throw new NotFoundException('Commission introuvable');
    return c;
  }

  /**
   * FIX (Finances pass): was `data: { ... }` — a no-op, since no field
   * existed on AffaireReassureur to record it. Now real, and cross-checks
   * the decaissement actually corresponds to this reinsurer.
   * One decaissement may cover several commission lines (batch payout).
   */
  async markCommissionPaid(id: string, decaissementId: string, userId?: string) {
    const commission = await this.findCommission(id);
    if (commission.commissionPaidAt) {
      throw new BadRequestException('Cette commission est déjà marquée comme payée');
    }
    const dec = await this.prisma.decaissement.findUnique({ where: { id: decaissementId } });
    if (!dec) throw new NotFoundException('Décaissement introuvable');
    if (dec.reassureurId !== commission.reassureurId) {
      throw new BadRequestException('Ce décaissement ne correspond pas au réassureur de cette commission');
    }
    if (dec.statut !== DecaissementStatut.EXECUTE) {
      throw new BadRequestException('Le décaissement doit être exécuté');
    }
    if (dec.affaireId !== commission.affaireId) {
      throw new BadRequestException('Ce décaissement ne correspond pas à l’affaire de cette commission');
    }

    const updated = await this.prisma.affaireReassureur.update({
      where: { id },
      data: { commissionPaidAt: dec.dateDecaissement, commissionDecaissementId: decaissementId },
    });

    if (userId) {
      await this.prisma.auditLog.create({
        data: {
          userId, action: 'COMMISSION_MARKED_PAID', entityType: 'AffaireReassureur', entityId: id,
          after: { decaissementId },
        },
      });
    }

    return updated;
  }

  /** FIX (Finances pass): `period` was accepted but never actually used to filter anything. */
  async getCommissionStatement(cedanteId: string, period: string) {
    const cedante = await this.prisma.cedante.findUnique({ where: { id: cedanteId } });
    if (!cedante) throw new NotFoundException('Cédante introuvable');

    const { start, end } = this.parsePeriod(period);

    const lines = await this.prisma.affaireReassureur.findMany({
      where: { affaire: { cedanteId, createdAt: { gte: start, lte: end } } },
      include: { reassureur: { select: { code: true, raisonSociale: true } }, affaire: { select: { numero: true, type: true } } },
      orderBy: { affaire: { createdAt: 'asc' } },
    });

    const totalPrimeBruteMillimes = sumMillimes(lines.map((l) => toMillimes(l.primeBrute ?? '0')));
    const totalCommissionArsMillimes = sumMillimes(lines.map((l) => toMillimes(l.commissionArs ?? '0')));
    const totalPrimeBrute = Number(millimesToString(totalPrimeBruteMillimes));
    const totalCommissionArs = Number(millimesToString(totalCommissionArsMillimes));

    return {
      cedante: { code: cedante.code, raisonSociale: cedante.raisonSociale },
      period, periodStart: start, periodEnd: end,
      lines, totalPrimeBrute, totalCommissionArs,
    };
  }

  /** Accepts AAAA, AAAA-MM, AAAA-Qn (quarter) and AAAA-Sn (semester). */
  private parsePeriod(period: string): { start: Date; end: Date } {
    const parts = period.split('-');
    const year = parseInt(parts[0], 10);
    if (isNaN(year)) throw new BadRequestException('Format de période invalide (attendu: AAAA, AAAA-MM, AAAA-Qn ou AAAA-Sn)');
    if (parts.length === 1) {
      return { start: new Date(`${year}-01-01`), end: new Date(`${year}-12-31T23:59:59`) };
    }
    const block = /^([QS])(\d)$/i.exec(parts[1]);
    if (block) {
      const months = block[1].toUpperCase() === 'Q' ? 3 : 6;
      const index = parseInt(block[2], 10);
      if (index < 1 || index > 12 / months) throw new BadRequestException('Trimestre ou semestre invalide');
      return {
        start: new Date(year, (index - 1) * months, 1),
        end: new Date(year, index * months, 0, 23, 59, 59),
      };
    }
    const month = parseInt(parts[1], 10);
    if (isNaN(month) || month < 1 || month > 12) throw new BadRequestException('Mois invalide');
    return { start: new Date(year, month - 1, 1), end: new Date(year, month, 0, 23, 59, 59) };
  }

  // ── Reports ──────────────────────────────────────────────────────

  async getCashFlowReport(startDate: string, endDate: string) {
    const start = new Date(startDate);
    const end = new Date(endDate);

    const [encaissements, decaissements] = await Promise.all([
      this.prisma.encaissement.aggregate({
        where: { dateEncaissement: { gte: start, lte: end }, isValidated: true },
        _count: { id: true },
        _sum: { montantTnd: true },
      }),
      this.prisma.decaissement.aggregate({
        where: {
          dateDecaissement: { gte: start, lte: end },
          statut: { in: [DecaissementStatut.APPROUVE, DecaissementStatut.EXECUTE] },
        },
        _count: { id: true },
        _sum: { montantTnd: true },
      }),
    ]);

    // FIX (Finances pass): reports aggregated `montant` (the raw devise amount),
    // so a TND encaissement and a EUR decaissement were added together as if
    // they were the same unit. Aggregate `montantTnd` (the TND equivalent already
    // computed at creation) so the cash-flow / aging / balance figures are a
    // consistent single-currency total.
    const totalEncaissementsMillimes = encaissements._sum.montantTnd
      ? toMillimes(encaissements._sum.montantTnd)
      : 0n;
    const totalDecaissementsMillimes = decaissements._sum.montantTnd
      ? toMillimes(decaissements._sum.montantTnd)
      : 0n;
    const soldeNetMillimes = totalEncaissementsMillimes - totalDecaissementsMillimes;

    return {
      totalEncaissements: Number(millimesToString(totalEncaissementsMillimes)),
      totalDecaissements: Number(millimesToString(totalDecaissementsMillimes)),
      soldeNet: Number(millimesToString(soldeNetMillimes)),
      encaissements: encaissements._count.id,
      decaissements: decaissements._count.id,
    };
  }

  /**
   * Aging of open items (CDC p.23), bucketed by days overdue.
   * créances = unpaid CESSION_CEDANTE bordereaux, dettes = unpaid CESSION_REASSUREUR.
   * Due date = dateLimitePaiement, else dateEmission.
   */
  async getAgingReport(type: 'creances' | 'dettes', filters: { cedanteId?: string; reassureurId?: string } = {}) {
    const now = new Date();
    const bordereaux = await this.prisma.bordereau.findMany({
      where: {
        type: type === 'creances' ? BordereauType.CESSION_CEDANTE : BordereauType.CESSION_REASSUREUR,
        statut: { in: [BordereauStatut.VALIDE, BordereauStatut.EMIS, BordereauStatut.ACQUITTE] },
        ...(filters.cedanteId ? { cedanteId: filters.cedanteId } : {}),
        ...(filters.reassureurId ? { reassureurId: filters.reassureurId } : {}),
      },
      select: {
        id: true, numero: true, currency: true, montantTotal: true, montantNet: true, montantRegle: true,
        dateEmission: true, dateLimitePaiement: true, cedanteId: true, reassureurId: true,
        affaire: { select: { roe: true, currency: true } },
      },
    });

    const ranges = [
      { label: '0-30 jours', min: 0, max: 30 },
      { label: '31-60 jours', min: 31, max: 60 },
      { label: '61-90 jours', min: 61, max: 90 },
      { label: '90+ jours', min: 91, max: Number.MAX_SAFE_INTEGER },
    ];
    const totals = ranges.map(() => ({ count: 0, millimes: 0n }));
    let nonEchuMillimes = 0n;
    let nonEchuCount = 0;
    const rateCache = new Map<string, string>();
    const items = [];

    for (const b of bordereaux) {
      const open = toMillimes(b.montantNet ?? b.montantTotal ?? '0') - toMillimes(b.montantRegle);
      if (open <= 0n) continue;

      let rate = '1.000000';
      if (b.currency !== 'TND') {
        if (b.affaire?.roe != null && b.affaire.currency === b.currency) {
          rate = rate6ToString(b.affaire.roe);
        } else {
          const key = `${b.currency}|${b.dateEmission.toISOString().slice(0, 10)}`;
          rate = rateCache.get(key) ?? await this.exchangeRates.resolve(b.currency, undefined, b.dateEmission);
          rateCache.set(key, rate);
        }
      }
      const openTnd = toMillimes(this.toTnd(open, b.currency, rate));
      const dueDate = b.dateLimitePaiement ?? b.dateEmission;
      const joursRetard = Math.floor((now.getTime() - dueDate.getTime()) / 86400000);

      if (joursRetard < 0) {
        nonEchuCount += 1;
        nonEchuMillimes += openTnd;
      } else {
        const index = ranges.findIndex((r) => joursRetard >= r.min && joursRetard <= r.max);
        totals[index].count += 1;
        totals[index].millimes += openTnd;
      }
      items.push({
        bordereauId: b.id,
        numero: b.numero,
        cedanteId: b.cedanteId,
        reassureurId: b.reassureurId,
        currency: b.currency,
        montantOuvert: Number(millimesToString(open)),
        montantOuvertTnd: Number(millimesToString(openTnd)),
        dateEcheance: dueDate,
        joursRetard: Math.max(joursRetard, 0),
        enRetard: joursRetard > 0,
      });
    }

    return {
      ranges: ranges.map((r, i) => ({
        label: r.label,
        count: totals[i].count,
        montant: Number(millimesToString(totals[i].millimes)),
      })),
      nonEchu: { count: nonEchuCount, montant: Number(millimesToString(nonEchuMillimes)) },
      items: items.sort((a, b) => b.joursRetard - a.joursRetard),
    };
  }

  async getBalanceForAffaire(affaireId: string) {
    const [encTotal, decTotal] = await Promise.all([
      this.prisma.encaissement.aggregate({ where: { affaireId, isValidated: true }, _sum: { montantTnd: true } }),
      this.prisma.decaissement.aggregate({
        where: { affaireId, statut: { in: [DecaissementStatut.APPROUVE, DecaissementStatut.EXECUTE] } },
        _sum: { montantTnd: true },
      }),
    ]);
    const encaisseMillimes = encTotal._sum.montantTnd ? toMillimes(encTotal._sum.montantTnd) : 0n;
    const decaisseMillimes = decTotal._sum.montantTnd ? toMillimes(decTotal._sum.montantTnd) : 0n;
    const soldeMillimes = encaisseMillimes - decaisseMillimes;
    return {
      affaireId,
      encaisse: Number(millimesToString(encaisseMillimes)),
      decaisse: Number(millimesToString(decaisseMillimes)),
      solde: Number(millimesToString(soldeMillimes)),
    };
  }

  // ── Helpers ──────────────────────────────────────────────────────

  private toTnd(amountMillimes: bigint, currency: string, taux: string): string {
    return currency !== 'TND'
      ? millimesToString(fxToTndMillimes(millimesToString(amountMillimes), taux))
      : millimesToString(amountMillimes);
  }

  /**
   * Explicit rate, else affaire.roe. roe is mandatory once the affaire has left
   * EN_COTATION; otherwise the BCT rate at dateComptabilisation (or `date`).
   */
  private async resolveTauxRealisation(
    currency: string,
    explicit: Parameters<ExchangeRateResolverService['resolve']>[1],
    affaireId: string | null | undefined,
    date: Date,
  ): Promise<string> {
    if (currency !== 'TND' && explicit === undefined && affaireId) {
      const affaire = await this.prisma.affaire.findUnique({
        where: { id: affaireId },
        select: { roe: true, statut: true, dateComptabilisation: true },
      });
      if (affaire?.roe != null) return rate6ToString(affaire.roe);
      if (affaire && affaire.statut !== AffaireStatut.EN_COTATION) {
        throw new BadRequestException('Taux de réalisation (ROE) manquant sur l’affaire — renseignez-le avant de continuer');
      }
      return this.exchangeRates.resolve(currency, undefined, affaire?.dateComptabilisation ?? date);
    }
    return this.exchangeRates.resolve(currency, explicit, date);
  }

  /** The affaire must exist, share the currency and, for a cédante payment, the cédante. */
  private async assertAffaireCoherence(
    affaireId: string | null | undefined,
    partyType: FinancialPartyType,
    cedanteId: string | null | undefined,
    currency: string,
  ): Promise<void> {
    if (!affaireId) return;
    const affaire = await this.prisma.affaire.findUnique({
      where: { id: affaireId },
      select: { cedanteId: true, currency: true },
    });
    if (!affaire) throw new BadRequestException(`Affaire introuvable: ${affaireId}`);
    if (affaire.currency !== currency) {
      throw new BadRequestException(`La devise (${currency}) diffère de celle de l’affaire (${affaire.currency})`);
    }
    if (partyType === 'CEDANTE' && cedanteId !== affaire.cedanteId) {
      throw new BadRequestException('La cédante ne correspond pas à celle de l’affaire');
    }
  }

  private rethrowPrismaError(error: any): never {
    if (error?.code === 'P2003') {
      throw new BadRequestException('Référence invalide : un élément lié (affaire, sinistre, partie…) est introuvable');
    }
    throw error;
  }

  /**
   * [DB-RULE] Encaissement/Decaissement: "exactly the party FK matching partyType
   * is set." Returns only the one FK that matches partyType, and throws if that
   * FK is missing or if any other party FK was also supplied (which would leave
   * the row with two parties, or none). Keeps the party column honest instead of
   * letting a caller write cedanteId on an ASSURE receipt.
   */
  private pickPartyFk(
    partyType: FinancialPartyType,
    fk: { assureId?: string; cedanteId?: string; reassureurId?: string; coCourtId?: string },
  ): { assureId?: string; cedanteId?: string; reassureurId?: string; coCourtId?: string } {
    const fieldByParty: Record<FinancialPartyType, 'assureId' | 'cedanteId' | 'reassureurId' | 'coCourtId'> = {
      ASSURE: 'assureId',
      CEDANTE: 'cedanteId',
      REASSUREUR: 'reassureurId',
      CO_COURTIER: 'coCourtId',
    };
    const expected = fieldByParty[partyType];
    const provided = (Object.keys(fk) as (keyof typeof fk)[])
      .filter((k) => fk[k] !== undefined && fk[k] !== null && fk[k] !== '');
    if (!fk[expected]) {
      throw new BadRequestException(`partyType « ${partyType} » requiert « ${expected} » renseigné`);
    }
    const conflicting = provided.filter((k) => k !== expected);
    if (conflicting.length > 0) {
      throw new BadRequestException(
        `Un seul FK de partie est autorisé pour partyType « ${partyType} » (renseigné en plus: ${conflicting.join(', ')}).`,
      );
    }
    return { [expected]: fk[expected] };
  }

  private toFlowStep(stepNumber?: number): FluxFacStep | undefined {
    if (stepNumber === undefined) return undefined;
    const steps: Record<number, FluxFacStep> = {
      1: FluxFacStep.ENC_ASSURE,
      2: FluxFacStep.DEC_CEDANTE_100,
      3: FluxFacStep.ENC_CEDANTE_NET,
      4: FluxFacStep.DEC_REASSUREURS,
    };
    const flowStep = steps[stepNumber];
    if (!flowStep) {
      throw new BadRequestException('stepNumber doit être compris entre 1 et 4');
    }
    return flowStep;
  }

  private sameDay(a: Date, b: Date): boolean {
    return a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);
  }
}