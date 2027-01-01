import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { DecaissementStatut, FinancialPartyType, FluxFacStep } from '@prisma/client';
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
    const enc = await this.prisma.encaissement.findUnique({ where: { id }, include: { affaire: true, cedante: true } });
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
    const reference = await this.sequence.next('ENCAISSEMENT');
    const currency = dto.currency ?? 'TND';
    const dateEncaissement = dto.dateEncaissement ? new Date(dto.dateEncaissement) : new Date();

    // FIX (Finances pass): tauxRealisation previously defaulted to `1` for
    // ANY unsupplied rate, including foreign currencies — silently treating
    // e.g. an EUR encaissement as 1:1 with TND if the caller forgot to pass
    // a rate. Now resolved from the BCT ExchangeRate referential when not
    // explicitly supplied, and throws a clear error if no rate exists
    // rather than silently defaulting.
    const tauxRealisation = await this.exchangeRates.resolve(currency, dto.tauxRealisation, dateEncaissement);
    const montantTnd = currency !== 'TND'
      ? millimesToString(fxToTndMillimes(millimesToString(amountMillimes), tauxRealisation))
      : millimesToString(amountMillimes);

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

    let enc;
    try {
      enc = await this.prisma.encaissement.create({
        data: {
        reference,
        affaireId: dto.affaireId,
        sinistreId: dto.sinistreId,
        partyType: dto.partyType,
        ...partyFk,
        montant: millimesToString(amountMillimes),
        currency,
        tauxRealisation,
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
      throw error;
    }

    const amlResult = await this.aml.checkEncaissement(enc.id);
    return { ...enc, amlFlagged: amlResult.flagged, amlReason: amlResult.reason };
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
      partyData = this.pickPartyFk(partyType, {
        assureId: dto.assureId ?? (partyType === 'ASSURE' ? existing.assureId : undefined),
        cedanteId: dto.cedanteId ?? (partyType === 'CEDANTE' ? existing.cedanteId : undefined),
        reassureurId: dto.reassureurId ?? (partyType === 'REASSUREUR' ? existing.reassureurId : undefined),
        coCourtId: dto.coCourtId ?? (partyType === 'CO_COURTIER' ? existing.coCourtId : undefined),
      });
    }

    const amountMillimes = dto.montant !== undefined ? toMillimes(dto.montant) : toMillimes(existing.montant);
    if (amountMillimes <= 0n) throw new BadRequestException('Le montant de l’encaissement doit être strictement positif');
    const currency = dto.currency ?? existing.currency;
    const date = dto.dateEncaissement ? new Date(dto.dateEncaissement) : existing.dateEncaissement;
    const tauxRealisation = await this.exchangeRates.resolve(
      currency,
      dto.tauxRealisation,
      date,
    );
    const montantTnd = currency !== 'TND'
      ? millimesToString(fxToTndMillimes(millimesToString(amountMillimes), tauxRealisation))
      : millimesToString(amountMillimes);

    return this.prisma.encaissement.update({
      where: { id },
      data: {
        ...partyData,
        ...(dto.affaireId !== undefined ? { affaireId: dto.affaireId } : {}),
        ...(dto.sinistreId !== undefined ? { sinistreId: dto.sinistreId } : {}),
        ...(dto.partyType !== undefined ? { partyType: dto.partyType } : {}),
        montant: millimesToString(amountMillimes),
        currency,
        tauxRealisation,
        montantTnd,
        ...(dto.dateEncaissement !== undefined ? { dateEncaissement: date } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.stepNumber !== undefined ? { flowStep: this.toFlowStep(dto.stepNumber) } : {}),
      },
    });
  }

  /**
   * FIX (Finances pass): was `data: { ... }` — a literal no-op despite
   * being gated behind FINANCES_APPROVE. Now uses the new
   * isValidated/validatedAt/validatedByUserId fields for real.
   */
  async validateEncaissement(id: string, userId: string) {
    const enc = await this.findEncaissement(id);
    if (enc.isValidated) {
      throw new BadRequestException('Cet encaissement est déjà validé');
    }
    const updated = await this.prisma.encaissement.update({
      where: { id },
      data: { isValidated: true, validatedAt: new Date(), validatedByUserId: userId },
    });
    await this.prisma.auditLog.create({
      data: { userId, action: 'ENCAISSEMENT_VALIDATED', entityType: 'Encaissement', entityId: id },
    });
    return updated;
  }

  async deleteEncaissement(id: string) {
    const enc = await this.findEncaissement(id);

    // FIX (Finances pass): hard delete had no guards at all — deleting an
    // already-lettered, settled, or FX-journaled encaissement would either
    // FK-violate or silently orphan the referencing Lettrage/Settlement/
    // FxGainLoss/JournalEntry records.
    const lettrageCount = await this.prisma.lettrageItem.count({ where: { encaissementId: id, isLettre: true } });
    if (lettrageCount > 0) throw new BadRequestException('Impossible de supprimer un encaissement déjà lettré');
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
      include: { reassureur: { select: { code: true } } },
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
    const reference = await this.sequence.next('DECAISSEMENT');
    const currency = dto.currency ?? 'TND';
    const now = dto.dateDecaissement ? new Date(dto.dateDecaissement) : new Date();

    const tauxReglement = await this.exchangeRates.resolve(currency, dto.tauxReglement, now);
    let tauxRealisation: string = '1.000000';
    if (dto.affaireId) {
      const affaire = await this.prisma.affaire.findUnique({ where: { id: dto.affaireId }, select: { roe: true } });
      tauxRealisation = currency === 'TND'
        ? '1.000000'
        : affaire?.roe != null
          ? rate6ToString(affaire.roe)
          : await this.exchangeRates.resolve(currency, undefined, now);
    } else if (currency !== 'TND') {
      tauxRealisation = await this.exchangeRates.resolve(currency, undefined, now);
    }
    const montantTnd = currency !== 'TND'
      ? millimesToString(fxToTndMillimes(millimesToString(amountMillimes), tauxReglement))
      : millimesToString(amountMillimes);
    const reassureur = dto.reassureurCode
      ? await this.prisma.reassureur.findUnique({ where: { code: dto.reassureurCode }, select: { id: true } })
      : null;
    if (dto.reassureurCode && !reassureur) {
      throw new BadRequestException(`Réassureur introuvable: ${dto.reassureurCode}`);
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

    let dec;
    try {
      dec = await this.prisma.decaissement.create({
        data: {
        reference,
        affaireId: dto.affaireId,
        sinistreId: dto.sinistreId,
        partyType: dto.partyType,
        ...partyFk,
        montant: millimesToString(amountMillimes),
        currency,
        tauxRealisation,
        tauxReglement,
        montantTnd,
        flowStep: this.toFlowStep(dto.stepNumber),
        description: dto.description,
        dateDecaissement: now,
        createdByUserId: userId,
        idempotencyKey: dto.idempotencyKey,
        },
      });
    } catch (error: any) {
      if (dto.idempotencyKey && error?.code === 'P2002') {
        dec = await this.prisma.decaissement.findUnique({ where: { idempotencyKey: dto.idempotencyKey } });
        if (dec) return dec;
      }
      throw error;
    }

    // FIX (Finances pass): AML screening previously only ran on
    // encaissements — wires OUT to reinsurers/co-courtiers were never
    // screened at all.
    const amlResult = await this.aml.checkDecaissement(dec.id);
    return { ...dec, amlFlagged: amlResult.flagged, amlReason: amlResult.reason };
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
    if (dto.reassureurCode) {
      const reassureur = await this.prisma.reassureur.findUnique({ where: { code: dto.reassureurCode }, select: { id: true } });
      if (!reassureur) throw new BadRequestException(`Réassureur introuvable: ${dto.reassureurCode}`);
      reassureurId = reassureur.id;
    }
    const partyType = dto.partyType ?? existing.partyType;
    const partyInputs = {
      assureId: dto.assureId,
      cedanteId: dto.cedanteId,
      reassureurId,
      coCourtId: dto.coCourtId,
    };
    const hasPartyUpdate = dto.partyType !== undefined || dto.assureId !== undefined || dto.cedanteId !== undefined
      || dto.reassureurCode !== undefined || dto.coCourtId !== undefined;
    let partyData: Record<string, unknown> = {};
    if (hasPartyUpdate) {
      partyData = this.pickPartyFk(partyType, {
        assureId: dto.assureId ?? (partyType === 'ASSURE' ? existing.assureId : undefined),
        cedanteId: dto.cedanteId ?? (partyType === 'CEDANTE' ? existing.cedanteId : undefined),
        reassureurId: partyType === 'REASSUREUR' ? reassureurId : undefined,
        coCourtId: dto.coCourtId ?? (partyType === 'CO_COURTIER' ? existing.coCourtId : undefined),
      });
    }

    const amountMillimes = dto.montant !== undefined ? toMillimes(dto.montant) : toMillimes(existing.montant);
    if (amountMillimes <= 0n) throw new BadRequestException('Le montant du décaissement doit être strictement positif');
    const currency = dto.currency ?? existing.currency;
    const now = new Date();
    const tauxReglement = await this.exchangeRates.resolve(currency, dto.tauxReglement, now);
    let tauxRealisation = existing.tauxRealisation != null
      ? rate6ToString(existing.tauxRealisation)
      : '1.000000';
    if (dto.tauxRealisation !== undefined) {
      tauxRealisation = dto.tauxRealisation;
    } else if (currency !== 'TND') {
      const affaireId = dto.affaireId ?? existing.affaireId;
      if (affaireId) {
        const affaire = await this.prisma.affaire.findUnique({ where: { id: affaireId }, select: { roe: true } });
        if (affaire?.roe != null) tauxRealisation = rate6ToString(affaire.roe);
      }
    }
    const montantTnd = currency !== 'TND'
      ? millimesToString(fxToTndMillimes(millimesToString(amountMillimes), tauxReglement))
      : millimesToString(amountMillimes);

    return this.prisma.decaissement.update({
      where: { id },
      data: {
        ...partyData,
        ...(dto.affaireId !== undefined ? { affaireId: dto.affaireId } : {}),
        ...(dto.sinistreId !== undefined ? { sinistreId: dto.sinistreId } : {}),
        ...(dto.partyType !== undefined ? { partyType: dto.partyType } : {}),
        montant: millimesToString(amountMillimes),
        currency,
        tauxRealisation,
        tauxReglement,
        montantTnd,
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.dateDecaissement !== undefined ? { dateDecaissement: new Date(dto.dateDecaissement) } : {}),
        ...(dto.stepNumber !== undefined ? { flowStep: this.toFlowStep(dto.stepNumber) } : {}),
      },
    });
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
   */
  async executeDecaissement(id: string, userId?: string) {
    const dec = await this.findDecaissement(id);
    if (dec.statut !== DecaissementStatut.APPROUVE) {
      throw new BadRequestException('Le décaissement doit être approuvé avant exécution');
    }
    const updated = await this.prisma.decaissement.update({
      where: { id },
      data: { statut: DecaissementStatut.EXECUTE, executedAt: new Date(), executedByUserId: userId },
    });
    if (userId) {
      await this.prisma.auditLog.create({
        data: {
          userId, action: 'DECAISSEMENT_EXECUTED', entityType: 'Decaissement', entityId: id,
          before: { statut: dec.statut }, after: { statut: DecaissementStatut.EXECUTE },
        },
      });
    }
    return updated;
  }

  async deleteDecaissement(id: string) {
    const dec = await this.findDecaissement(id);

    if (dec.statut !== DecaissementStatut.BROUILLON) {
      throw new BadRequestException('Seul un décaissement en brouillon peut être supprimé');
    }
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

    const updated = await this.prisma.affaireReassureur.update({
      where: { id },
      data: { commissionPaidAt: new Date(), commissionDecaissementId: decaissementId },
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

    const totalPrimeBruteMillimes = sumMillimes(lines.map((l) => toMillimes(l.primeBrute)));
    const totalCommissionArsMillimes = sumMillimes(lines.map((l) => toMillimes(l.commissionArs)));
    const totalPrimeBrute = Number(millimesToString(totalPrimeBruteMillimes));
    const totalCommissionArs = Number(millimesToString(totalCommissionArsMillimes));

    return {
      cedante: { code: cedante.code, raisonSociale: cedante.raisonSociale },
      period, periodStart: start, periodEnd: end,
      lines, totalPrimeBrute, totalCommissionArs,
    };
  }

  private parsePeriod(period: string): { start: Date; end: Date } {
    const parts = period.split('-');
    const year = parseInt(parts[0], 10);
    if (isNaN(year)) throw new BadRequestException('Format de période invalide (attendu: AAAA ou AAAA-MM)');
    if (parts.length === 1) {
      return { start: new Date(`${year}-01-01`), end: new Date(`${year}-12-31T23:59:59`) };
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
        where: { dateEncaissement: { gte: start, lte: end } },
        _count: { id: true },
        _sum: { montantTnd: true },
      }),
      this.prisma.decaissement.aggregate({
        where: { dateDecaissement: { gte: start, lte: end } },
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

  async getAgingReport(type: 'creances' | 'dettes') {
    const now = new Date();
    const ranges = [
      { label: '0-30 jours', min: 0, max: 30 },
      { label: '31-60 jours', min: 31, max: 60 },
      { label: '61-90 jours', min: 61, max: 90 },
      { label: '90+ jours', min: 91, max: 9999 },
    ];

    const dateField = type === 'creances' ? 'dateEncaissement' : 'dateDecaissement';
    const model = type === 'creances' ? 'encaissement' : 'decaissement';

    const results = [];
    for (const range of ranges) {
      const minDate = new Date(now.getTime() - range.max * 86400000);
      const maxDate = range.min > 0 ? new Date(now.getTime() - (range.min - 1) * 86400000) : now;

      const agg: any = await (this.prisma as any)[model].aggregate({
        where: {
          [dateField]: { lte: maxDate, ...(range.min > 0 ? { gte: minDate } : {}) },
        },
        _count: { id: true },
        _sum: { montantTnd: true },
      });

      const montantMillimes = agg._sum.montantTnd ? toMillimes(agg._sum.montantTnd) : 0n;
      results.push({ label: range.label, count: agg._count.id, montant: Number(millimesToString(montantMillimes)) });
    }

    return { ranges: results };
  }

  async getBalanceForAffaire(affaireId: string) {
    const [encTotal, decTotal] = await Promise.all([
      this.prisma.encaissement.aggregate({ where: { affaireId }, _sum: { montantTnd: true } }),
      this.prisma.decaissement.aggregate({ where: { affaireId }, _sum: { montantTnd: true } }),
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
}