import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
} from "@nestjs/common";
import {
  AffaireType,
  AffaireStatut,
  ModeRenouvellement,
  Periodicite,
  Prisma,
  TraiteLiquidationStatut,
} from "@prisma/client";
import { PrismaService } from "../../../prisma/prisma.service";
import { NotificationService } from "../../../shared/services/notification.service";
import { PdfService } from "../../../shared/services/pdf.service";
import {
  TreatyCalculatorService,
  LiquidationInput,
} from "./treaty-calculator.service";
import {
  CreateTraiteDto,
  TreatyAccountRubriqueDto,
  PmdInstalmentDto,
} from "./dto/create-traite.dto";
import { UpdateTraiteDto } from "./dto/update-traite.dto";
import { PersistLiquidationDto } from "./dto/persist-liquidation.dto";
import { NonProportionalLineDto } from "./dto/non-proportional-line.dto";
import { CommissionCalculatorService } from "../commission-calculator.service";
import {
  assertInstalmentsMatchPmd,
  assertLegacyXolCommissionInputsResolved,
  createTreatyDetail,
  persistNonProportionalLayers,
  persistTreatyCollections,
  syncTreatyAccountRubriques,
} from "./treaty-detail.persistence";
import {
  assertAffaireNotPlaced,
  lockAffaireForMutation,
} from "../affaire-mutation-lock";
import {
  calendarDateInTimeZone,
  parseCalendarDate,
} from "../../../utils/calendar-date.util";
@Injectable()
export class TraitesService {
  private readonly logger = new Logger(TraitesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly calculator: TreatyCalculatorService,
    private readonly commissionCalculator: CommissionCalculatorService,
    private readonly notification: NotificationService,
    private readonly pdf: PdfService,
  ) {}

