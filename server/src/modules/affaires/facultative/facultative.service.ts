import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { AffaireType, AffaireStatut, ModeRenouvellement, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { CommissionCalculatorService } from '../../affaires/commission-calculator.service';
import { PdfService } from '../../../shared/services/pdf.service';
import { NotificationService } from '../../../shared/services/notification.service';
import {
  CreateFacultativeDto,
  GuaranteeLineDto,
} from './dto/create-facultative.dto';
import { UpdateFacultativeDto } from './dto/update-facultative.dto';
import { NonProportionalLineDto } from '../traites/dto/non-proportional-line.dto';
import {
  assertLegacyXolCommissionInputsResolved,
  persistNonProportionalLayers,
} from '../traites/treaty-detail.persistence';
import { assertAffaireNotPlaced, lockAffaireForMutation } from '../affaire-mutation-lock';
import {
  calendarDateInTimeZone,
  parseCalendarDate,
} from '../../../utils/calendar-date.util';

@Injectable()
export class FacultativeService {
  private readonly logger = new Logger(FacultativeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly commissionCalc: CommissionCalculatorService,
    private readonly pdf: PdfService,
    private readonly notification: NotificationService,
  ) {}

  // ── List ─────────────────────────────────────────────────────────

  async findAll(filters: {
    cedanteId?: string;
    assureId?: string;
    branche?: string;
    statut?: AffaireStatut;
    dateEffetFrom?: string;
    dateEffetTo?: string;
    modeRenouvellement?: ModeRenouvellement;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const {
      cedanteId,
      assureId,
      branche,
      statut,
      dateEffetFrom,
      dateEffetTo,
      modeRenouvellement,
      search,
      page = 1,
      limit = 20,
    } = filters;

    const skip = (page - 1) * limit;

    const where: any = {
      affaire: {
        isActive: true,
        type: AffaireType.FACULTATIVE,
        ...(cedanteId && { cedanteId }),
        ...(statut && { statut }),
      },
      ...(assureId && { assureId }),
      ...(branche && { branche: { contains: branche, mode: 'insensitive' } }),
      ...(modeRenouvellement && { modeRenouvellement }),
      ...((dateEffetFrom || dateEffetTo) && {
        dateEffet: {
          ...(dateEffetFrom && { gte: new Date(dateEffetFrom) }),
          ...(dateEffetTo && { lte: new Date(dateEffetTo) }),
        },
      }),
      ...(search && {
        OR: [
          { branche: { contains: search, mode: 'insensitive' } },
          {
            affaire: {
              numero: { contains: search, mode: 'insensitive' },
            },
          },
          {
            affaire: {
              nom: { contains: search, mode: 'insensitive' },
            },
          },
          {
            assure: {
              raisonSociale: { contains: search, mode: 'insensitive' },
            },
          },
        ],
      }),
    };

    const [data, total] = await Promise.all([
      this.prisma.facultativeAffaire.findMany({
        where,
        include: {
          affaire: {
            include: {
              cedante: {
                select: { id: true, code: true, raisonSociale: true },
              },
              reassureurs: {
                include: {
                  reassureur: {
                    select: { id: true, code: true, raisonSociale: true },
                  },
                },
              },
            },
          },
          assure: {
            select: { id: true, code: true, raisonSociale: true },
          },
          guaranteeLines: { orderBy: { ordre: 'asc' } },
          nonProportionalLines: {
            orderBy: { ordre: 'asc' },
            include: { placements: { include: { reassureur: true, installments: { orderBy: { numeroTranche: 'asc' } } } } },
          },
        },
        skip,
        take: limit,
        orderBy: { affaire: { createdAt: 'desc' } },
      }),
      this.prisma.facultativeAffaire.count({ where }),
    ]);

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  // ── Find one by affaire ID ────────────────────────────────────────

  async findOne(affaireId: string) {
    const fac = await this.prisma.facultativeAffaire.findUnique({
      where: { affaireId },
      include: {
        affaire: {
          include: {
            cedante: true,
            reassureurs: {
              include: {
                reassureur: {
                  include: {
                    bankAccounts: { where: { isDefault: true } },
                    contacts: true,
                  },
                },
              },
            },
          },
        },
        assure: { include: { contacts: true } },
        guaranteeLines: { orderBy: { ordre: 'asc' } },
        nonProportionalLines: {
          orderBy: { ordre: 'asc' },
          include: { placements: { include: { reassureur: true, installments: { orderBy: { numeroTranche: 'asc' } } } } },
        },
      },
    });

    if (!fac) throw new NotFoundException('Affaire facultative introuvable');
    return fac;
  }

  // ── Create ───────────────────────────────────────────────────────
  // NOTE (Affaires Pass 2): this endpoint requires an Affaire row of type
  // FACULTATIVE that does NOT yet have facultativeData attached. As of the
  // Pass 1 review, AffairesService.create() unconditionally requires
  // facultativeData in the same call for type FACULTATIVE (throws
  // BadRequestException otherwise) — so that state can currently never be
  // reached through the normal API. This method is correct and safe to keep,
  // but is presently unreachable in practice. Flagged for a product decision:
  // either relax AffairesService.create() to allow a bare FACULTATIVE shell
  // (enabling a real two-step create-then-attach flow this endpoint would
  // serve), or treat this as a defensive/import-only path. Not changed here
  // since it's a cross-module behavioral decision, not a bug in this file.

  async create(dto: CreateFacultativeDto) {
    const affaire = await this.prisma.affaire.findUnique({
      where: { id: dto.affaireId },
      include: { reassureurs: true },
    });

    if (!affaire || !affaire.isActive) {
      throw new NotFoundException('Affaire introuvable');
    }
    if (affaire.type !== AffaireType.FACULTATIVE) {
      throw new BadRequestException(
        "L'affaire doit être de type FACULTATIVE",
      );
    }
    if (dto.reassuranceType === 'NON_PROPORTIONNEL' && affaire.reassureurs.length > 0) {
      throw new BadRequestException('Les réassureurs non proportionnels doivent être définis par couche');
    }
    if (
      dto.reassuranceType === 'PROPORTIONNEL'
      && dto.nonProportionalLines?.length
    ) {
      throw new BadRequestException('Une affaire facultative proportionnelle ne peut pas recevoir de couches XOL');
    }
    if (dto.reassuranceType === 'PROPORTIONNEL' && affaire.reassureurs.length > 0) {
      this.commissionCalc.validateSharesCap(
        affaire.reassureurs.map((reassureur) => ({ partPct: Number(reassureur.partPct) })),
        dto.tauxCession ?? 0,
      );
    }

    const existing = await this.prisma.facultativeAffaire.findUnique({
      where: { affaireId: dto.affaireId },
    });
    if (existing) {
      throw new ConflictException(
        'Des données facultatives existent déjà pour cette affaire',
      );
    }

    // FIX (Affaires Pass 2): assureId was never checked against the Assure
    // table — a bad/inactive id would previously surface as a raw Prisma
    // FK-violation error instead of a clean 404/400.
    const assure = await this.prisma.assure.findUnique({ where: { id: dto.assureId } });
    if (!assure || !assure.isActive) {
      throw new BadRequestException('Assuré introuvable ou inactif');
    }

    this.assertDateOrder(dto.dateEffet, dto.dateEcheance);

    if (dto.prime100Pct == null || dto.tauxCession == null) {
      throw new BadRequestException('prime100Pct et tauxCession sont requis pour une affaire facultative');
    }
    const primeCedee = this.round3(dto.prime100Pct * (dto.tauxCession / 100));
    const commissionCedante = dto.tauxCommissionCedante
      ? this.round3(dto.prime100Pct * (dto.tauxCession / 100) * (dto.tauxCommissionCedante / 100))
      : null;

    const fac = await this.prisma.$transaction(async (tx) => {
      const created = await tx.facultativeAffaire.create({
        data: {
        affaireId: dto.affaireId,
        reassuranceType: dto.reassuranceType,
        payeurPrime: dto.payeurPrime,
        assureId: dto.assureId,
        dateEffet: parseCalendarDate(dto.dateEffet),
        dateEcheance: parseCalendarDate(dto.dateEcheance),
        modeRenouvellement: dto.modeRenouvellement,
        paysAssure: dto.paysAssure,
        branche: dto.branche,
        produit: dto.produit,
        garantie: dto.garantie,
        numeroPoliceCedante: dto.numeroPoliceCedante,
        prime100Pct: dto.prime100Pct,
        tauxPrime: dto.tauxPrime,
        tauxCession: dto.tauxCession,
        primeCedee,
        tauxCommissionCedante: dto.tauxCommissionCedante,
        commissionCedante,
        guaranteeLines: dto.guaranteeLines
          ? {
              create: dto.guaranteeLines.map((g, i) => ({
                garantie: g.garantie,
                capitauxAssures100: g.capitauxAssures100,
                ordre: g.ordre ?? i + 1,
              })),
            }
          : undefined,
        },
      });
      if (dto.nonProportionalLines?.length) {
        await persistNonProportionalLayers(
          tx,
          { facultativeId: created.id },
          dto.nonProportionalLines,
          this.commissionCalc,
        );
      }
      return tx.facultativeAffaire.findUniqueOrThrow({
        where: { id: created.id },
        include: {
          assure: true,
          guaranteeLines: { orderBy: { ordre: 'asc' } },
          nonProportionalLines: {
            orderBy: { ordre: 'asc' },
            include: { placements: { include: { reassureur: true, installments: { orderBy: { numeroTranche: 'asc' } } } } },
          },
        },
      });
    });

    // Cascade commission recalculation to already-attached reinsurers
    if (dto.reassuranceType === 'PROPORTIONNEL' && affaire.reassureurs.length > 0) {
      await this.recalculateCommissions(dto.affaireId);
    }

    this.logger.log(
      `FacultativeAffaire created for affaire ${dto.affaireId}`,
    );
    return fac;
  }

  // ── Update ───────────────────────────────────────────────────────

  async update(affaireId: string, dto: UpdateFacultativeDto) {
    return this.prisma.$transaction(async (tx) => {
      assertAffaireNotPlaced(await lockAffaireForMutation(tx, affaireId));
      const fac = await tx.facultativeAffaire.findUniqueOrThrow({
        where: { affaireId },
        include: { affaire: { include: { reassureurs: true } } },
      });

      if (dto.assureId !== undefined && dto.assureId !== fac.assureId) {
        const assure = await tx.assure.findUnique({ where: { id: dto.assureId } });
        if (!assure || !assure.isActive) {
          throw new BadRequestException('Assuré introuvable ou inactif');
        }
      }

      if (dto.dateEffet !== undefined || dto.dateEcheance !== undefined) {
        this.assertDateOrder(
          dto.dateEffet ?? fac.dateEffet.toISOString(),
          dto.dateEcheance ?? fac.dateEcheance.toISOString(),
        );
      }

      if (dto.tauxCession !== undefined && fac.affaire.reassureurs.length > 0) {
        if (fac.reassuranceType !== 'PROPORTIONNEL') {
          throw new BadRequestException('Les parts globales sont interdites pour une affaire non proportionnelle');
        }
        this.commissionCalc.validateSharesCap(
          fac.affaire.reassureurs.map((r) => ({ partPct: Number(r.partPct) })),
          dto.tauxCession,
        );
      }
      if (dto.nonProportionalLines?.length && fac.reassuranceType !== 'NON_PROPORTIONNEL') {
        throw new BadRequestException('Une affaire facultative proportionnelle ne peut pas recevoir de couches XOL');
      }

      const prime100 =
        dto.prime100Pct !== undefined ? dto.prime100Pct : Number(fac.prime100Pct);
      const tauxCession =
        dto.tauxCession !== undefined
          ? dto.tauxCession
          : Number(fac.tauxCession);
      const tauxCommCed =
        dto.tauxCommissionCedante !== undefined
          ? dto.tauxCommissionCedante
          : Number(fac.tauxCommissionCedante ?? 0);

      const primeCedee = this.round3(prime100 * (tauxCession / 100));
      const commissionCedante = tauxCommCed
        ? this.round3(prime100 * (tauxCession / 100) * (tauxCommCed / 100))
        : null;
      const needsRecalc =
        dto.prime100Pct !== undefined ||
        dto.tauxCession !== undefined ||
        dto.tauxCommissionCedante !== undefined;

      await tx.facultativeAffaire.update({
        where: { affaireId },
        data: {
        ...(dto.assureId !== undefined && { assureId: dto.assureId }),
        ...(dto.dateEffet !== undefined && {
          dateEffet: parseCalendarDate(dto.dateEffet),
        }),
        ...(dto.dateEcheance !== undefined && {
          dateEcheance: parseCalendarDate(dto.dateEcheance),
        }),
        ...(dto.modeRenouvellement !== undefined && {
          modeRenouvellement: dto.modeRenouvellement,
        }),
        ...(dto.payeurPrime !== undefined && { payeurPrime: dto.payeurPrime }),
        ...(dto.paysAssure !== undefined && { paysAssure: dto.paysAssure }),
        ...(dto.branche !== undefined && { branche: dto.branche }),
        ...(dto.produit !== undefined && { produit: dto.produit }),
        ...(dto.garantie !== undefined && { garantie: dto.garantie }),
        ...(dto.numeroPoliceCedante !== undefined && {
          numeroPoliceCedante: dto.numeroPoliceCedante,
        }),
        ...(dto.prime100Pct !== undefined && { prime100Pct: dto.prime100Pct }),
        ...(dto.tauxPrime !== undefined && { tauxPrime: dto.tauxPrime }),
        ...(dto.tauxCession !== undefined && { tauxCession: dto.tauxCession }),
        ...(dto.prime100Pct !== undefined || dto.tauxCession !== undefined || dto.tauxCommissionCedante !== undefined
          ? {
          primeCedee,
          commissionCedante,
        }
          : {}),
        ...(dto.tauxCommissionCedante !== undefined && {
          tauxCommissionCedante: dto.tauxCommissionCedante,
        }),
        },
      });
      if (dto.guaranteeLines !== undefined) {
        await tx.guaranteeLine.deleteMany({ where: { facultativeId: fac.id } });
        if (dto.guaranteeLines.length) {
          await tx.guaranteeLine.createMany({
            data: dto.guaranteeLines.map((line, index) => ({
              facultativeId: fac.id,
              garantie: line.garantie,
              capitauxAssures100: line.capitauxAssures100,
              ordre: line.ordre ?? index + 1,
            })),
          });
        }
      }
      if (dto.nonProportionalLines !== undefined) {
        await assertLegacyXolCommissionInputsResolved(
          tx,
          { facultativeId: fac.id },
          dto.nonProportionalLines,
        );
        await tx.nonProportionalLine.deleteMany({ where: { facultativeId: fac.id } });
        await persistNonProportionalLayers(
          tx,
          { facultativeId: fac.id },
          dto.nonProportionalLines,
          this.commissionCalc,
        );
      }
      if (needsRecalc && fac.reassuranceType === 'PROPORTIONNEL') {
        await this.recalculateCommissions(affaireId, tx);
      }
      return tx.facultativeAffaire.findUniqueOrThrow({
        where: { affaireId },
        include: {
          assure: true,
          guaranteeLines: { orderBy: { ordre: 'asc' } },
          nonProportionalLines: {
            orderBy: { ordre: 'asc' },
            include: { placements: { include: { reassureur: true, installments: { orderBy: { numeroTranche: 'asc' } } } } },
          },
          affaire: { include: { cedante: true, reassureurs: true } },
        },
      });
    });
  }

  // ── Guarantee lines ──────────────────────────────────────────────

  async replaceGuaranteeLines(affaireId: string, lines: GuaranteeLineDto[]) {
    const fac = await this.prisma.facultativeAffaire.findUnique({
      where: { affaireId },
      select: { id: true, affaire: { select: { statut: true } } },
    });
    if (!fac) throw new NotFoundException('Données facultatives introuvables');
    if (fac.affaire.statut === AffaireStatut.PLACEMENT_REALISE) {
      throw new BadRequestException('Les garanties ne peuvent plus être modifiées après placement');
    }

    return this.prisma.$transaction(async (tx) => {
      assertAffaireNotPlaced(await lockAffaireForMutation(tx, affaireId));
      await tx.guaranteeLine.deleteMany({
        where: { facultativeId: fac.id },
      });

      return tx.facultativeAffaire.update({
        where: { affaireId },
        data: {
          guaranteeLines: {
            create: lines.map((g, i) => ({
              garantie: g.garantie,
              capitauxAssures100: g.capitauxAssures100,
              ordre: g.ordre ?? i + 1,
            })),
          },
        },
        include: { guaranteeLines: { orderBy: { ordre: 'asc' } } },
      });
    });
  }

  async addGuaranteeLine(affaireId: string, line: GuaranteeLineDto) {
    const fac = await this.prisma.facultativeAffaire.findUnique({
      where: { affaireId },
      select: { id: true, affaire: { select: { statut: true } } },
    });
    if (!fac) throw new NotFoundException('Données facultatives introuvables');
    if (fac.affaire.statut === AffaireStatut.PLACEMENT_REALISE) {
      throw new BadRequestException('Les garanties ne peuvent plus être modifiées après placement');
    }

    return this.prisma.$transaction(async (tx) => {
      assertAffaireNotPlaced(await lockAffaireForMutation(tx, affaireId));
      const lastLine = await tx.guaranteeLine.findFirst({
        where: { facultativeId: fac.id },
        orderBy: { ordre: 'desc' },
      });
      return tx.guaranteeLine.create({
        data: {
          facultativeId: fac.id,
          garantie: line.garantie,
          capitauxAssures100: line.capitauxAssures100,
          ordre: line.ordre ?? (lastLine ? lastLine.ordre + 1 : 1),
        },
      });
    });
  }

  async removeGuaranteeLine(affaireId: string, lineId: string) {
    const fac = await this.prisma.facultativeAffaire.findUnique({
      where: { affaireId },
      select: { id: true, affaire: { select: { statut: true } } },
    });
    if (!fac) throw new NotFoundException('Données facultatives introuvables');
    if (fac.affaire.statut === AffaireStatut.PLACEMENT_REALISE) {
      throw new BadRequestException('Les garanties ne peuvent plus être modifiées après placement');
    }

    await this.prisma.$transaction(async (tx) => {
      assertAffaireNotPlaced(await lockAffaireForMutation(tx, affaireId));
      const line = await tx.guaranteeLine.findFirst({
        where: { id: lineId, facultativeId: fac.id },
      });
      if (!line) throw new NotFoundException('Ligne de garantie introuvable');
      await tx.guaranteeLine.delete({ where: { id: lineId } });
    });
    return { message: 'Ligne supprimée avec succès' };
  }

  async getNonProportionalLines(affaireId: string) {
    const fac = await this.prisma.facultativeAffaire.findUnique({ where: { affaireId }, select: { id: true } });
    if (!fac) throw new NotFoundException('Données facultatives introuvables');
    return this.prisma.nonProportionalLine.findMany({
      where: { facultativeId: fac.id },
      include: { placements: { include: { reassureur: true, installments: { orderBy: { numeroTranche: 'asc' } } } } },
      orderBy: { ordre: 'asc' },
    });
  }

  async replaceNonProportionalLines(affaireId: string, lines: NonProportionalLineDto[]) {
    const fac = await this.prisma.facultativeAffaire.findUnique({
      where: { affaireId },
      select: {
        id: true,
        reassuranceType: true,
        affaire: { select: { statut: true, reassureurs: { select: { reassureurId: true } } } },
      },
    });
    if (!fac) throw new NotFoundException('Données facultatives introuvables');
    if (fac.affaire.statut === AffaireStatut.PLACEMENT_REALISE) {
      throw new BadRequestException('Les lignes non proportionnelles ne peuvent plus être modifiées après placement');
    }
    if (lines.length && fac.reassuranceType !== 'NON_PROPORTIONNEL') {
      throw new BadRequestException('Une affaire facultative proportionnelle ne peut pas recevoir de couches XOL');
    }
    if (fac.reassuranceType === 'NON_PROPORTIONNEL' && fac.affaire.reassureurs.length > 0) {
      throw new BadRequestException('Les réassureurs non proportionnels doivent être définis par couche');
    }

    return this.prisma.$transaction(async (tx) => {
      assertAffaireNotPlaced(await lockAffaireForMutation(tx, affaireId));
      await assertLegacyXolCommissionInputsResolved(
        tx,
        { facultativeId: fac.id },
        lines,
      );
      await tx.nonProportionalLine.deleteMany({ where: { facultativeId: fac.id } });
      await persistNonProportionalLayers(
        tx,
        { facultativeId: fac.id },
        lines,
        this.commissionCalc,
      );
      return tx.nonProportionalLine.findMany({
        where: { facultativeId: fac.id },
        include: { placements: { include: { reassureur: true, installments: { orderBy: { numeroTranche: 'asc' } } } } },
        orderBy: { ordre: 'asc' },
      });
    });
  }

  // ── Commission recalculation ─────────────────────────────────────

  async recalculateCommissions(
    affaireId: string,
    db?: Prisma.TransactionClient,
  ) {
    if (!db) {
      await this.prisma.$transaction(async (tx) => {
        assertAffaireNotPlaced(await lockAffaireForMutation(tx, affaireId));
        await this.recalculateCommissions(affaireId, tx);
      });
      return;
    }
    const affaire = await db.affaire.findUniqueOrThrow({
      where: { id: affaireId },
      include: { facultativeData: true, reassureurs: true },
    });

    if (
      !affaire.facultativeData
      || affaire.facultativeData.reassuranceType !== 'PROPORTIONNEL'
      || affaire.reassureurs.length === 0
    ) {
      return { recalculated: 0 };
    }

    const fac = affaire.facultativeData;
    const prime100Pct = Number(fac.prime100Pct);

    if (prime100Pct <= 0 || Number(fac.tauxCession) <= 0) return { recalculated: 0 };

    const results = this.commissionCalc.calculate({
      prime100Pct,
      tauxCommissionCedante: Number(fac.tauxCommissionCedante ?? 0),
      reassureurs: affaire.reassureurs.map((r) => ({
        reassureurId: r.reassureurId,
        partPct: Number(r.partPct),
        prime100Pct: r.prime100Pct == null ? undefined : Number(r.prime100Pct),
        tauxCommissionCedante: r.tauxCommissionCedante == null
          ? undefined
          : Number(r.tauxCommissionCedante),
        commissionMode: r.commissionMode,
        tauxCommissionArs: Number(r.tauxCommissionArs ?? 0),
        commissionForfait: r.commissionForfait
          ? Number(r.commissionForfait)
          : undefined,
      })),
    });

    await Promise.all(
      results.map((res) =>
        db.affaireReassureur.updateMany({
          where: { affaireId, reassureurId: res.reassureurId },
          data: {
            primeBrute: res.primeBrute,
            commissionArs: res.commissionArs,
            commissionCedante: res.commissionCedante,
            primeNetteCedante: res.primeNetteCedante,
            primeNetteReassureur: res.primeNetteReassureur,
          },
        }),
      ),
    );

    await db.facultativeAffaire.update({
      where: { affaireId },
      data: {
        primeCedee: this.round3(results.reduce((sum, result) => sum + result.primeBrute, 0)),
        commissionCedante: this.round3(results.reduce((sum, result) => sum + result.commissionCedante, 0)),
      },
    });

    this.logger.log(
      `Commissions recalculated for facultative affaire ${affaireId} (${results.length} reinsurers)`,
    );

    return { recalculated: results.length };
  }

  // ── Renewal alerts ───────────────────────────────────────────────

  async getRenewalsAlert(daysAhead = 30) {
    const now = new Date();
    const today = calendarDateInTimeZone(now, 'Africa/Tunis');
    const cutoff = new Date(today);
    cutoff.setUTCDate(cutoff.getUTCDate() + daysAhead);

    return this.prisma.facultativeAffaire.findMany({
      where: {
        dateEcheance: { gte: today, lte: cutoff },
        OR: [
          { modeRenouvellement: { not: ModeRenouvellement.RESILIATION } },
          { modeRenouvellement: null },
        ],
        affaire: {
          isActive: true,
          statut: AffaireStatut.PLACEMENT_REALISE,
        },
      },
      include: {
        affaire: {
          include: {
            cedante: { select: { code: true, raisonSociale: true } },
          },
        },
        assure: { select: { code: true, raisonSociale: true } },
      },
      orderBy: { dateEcheance: 'asc' },
    });
  }

  // ── Statistics ───────────────────────────────────────────────────

  async getStatsByBranch(year?: number) {
    const targetYear = year ?? new Date().getFullYear();
    const dateFrom = new Date(`${targetYear}-01-01`);
    const dateTo = new Date(`${targetYear}-12-31`);

    const items = await this.prisma.facultativeAffaire.findMany({
      where: {
        dateEffet: { gte: dateFrom, lte: dateTo },
        affaire: { isActive: true },
      },
      select: {
        branche: true,
        primeCedee: true,
        commissionCedante: true,
      },
    });

    const grouped: Record<string, { count: number; totalPrime: number; totalCommission: number }> = {};

    for (const item of items) {
      const key = item.branche ?? 'Non définie';
      if (!grouped[key])
        grouped[key] = { count: 0, totalPrime: 0, totalCommission: 0 };
      grouped[key].count++;
      grouped[key].totalPrime = this.round3(
        grouped[key].totalPrime + Number(item.primeCedee ?? 0),
      );
      grouped[key].totalCommission = this.round3(
        grouped[key].totalCommission + Number(item.commissionCedante ?? 0),
      );
    }

    return Object.entries(grouped)
      .map(([branche, stats]) => ({ branche, ...stats }))
      .sort((a, b) => b.totalPrime - a.totalPrime);
  }

  // ── PDF slip ─────────────────────────────────────────────────────

  async generateSlip(affaireId: string): Promise<Buffer> {
    const fac = await this.findOne(affaireId);
    const company = await this.prisma.companyProfile.findFirst();

    return this.pdf.generateFromTemplate('bordereau-cedante', {
      facultative: {
        ...fac,
        primeCedee: Number(fac.primeCedee),
        commissionCedante: Number(fac.commissionCedante ?? 0),
        prime100Pct: Number(fac.prime100Pct),
        tauxCession: Number(fac.tauxCession),
      },
      affaire: fac.affaire,
      company,
      generatedAt: new Date().toLocaleDateString('fr-TN'),
      title: 'SLIP DE COTATION FACULTATIVE',
    });
  }

  // ── Helpers ──────────────────────────────────────────────────────

  private round3(n: number): number {
    return Math.round(n * 1000) / 1000;
  }

  /** FIX (Affaires Pass 2): mirrors AffairesService's own guard — kept local
   * to this service rather than extracted to a shared util, to avoid
   * touching files outside this pass's reviewed scope. */
  private assertDateOrder(effet?: string, echeance?: string): void {
    if (!effet || !echeance) return;
    if (new Date(effet) > new Date(echeance)) {
      throw new BadRequestException("La date d'effet doit être antérieure ou égale à la date d'échéance");
    }
  }
}