  async findAll(filters: {
    cedanteId?: string;
    reassuranceType?: string;
    periodicite?: Periodicite;
    statut?: AffaireStatut;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const {
      cedanteId,
      reassuranceType,
      periodicite,
      statut,
      search,
      page = 1,
      limit = 20,
    } = filters;
    const skip = (page - 1) * limit;

    const where: any = {
      affaire: {
        isActive: true,
        type: { in: [AffaireType.TRAITE, AffaireType.FAC_OB] },
        ...(cedanteId && { cedanteId }),
        ...(statut && { statut }),
      },
      ...(reassuranceType && { reassuranceType }),
      ...(periodicite && { periodicite }),
      ...(search && {
        OR: [
          { referenceTraite: { contains: search, mode: "insensitive" } },
          { branche: { contains: search, mode: "insensitive" } },
          { affaire: { numero: { contains: search, mode: "insensitive" } } },
          {
            affaire: {
              cedante: {
                raisonSociale: { contains: search, mode: "insensitive" },
              },
            },
          },
        ],
      }),
    };

    const [data, total] = await Promise.all([
      this.prisma.traiteAffaire.findMany({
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
          accountRubriques: { orderBy: { ordre: "asc" } },
          pmdInstalments: { orderBy: { numeroTranche: "asc" } },
          nonProportionalLines: { orderBy: { ordre: "asc" } },
          _count: { select: { situations: true } },
        },
        skip,
        take: limit,
        orderBy: { affaire: { createdAt: "desc" } },
      }),
      this.prisma.traiteAffaire.count({ where }),
    ]);

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findOne(affaireId: string) {
    const traite = await this.prisma.traiteAffaire.findUnique({
      where: { affaireId },
      include: {
        affaire: {
          include: {
            cedante: true,
            reassureurs: {
              include: {
                reassureur: {
                  include: { bankAccounts: { where: { isDefault: true } } },
                },
              },
            },
          },
        },
        accountRubriques: { orderBy: { ordre: "asc" } },
        pmdInstalments: { orderBy: { numeroTranche: "asc" } },
        nonProportionalLines: { orderBy: { ordre: "asc" } },
        situations: {
          orderBy: { createdAt: "desc" },
          take: 5,
          include: { _count: { select: { lines: true } } },
        },
      },
    });

    if (!traite) throw new NotFoundException("Traité introuvable");
    return traite;
  }

  async create(dto: CreateTraiteDto) {
    const affaire = await this.prisma.affaire.findUnique({
      where: { id: dto.affaireId },
      include: { reassureurs: { select: { reassureurId: true } } },
    });

    if (!affaire || !affaire.isActive)
      throw new NotFoundException("Affaire introuvable");
    if (
      affaire.type !== AffaireType.TRAITE &&
      affaire.type !== AffaireType.FAC_OB
    ) {
      throw new BadRequestException(
        "L'affaire doit être de type TRAITE ou FAC_OB",
      );
    }
    if (
      dto.reassuranceType === "NON_PROPORTIONNEL" &&
      affaire.reassureurs.length > 0
    ) {
      throw new BadRequestException(
        "Les réassureurs non proportionnels doivent être définis par couche",
      );
    }

    const existing = await this.prisma.traiteAffaire.findUnique({
      where: { affaireId: dto.affaireId },
    });
    if (existing)
      throw new ConflictException(
        "Des données de traité existent déjà pour cette affaire",
      );

    this.assertDateOrder(dto.dateEffet, dto.dateEcheance);

    const traite = await this.prisma.$transaction((tx) =>
      createTreatyDetail(
        tx,
        dto.affaireId,
        affaire.type,
        dto,
        this.commissionCalculator,
      ),
    );

    this.logger.log(`TraiteAffaire created for affaire ${dto.affaireId}`);
    return traite;
  }

  async update(affaireId: string, dto: UpdateTraiteDto) {
    return this.prisma.$transaction(async (tx) => {
      assertAffaireNotPlaced(await lockAffaireForMutation(tx, affaireId));
      const traite = await tx.traiteAffaire.findUniqueOrThrow({
        where: { affaireId },
        include: {
          affaire: { include: { reassureurs: true } },
          sections: { include: { placements: true } },
        },
      });

      if (
        traite.reassuranceType === "PROPORTIONNEL" &&
        dto.nonProportionalLines?.length
      ) {
        throw new BadRequestException(
          "Un traité proportionnel ne peut pas recevoir de couches XOL",
        );
      }
      if (
        traite.reassuranceType === "NON_PROPORTIONNEL" &&
        dto.sections?.length
      ) {
        throw new BadRequestException(
          "Un traité non proportionnel ne peut pas recevoir de sections",
        );
      }
      if (dto.dateEffet !== undefined || dto.dateEcheance !== undefined) {
        this.assertDateOrder(
          dto.dateEffet ?? traite.dateEffet.toISOString(),
          dto.dateEcheance ?? traite.dateEcheance.toISOString(),
        );
      }

      if (traite.reassuranceType === "PROPORTIONNEL") {
        const effectiveSectionPlacements =
          dto.sections !== undefined
            ? dto.sections.flatMap((section) => section.placements ?? [])
            : traite.sections.flatMap((section) => section.placements);
        if (
          traite.affaire.reassureurs.length > 0 &&
          effectiveSectionPlacements.length > 0
        ) {
          throw new BadRequestException(
            "Un traité proportionnel ne peut pas mélanger les placements en en-tête et les placements par section",
          );
        }
      }

      const pmdChanged =
        dto.pmd !== undefined &&
        Number(dto.pmd) !== Number(traite.pmd ?? 0);
      if (pmdChanged && dto.pmdInstalments === undefined) {
        const existingInstalments = await tx.pmdInstalment.findMany({
          where: { traiteId: traite.id },
          select: { montant: true },
        });
        if (existingInstalments.length > 0) {
          assertInstalmentsMatchPmd(
            existingInstalments.map((item) => ({ montant: Number(item.montant) })),
            dto.pmd,
          );
        }
      }

      await tx.traiteAffaire.update({
        where: { affaireId },
        data: {
          ...(dto.referenceTraite !== undefined && {
            referenceTraite: dto.referenceTraite,
          }),
          ...(dto.formeCouverture !== undefined && {
            formeCouverture: dto.formeCouverture,
          }),
          ...(dto.dateEffet !== undefined && {
            dateEffet: parseCalendarDate(dto.dateEffet),
            anneeSouscription: parseCalendarDate(
              dto.dateEffet,
            ).getUTCFullYear(),
          }),
          ...(dto.dateEcheance !== undefined && {
            dateEcheance: parseCalendarDate(dto.dateEcheance),
          }),
          ...(dto.modeRenouvellement !== undefined && {
            modeRenouvellement: dto.modeRenouvellement,
          }),
          ...(dto.dateAvisResiliation !== undefined && {
            dateAvisResiliation: dto.dateAvisResiliation
              ? parseCalendarDate(dto.dateAvisResiliation)
              : null,
          }),
          ...(dto.zoneGeographique !== undefined && {
            zoneGeographique: dto.zoneGeographique,
          }),
          ...(dto.branche !== undefined && { branche: dto.branche }),
          ...(dto.produit !== undefined && { produit: dto.produit }),
          ...(dto.garantie !== undefined && { garantie: dto.garantie }),
          ...(dto.periodicite !== undefined && {
            periodicite: dto.periodicite,
          }),
          ...(dto.primePrevisionnelle !== undefined && {
            primePrevisionnelle: dto.primePrevisionnelle,
          }),
          ...(dto.pmd !== undefined && { pmd: dto.pmd }),
          ...(dto.tauxCommissionCedante !== undefined && {
            tauxCommissionCedante: dto.tauxCommissionCedante,
          }),
          ...(dto.commissionLiquidationArs !== undefined && {
            commissionLiquidationArs: dto.commissionLiquidationArs,
          }),
          ...(dto.seuilNotification !== undefined && {
            seuilNotification: dto.seuilNotification,
          }),
        },
      });
      await persistTreatyCollections(
        tx,
        traite.id,
        dto,
        this.commissionCalculator,
      );
      if (
        dto.primePrevisionnelle !== undefined ||
        dto.tauxCommissionCedante !== undefined
      ) {
        await this.calculateDistribution(affaireId, tx);
      }
      return tx.traiteAffaire.findUniqueOrThrow({
        where: { affaireId },
        include: {
          accountRubriques: { orderBy: { ordre: "asc" } },
          pmdInstalments: { orderBy: { numeroTranche: "asc" } },
          sections: {
            orderBy: { ordre: "asc" },
            include: { placements: true, rubrique: true },
          },
          nonProportionalLines: {
            orderBy: { ordre: "asc" },
            include: {
              placements: {
                include: {
                  installments: { orderBy: { numeroTranche: "asc" } },
                },
              },
            },
          },
        },
      });
    });
  }
  async replaceAccountRubriques(
    affaireId: string,
    rubriques: TreatyAccountRubriqueDto[],
  ) {
    const traite = await this.prisma.traiteAffaire.findUnique({
      where: { affaireId },
      select: { id: true, affaire: { select: { statut: true } } },
    });
    if (!traite) throw new NotFoundException("Traité introuvable");

    if (traite.affaire.statut === AffaireStatut.PLACEMENT_REALISE) {
      throw new BadRequestException(
        "Les rubriques comptables ne peuvent plus être modifiées sur un traité placé.",
      );
    }

    return this.prisma.$transaction(async (tx) => {
      assertAffaireNotPlaced(await lockAffaireForMutation(tx, affaireId));
      await syncTreatyAccountRubriques(tx, traite.id, rubriques);
      return tx.traiteAffaire.findUniqueOrThrow({
        where: { affaireId },
        include: { accountRubriques: { orderBy: { ordre: "asc" } } },
      });
    });
  }

  async getPmdInstalments(affaireId: string) {
    const traite = await this.prisma.traiteAffaire.findUnique({
      where: { affaireId },
      select: { id: true },
    });
    if (!traite) throw new NotFoundException("Traité introuvable");
    return this.prisma.pmdInstalment.findMany({
      where: { traiteId: traite.id },
      orderBy: { numeroTranche: "asc" },
    });
  }

  async getNonProportionalLines(affaireId: string) {
    const traite = await this.prisma.traiteAffaire.findUnique({
      where: { affaireId },
      select: { id: true },
    });
    if (!traite) throw new NotFoundException("Traité introuvable");
    return this.prisma.nonProportionalLine.findMany({
      where: { traiteId: traite.id },
      include: {
        placements: {
          include: {
            reassureur: true,
            installments: { orderBy: { numeroTranche: "asc" } },
          },
        },
      },
      orderBy: { ordre: "asc" },
    });
  }

  async replaceNonProportionalLines(
    affaireId: string,
    lines: NonProportionalLineDto[],
  ) {
    const traite = await this.findOne(affaireId);
    if (traite.affaire.statut === AffaireStatut.PLACEMENT_REALISE) {
      throw new BadRequestException(
        "Les lignes non proportionnelles ne peuvent plus être modifiées après placement",
      );
    }
    if (traite.reassuranceType !== "NON_PROPORTIONNEL" && lines.length) {
      throw new BadRequestException(
        "Un traité proportionnel ne peut pas recevoir de couches XOL",
      );
    }

    return this.prisma.$transaction(async (tx) => {
      assertAffaireNotPlaced(await lockAffaireForMutation(tx, affaireId));
      await assertLegacyXolCommissionInputsResolved(
        tx,
        { traiteId: traite.id },
        lines,
      );
      await tx.nonProportionalLine.deleteMany({
        where: { traiteId: traite.id },
      });
      await persistNonProportionalLayers(
        tx,
        { traiteId: traite.id },
        lines,
        this.commissionCalculator,
      );
      return tx.nonProportionalLine.findMany({
        where: { traiteId: traite.id },
        include: {
          placements: {
            include: {
              reassureur: true,
              installments: { orderBy: { numeroTranche: "asc" } },
            },
          },
        },
        orderBy: { ordre: "asc" },
      });
    });
  }

  async replacePmdInstalments(
    affaireId: string,
    instalments: PmdInstalmentDto[],
  ) {
    const traite = await this.prisma.traiteAffaire.findUnique({
      where: { affaireId },
      select: { id: true, affaire: { select: { statut: true } } },
    });
    if (!traite) throw new NotFoundException("Traité introuvable");
    if (traite.affaire.statut === AffaireStatut.PLACEMENT_REALISE) {
      throw new BadRequestException(
        "Le calendrier PMD ne peut plus être modifié après placement",
      );
    }
    return this.prisma.$transaction(async (tx) => {
      assertAffaireNotPlaced(await lockAffaireForMutation(tx, affaireId));
      const currentTraite = await tx.traiteAffaire.findUniqueOrThrow({
        where: { affaireId },
        select: { pmd: true },
      });
      assertInstalmentsMatchPmd(
        instalments,
        currentTraite.pmd == null ? undefined : Number(currentTraite.pmd),
      );
      const existing = await tx.pmdInstalment.findMany({
        where: { traiteId: traite.id },
        select: { isPaid: true },
      });
      if (existing.some((i) => i.isPaid)) {
        throw new BadRequestException(
          "Impossible de remplacer intégralement le calendrier : au moins une tranche est déjà payée.",
        );
      }

      await tx.pmdInstalment.deleteMany({ where: { traiteId: traite.id } });

      return tx.traiteAffaire.update({
        where: { affaireId },
        data: {
          pmdInstalments: {
            create: instalments.map((p) => ({
              numeroTranche: p.numeroTranche,
              dateEcheance: parseCalendarDate(p.dateEcheance),
              montant: p.montant,
              tauxDeduction: p.tauxDeduction,
            })),
          },
        },
        include: { pmdInstalments: { orderBy: { numeroTranche: "asc" } } },
      });
    });
  }

  async markInstalmentPaid(affaireId: string, instalmentId: string) {
    const traite = await this.prisma.traiteAffaire.findUnique({
      where: { affaireId },
      include: {
        affaire: {
          select: { id: true, numero: true, cedanteId: true, currency: true },
        },
      },
    });
    if (!traite) throw new NotFoundException("Traité introuvable");

    const instalment = await this.prisma.pmdInstalment.findFirst({
      where: { id: instalmentId, traiteId: traite.id },
    });
    if (!instalment) throw new NotFoundException("Tranche PMD introuvable");
    if (instalment.isPaid)
      throw new BadRequestException("Tranche déjà marquée comme payée");

    return this.prisma.$transaction(async (tx) => {
      const claim = await tx.pmdInstalment.updateMany({
        where: { id: instalmentId, isPaid: false },
        data: { isPaid: true, paidAt: new Date() },
      });
      if (claim.count === 0) {
        throw new ConflictException(
          "Tranche déjà marquée comme payée (opération concurrente détectée)",
        );
      }

      await tx.encaissement.create({
        data: {
          reference: `PMD-${traite.affaire.numero}-T${instalment.numeroTranche}`,
          affaireId: traite.affaire.id,
          partyType: "CEDANTE",
          cedanteId: traite.affaire.cedanteId,
          // CDC p.21: the cédante pays the instalment NET of the PMD deduction.
          montant:
            Math.round(
              Number(instalment.montant) *
                (1 - Number(instalment.tauxDeduction ?? 0) / 100) *
                1000,
            ) / 1000,
          currency: traite.affaire.currency,
          description: `PMD Tranche ${instalment.numeroTranche} — ${traite.affaire.numero}`,
        },
      });

      return tx.pmdInstalment.findUniqueOrThrow({
        where: { id: instalmentId },
      });
    });
  }

  // ── Liquidation ───────────────────────────────────────────────────

  /** Pure simulation — unchanged behavior, nothing persisted. */
  async calculateLiquidation(affaireId: string, input: LiquidationInput) {
    await this.findOne(affaireId);
    return this.calculator.calculateLiquidation(input);
  }

  /**
   * NEW: computes AND saves a TraiteLiquidation row (statut SIMULATION).
   * Does not touch Comptabilité — see class-level note.
   */
  async persistLiquidation(
    affaireId: string,
    dto: PersistLiquidationDto,
    userId: string,
  ) {
    const traite = await this.findOne(affaireId);

    if (new Date(dto.periodeDebut) >= new Date(dto.periodeFin)) {
      throw new BadRequestException(
        "La période de début doit être antérieure à la période de fin",
      );
    }

    const result = this.calculator.calculateLiquidation(dto);

    return this.prisma.traiteLiquidation.create({
      data: {
        traiteId: traite.id,
        statut: TraiteLiquidationStatut.SIMULATION,
        periodeDebut: new Date(dto.periodeDebut),
        periodeFin: new Date(dto.periodeFin),
        primesCedees: dto.primesCedees,
        participationsBenefRecues: dto.participationsBenefRecues,
        interetsSurDepots: dto.interetsSurDepots,
        sinistresPayes: dto.sinistresPayes,
        recConstitues: dto.recConstitues ?? 0,
        recLiberes: dto.recLiberes ?? 0,
        reservesConstituees: dto.reservesConstituees,
        reservesLibereesAnterieur: dto.reservesLibereesAnterieur,
        commissionCedante: dto.commissionCedante,
        commissionLiquidationArs: dto.commissionLiquidationArs,
        courtage: dto.courtage,
        taxes: dto.taxes,
        pmdDeductible: dto.pmdDeductible,
        totalDebit: result.totalDebit,
        totalCredit: result.totalCredit,
        soldeNet: result.soldeNet,
        soldeDirection: result.soldeDirection,
        createdByUserId: userId,
      },
    });
  }

  async getLiquidations(affaireId: string) {
    const traite = await this.prisma.traiteAffaire.findUnique({
      where: { affaireId },
      select: { id: true },
    });
    if (!traite) throw new NotFoundException("Traité introuvable");
    return this.prisma.traiteLiquidation.findMany({
      where: { traiteId: traite.id },
      orderBy: { createdAt: "desc" },
    });
  }

  async validateLiquidation(
    affaireId: string,
    liquidationId: string,
    userId: string,
  ) {
    const traite = await this.prisma.traiteAffaire.findUnique({
      where: { affaireId },
      select: { id: true },
    });
    if (!traite) throw new NotFoundException("Traité introuvable");

    const liquidation = await this.prisma.traiteLiquidation.findFirst({
      where: { id: liquidationId, traiteId: traite.id },
    });
    if (!liquidation) throw new NotFoundException("Liquidation introuvable");
    if (liquidation.statut === TraiteLiquidationStatut.VALIDEE) {
      throw new BadRequestException("Cette liquidation est déjà validée");
    }
    if (
      Number(liquidation.participationsBenefRecues) !== 0 ||
      Number(liquidation.recConstitues ?? 0) !== 0 ||
      Number(liquidation.recLiberes ?? 0) !== 0
    ) {
      throw new BadRequestException(
        "Validation bloquée : le traitement comptable des participations bénéficiaires et des REC attend la confirmation d'ARS.",
      );
    }

    return this.prisma.traiteLiquidation.update({
      where: { id: liquidationId },
      data: {
        statut: TraiteLiquidationStatut.VALIDEE,
        validatedAt: new Date(),
        validatedByUserId: userId,
      },
    });
  }

  // ── Treaty distribution ──────────────────────────────────────────

  async calculateDistribution(
    affaireId: string,
    db?: Prisma.TransactionClient,
  ) {
    if (!db) {
      return this.prisma.$transaction(async (tx) => {
        assertAffaireNotPlaced(await lockAffaireForMutation(tx, affaireId));
        return this.calculateDistribution(affaireId, tx);
      });
    }
    const traite = await db.traiteAffaire.findUniqueOrThrow({
      where: { affaireId },
      include: { affaire: { include: { reassureurs: true } } },
    });
    const primeCede = Number(traite.primePrevisionnelle ?? 0);

    const reassureurs = traite.affaire.reassureurs.map((r) => ({
      reassureurId: r.reassureurId,
      partPct: Number(r.partPct),
      tauxCommissionCedante: Number(
        r.tauxCommissionCedante ?? traite.tauxCommissionCedante ?? 0,
      ),
      commissionMode: r.commissionMode,
      tauxCommissionArs: Number(r.tauxCommissionArs ?? 0),
      commissionForfait: r.commissionForfait
        ? Number(r.commissionForfait)
        : undefined,
    }));

    const results = this.calculator.calculateTreatyDistribution({
      primeCede,
      tauxCommissionCedante: Number(traite.tauxCommissionCedante ?? 0),
      reassureurs,
    });

    await Promise.all(
      results.map((res) =>
        db.affaireReassureur.updateMany({
          where: { affaireId, reassureurId: res.reassureurId },
          data: {
            primeBrute: res.primeBrute,
            commissionCedante: res.commissionCedante,
            primeNetteCedante: res.primeNetteCedante,
            commissionArs: res.commissionArs,
            primeNetteReassureur: res.primeNetteReassureur,
          },
        }),
      ),
    );

    this.logger.log(
      `Treaty distribution persisted for affaire ${affaireId} (${results.length} reinsurers)`,
    );
    return results;
  }
  async getRenewalsAlert(daysAhead = 60) {
    const now = new Date();
    const today = calendarDateInTimeZone(now, "Africa/Tunis");
    const cutoff = new Date(today);
    cutoff.setUTCDate(cutoff.getUTCDate() + daysAhead);

    const dueForRenewal = await this.prisma.traiteAffaire.findMany({
      where: {
        dateEcheance: { gte: today, lte: cutoff },
        OR: [
          { modeRenouvellement: { not: ModeRenouvellement.RESILIATION } },
          { modeRenouvellement: null },
        ],
        affaire: { isActive: true, statut: AffaireStatut.PLACEMENT_REALISE },
      },
      include: {
        affaire: {
          include: { cedante: { select: { code: true, raisonSociale: true } } },
        },
      },
      orderBy: { dateEcheance: "asc" },
    });

    const currentYear = today.getUTCFullYear();
    const notYetFlagged = dueForRenewal.filter(
      (t) => t.dernierRappelRenouvellementAnnee !== currentYear,
    );
    if (notYetFlagged.length > 0) {
      await this.prisma.$transaction([
        this.prisma.traiteAffaire.updateMany({
          where: { id: { in: notYetFlagged.map((t) => t.id) } },
          data: { dernierRappelRenouvellementAnnee: currentYear },
        }),
        ...notYetFlagged.map((t) =>
          this.prisma.workflowTask.create({
            data: {
              type: "RENOUVELLEMENT_TRAITE",
              affaireId: t.affaire.id,
              description: `Renouvellement à préparer — traité ${t.affaire.numero} (${t.affaire.cedante.raisonSociale}), échéance ${t.dateEcheance.toLocaleDateString("fr-FR", { timeZone: "UTC" })}`,
              dueDate: t.dateEcheance,
            },
          }),
        ),
      ]);
      this.logger.log(
        `Renewal reminders created for ${notYetFlagged.length} treaty(ies)`,
      );
    }

    return dueForRenewal;
  }

  async getStats(year?: number) {
    const targetYear = year ?? new Date().getFullYear();
    const dateFrom = new Date(`${targetYear}-01-01`);
    const dateTo = new Date(`${targetYear}-12-31`);

    const [total, byType, pmds] = await Promise.all([
      this.prisma.traiteAffaire.count({
        where: {
          affaire: { isActive: true, statut: AffaireStatut.PLACEMENT_REALISE },
        },
      }),
      this.prisma.traiteAffaire.groupBy({
        by: ["reassuranceType"],
        where: {
          dateEffet: { gte: dateFrom, lte: dateTo },
          affaire: { isActive: true },
        },
        _count: { id: true },
        _sum: { pmd: true, primePrevisionnelle: true },
      }),
      this.prisma.pmdInstalment.aggregate({
        where: {
          traite: {
            affaire: {
              isActive: true,
              statut: AffaireStatut.PLACEMENT_REALISE,
            },
          },
          dateEcheance: { gte: dateFrom, lte: dateTo },
        },
        _sum: { montant: true },
        _count: { id: true },
      }),
    ]);

    return {
      totalTraitesActifs: total,
      byType: byType.map((b) => ({
        type: b.reassuranceType,
        count: b._count.id,
        totalPmd: Number(b._sum.pmd ?? 0),
        totalPrimePrevisionnelle: Number(b._sum.primePrevisionnelle ?? 0),
      })),
      pmdEcheancesAnnee: {
        count: pmds._count.id,
        totalMontant: Number(pmds._sum.montant ?? 0),
      },
      year: targetYear,
    };
  }

  async generateTreatyStatement(affaireId: string): Promise<Buffer> {
    const traite = await this.findOne(affaireId);
    const company = await this.prisma.companyProfile.findFirst();
    const situations = await this.prisma.situation.findMany({
      where: { traiteId: traite.id },
      include: { lines: true, cedante: true },
      orderBy: { createdAt: "desc" },
      take: 4,
    });
    return this.pdf.generateFromTemplate("treaty-statement", {
      traite,
      affaire: traite.affaire,
      company,
      situations,
      generatedAt: new Date().toLocaleDateString("fr-TN"),
    });
  }

  async generatePmdInvoice(affaireId: string): Promise<Buffer> {
    const traite = await this.findOne(affaireId);
    const company = await this.prisma.companyProfile.findFirst();
    return this.pdf.generateFromTemplate("pmd-invoice", {
      traite,
      affaire: traite.affaire,
      company,
      generatedAt: new Date().toLocaleDateString("fr-TN"),
    });
  }

  private assertDateOrder(effet?: string, echeance?: string): void {
    if (!effet || !echeance) return;
    if (new Date(effet) > new Date(echeance)) {
      throw new BadRequestException(
        "La date d'effet doit être antérieure ou égale à la date d'échéance",
      );
    }
  }
}
