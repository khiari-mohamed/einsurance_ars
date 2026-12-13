import {
  Injectable, NotFoundException, BadRequestException,
} from '@nestjs/common';
import {
  AffaireOrigine, AffaireStatut, AffaireType, CommissionMode, DocumentTypeCode, NegotiationStatus, Prisma,
  PayeurPrime, ReassuranceType, UserFonction,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';
import { CommissionCalculatorService } from './commission-calculator.service';
import { TreatyCalculatorService } from './traites/treaty-calculator.service';
import { ExchangeRatesService } from '../exchange-rates/exchange-rates.service';
import { AffaireWorkflowService } from './workflow.service';
import { CreateAffaireDto } from './dto/create-affaire.dto';
import { UpdateAffaireDto } from './dto/update-affaire.dto';
import { CreateNegotiationDto, UpdateNegotiationDto } from './dto/negotiation.dto';
import {
  assertLegacyXolCommissionInputsResolved,
  createTreatyDetail,
  persistNonProportionalLayers,
  persistTreatyCollections,
} from './traites/treaty-detail.persistence';
import { assertAffaireNotPlaced, lockAffaireForMutation } from './affaire-mutation-lock';
import { parseCalendarDate } from '../../utils/calendar-date.util';

@Injectable()
export class AffairesService {
  constructor(
    private prisma: PrismaService,
    private sequence: SequenceService,
    private commissionCalc: CommissionCalculatorService,
    private treatyCalc: TreatyCalculatorService,
    private workflow: AffaireWorkflowService,
    private exchangeRates: ExchangeRatesService,
  ) {}

  async findAll(filters: {
    cedanteId?: string;
    assureId?: string;
    statut?: AffaireStatut;
    type?: AffaireType;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const { cedanteId, assureId, statut, type, search, page = 1, limit = 20 } = filters;
    const skip = (page - 1) * limit;
    const where: any = { isActive: true };
    if (cedanteId) where.cedanteId = cedanteId;
    if (assureId) where.facultativeData = { is: { assureId } };
    if (statut) where.statut = statut;
    if (type) where.type = type;
    if (search) {
      where.OR = [
        { numero: { contains: search, mode: 'insensitive' } },
        { nom: { contains: search, mode: 'insensitive' } },
        { cedante: { raisonSociale: { contains: search, mode: 'insensitive' } } },
        { facultativeData: { assure: { raisonSociale: { contains: search, mode: 'insensitive' } } } },
        { traiteData: { referenceTraite: { contains: search, mode: 'insensitive' } } },
      ];
    }
    const [data, total] = await Promise.all([
      this.prisma.affaire.findMany({
        where,
        include: {
          cedante: { select: { id: true, code: true, raisonSociale: true, compteComptable: true } },
          chargeDossierUser: { select: { id: true, nom: true, prenom: true } },
          reassureurs: { include: { reassureur: { select: { id: true, code: true, raisonSociale: true } } } },
          facultativeData: {
            include: {
              assure: true,
              guaranteeLines: true,
              nonProportionalLines: {
                orderBy: { ordre: 'asc' },
                include: { placements: { include: { reassureur: true, installments: { orderBy: { numeroTranche: 'asc' } } } } },
              },
            },
          },
          traiteData: {
            include: {
              accountRubriques: true,
              pmdInstalments: true,
              sections: { orderBy: { ordre: 'asc' }, include: { placements: { include: { reassureur: true } }, rubrique: true } },
              nonProportionalLines: {
                orderBy: { ordre: 'asc' },
                include: { placements: { include: { reassureur: true, installments: { orderBy: { numeroTranche: 'asc' } } } } },
              },
            },
          },
          _count: { select: { sinistres: true, bordereaux: true } },
        },
        skip, take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.affaire.count({ where }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  /** Utilisateurs actifs avec la fonction CHARGE_DOSSIER — alimente la liste déroulante (réunion 04/12/2026). */
  async listChargeDossierOptions() {
    return this.prisma.user.findMany({
      where: { isActive: true, fonctions: { has: UserFonction.CHARGE_DOSSIER } },
      select: { id: true, nom: true, prenom: true },
      orderBy: [{ nom: 'asc' }, { prenom: 'asc' }],
    });
  }

  async findOne(id: string) {
    const a = await this.prisma.affaire.findUnique({
      where: { id },
      include: {
        cedante: true,
        chargeDossierUser: { select: { id: true, nom: true, prenom: true } },
        reassureurs: { include: { reassureur: { include: { bankAccounts: true } } } },
        facultativeData: {
          include: {
            assure: true,
            guaranteeLines: { orderBy: { ordre: 'asc' } },
            nonProportionalLines: {
              orderBy: { ordre: 'asc' },
              include: { placements: { include: { reassureur: true, installments: { orderBy: { numeroTranche: 'asc' } } } } },
            },
          },
        },
        traiteData: {
          include: {
            accountRubriques: { orderBy: { ordre: 'asc' } },
            pmdInstalments: { orderBy: { numeroTranche: 'asc' } },
            sections: { orderBy: { ordre: 'asc' }, include: { rubrique: true, placements: { include: { reassureur: true } } } },
            nonProportionalLines: {
              orderBy: { ordre: 'asc' },
              include: { placements: { include: { reassureur: true, installments: { orderBy: { numeroTranche: 'asc' } } } } },
            },
          },
        },
        sinistres: { orderBy: { createdAt: 'desc' }, take: 5 },
        bordereaux: { orderBy: { createdAt: 'desc' }, take: 5 },
        workflowTasks: { where: { statut: 'EN_ATTENTE' } },
        documents: { include: { document: true } },
        negotiations: { orderBy: [{ date: 'desc' }, { round: 'desc' }] },
      },
    });
    if (!a || !a.isActive) throw new NotFoundException('Affaire introuvable');
    return a;
  }

  async create(dto: CreateAffaireDto, userId: string) {
    this.assertChargeDossierInput(dto);
    const currencyCode = dto.currency ?? 'TND';
    const [cedante, currency, chargeDossier, assure] = await Promise.all([
      this.prisma.cedante.findFirst({
        where: { id: dto.cedanteId, isActive: true },
        select: { id: true },
      }),
      this.prisma.currency.findFirst({
        where: { code: currencyCode, isActive: true },
        select: { code: true },
      }),
      dto.chargeDossierId
        ? this.prisma.user.findUnique({
            where: { id: dto.chargeDossierId },
            select: { id: true, isActive: true, fonctions: true },
          })
        : Promise.resolve(null),
      dto.facultativeData
        ? this.prisma.assure.findFirst({
            where: { id: dto.facultativeData.assureId, isActive: true },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);
    if (!cedante) throw new BadRequestException('Cédante introuvable ou inactive');
    if (!currency) throw new BadRequestException(`Devise introuvable ou inactive: ${currencyCode}`);
    if (dto.chargeDossierId && (
      !chargeDossier?.isActive
      || (dto.chargeDossierId !== userId && !chargeDossier.fonctions.includes(UserFonction.CHARGE_DOSSIER))
    )) {
      throw new BadRequestException(
        'Le chargé de dossier doit être actif et, s’il s’agit d’un autre utilisateur, avoir la fonction CHARGE_DOSSIER',
      );
    }
    if (dto.facultativeData && !assure) throw new BadRequestException('Assuré introuvable ou inactif');

    const roe = dto.roe ?? (dto.currency && dto.currency !== 'TND'
      ? (await this.exchangeRates.getLatestRate(dto.currency)).taux
      : dto.roe);
    // Validate type ↔ data consistency
    if (dto.type === AffaireType.FACULTATIVE && !dto.facultativeData) {
      throw new BadRequestException('facultativeData requis pour type FACULTATIVE');
    }
    const isTreaty = dto.type === AffaireType.TRAITE || dto.type === AffaireType.FAC_OB;
    if (isTreaty && !dto.traiteData) {
      throw new BadRequestException('traiteData requis pour type TRAITE ou FAC_OB');
    }
    if (dto.type === AffaireType.FACULTATIVE && dto.traiteData) {
      throw new BadRequestException('traiteData ne doit pas être fourni pour type FACULTATIVE');
    }
    if (isTreaty && dto.facultativeData) {
      throw new BadRequestException('facultativeData ne doit pas être fourni pour type TRAITE ou FAC_OB');
    }

    const reassureurs = dto.reassureurs ?? [];
    if (
      isTreaty
      && dto.traiteData?.reassuranceType === ReassuranceType.NON_PROPORTIONNEL
      && reassureurs.length > 0
    ) {
      throw new BadRequestException('Les réassureurs non proportionnels doivent être définis par couche');
    }
    if (dto.type === AffaireType.FACULTATIVE && dto.facultativeData?.reassuranceType === ReassuranceType.NON_PROPORTIONNEL && reassureurs.length > 0) {
      throw new BadRequestException('Les réassureurs non proportionnels doivent être définis par couche');
    }
    if (dto.type === AffaireType.FACULTATIVE && dto.facultativeData?.reassuranceType === ReassuranceType.PROPORTIONNEL && reassureurs.length > 0) {
      this.commissionCalc.validateSharesCap(reassureurs, Number(dto.facultativeData!.tauxCession));
      this.validateFacultativeReinsurerInputs(reassureurs);
    }
    this.assertNoDuplicateReassureurs(reassureurs);

    if (dto.type === AffaireType.FACULTATIVE) {
      if (dto.facultativeData?.prime100Pct == null || dto.facultativeData.tauxCession == null) {
        throw new BadRequestException('prime100Pct et tauxCession sont requis pour une affaire facultative');
      }
    }
    if (dto.type === AffaireType.FACULTATIVE && dto.facultativeData?.reassuranceType === ReassuranceType.PROPORTIONNEL) {
      if (!(Number(dto.facultativeData!.prime100Pct) > 0)) {
        throw new BadRequestException('La prime 100% globale est obligatoire et doit être positive');
      }
    }

    // Validate reassureurs exist
    const layerReassureurIds = [
      ...(dto.facultativeData?.nonProportionalLines ?? []).flatMap((line) =>
        (line.placements ?? []).map((placement) => placement.reassureurId)),
      ...(dto.traiteData?.sections ?? []).flatMap((section) =>
        (section.placements ?? []).map((placement) => placement.reassureurId)),
      ...(dto.traiteData?.nonProportionalLines ?? []).flatMap((line) =>
        (line.placements ?? []).map((placement) => placement.reassureurId)),
    ];
    const reassureurIds = [...new Set([
      ...reassureurs.map((r) => r.reassureurId),
      ...layerReassureurIds,
    ])];
    const found = await this.prisma.reassureur.findMany({
      where: { id: { in: reassureurIds }, isActive: true },
    });
    if (found.length !== reassureurIds.length) {
      throw new BadRequestException('Un ou plusieurs réassureurs sont introuvables ou inactifs');
    }

    if (dto.facultativeData) {
      this.assertDateOrder(dto.facultativeData.dateEffet, dto.facultativeData.dateEcheance);
    }
    if (dto.traiteData) {
      this.assertDateOrder(dto.traiteData.dateEffet, dto.traiteData.dateEcheance);
    }

    const numero = await this.sequence.next('AFFAIRE');

    let reassureurData: any[] = reassureurs.map((r) => ({
      reassureurId: r.reassureurId,
      partPct: r.partPct,
      prime100Pct: dto.type === AffaireType.FACULTATIVE
        ? Number(dto.facultativeData!.prime100Pct)
        : r.prime100Pct,
      tauxCommissionCedante: r.tauxCommissionCedante,
      isLeader: r.isLeader ?? false,
      commissionMode: r.commissionMode ?? CommissionMode.CALCULABLE,
      tauxCommissionArs: r.tauxCommissionArs,
      commissionForfait: r.commissionForfait,
    }));

    // Compute commission amounts if facultative
    if (
      dto.type === AffaireType.FACULTATIVE
      && dto.facultativeData?.reassuranceType === ReassuranceType.PROPORTIONNEL
      && dto.facultativeData
    ) {
      const fac = dto.facultativeData;
      const legacyPrime100 = Number(fac.prime100Pct);
      const legacyTauxCedante = Number(
        fac.tauxCommissionCedante ?? reassureurs[0]?.tauxCommissionCedante ?? 0,
      );
      const results = this.commissionCalc.calculate({
        prime100Pct: legacyPrime100,
        reassureurs: reassureurs.map((r) => ({
          reassureurId: r.reassureurId,
          partPct: r.partPct,
          prime100Pct: legacyPrime100,
          tauxCommissionCedante: r.tauxCommissionCedante ?? legacyTauxCedante,
          commissionMode: r.commissionMode ?? CommissionMode.CALCULABLE,
          tauxCommissionArs: r.tauxCommissionArs,
          commissionForfait: r.commissionForfait,
        })),
      });

      reassureurData = reassureurData.map((r) => {
        const calc = results.find((res) => res.reassureurId === r.reassureurId);
        if (!calc) return r;
        return {
          ...r,
          primeBrute: calc.primeBrute,
          commissionArs: calc.commissionArs,
          commissionCedante: calc.commissionCedante,
          primeNetteCedante: calc.primeNetteCedante,
          primeNetteReassureur: calc.primeNetteReassureur,
        };
      });
    }
    if (
      isTreaty
      && dto.traiteData?.reassuranceType === ReassuranceType.PROPORTIONNEL
      && dto.traiteData.primePrevisionnelle
    ) {
      const primePrev = Number(dto.traiteData.primePrevisionnelle);
      const tauxCommCed = Number(dto.traiteData.tauxCommissionCedante ?? 0);

      const results = this.treatyCalc.calculateTreatyDistribution({
        primeCede: primePrev,
        tauxCommissionCedante: tauxCommCed,
        reassureurs: reassureurs.map((r) => ({
          reassureurId: r.reassureurId,
          partPct: r.partPct,
          tauxCommissionCedante: r.tauxCommissionCedante ?? tauxCommCed,
          commissionMode: r.commissionMode ?? CommissionMode.CALCULABLE,
          tauxCommissionArs: r.tauxCommissionArs ?? 0,
          commissionForfait: r.commissionForfait,
        })),
      });

      reassureurData = reassureurData.map((r) => {
        const calc = results.find((res) => res.reassureurId === r.reassureurId);
        if (!calc) return r;
        return {
          ...r,
          primeBrute: calc.primeBrute,
          commissionCedante: calc.commissionCedante,
          primeNetteCedante: calc.primeNetteCedante,
          commissionArs: calc.commissionArs,
          primeNetteReassureur: calc.primeNetteReassureur,
        };
      });
    }

    const { affaire } = await this.prisma.$transaction(async (tx) => {
      const affaire = await tx.affaire.create({
        data: {
          numero,
          type: dto.type,
          statut: AffaireStatut.EN_COTATION,
          cedanteId: dto.cedanteId,
          modePaiement: dto.modePaiement ?? 'PAR_AFFAIRE',
          currency: dto.currency ?? 'TND',
          roe,
          nom: dto.nom,
          renouvellementDetails: dto.renouvellementDetails,
          origine: dto.origine ?? AffaireOrigine.NOUVELLE,
          renouvelleDeId: dto.renouvelleDeId,
          chargeDossierId: dto.chargeDossierId,
          chargeDossier: dto.chargeDossier,
          reassureurs: { create: reassureurData },
          facultativeData: dto.facultativeData
            ? {
                create: {
                  reassuranceType: dto.facultativeData.reassuranceType,
                  payeurPrime: dto.facultativeData.payeurPrime ?? PayeurPrime.CEDANTE,
                  assureId: dto.facultativeData.assureId,
                  dateEffet: parseCalendarDate(dto.facultativeData.dateEffet),
                  dateEcheance: parseCalendarDate(dto.facultativeData.dateEcheance),
                  modeRenouvellement: dto.facultativeData.modeRenouvellement,
                  paysAssure: dto.facultativeData.paysAssure,
                  branche: dto.facultativeData.branche,
                  produit: dto.facultativeData.produit,
                  garantie: dto.facultativeData.garantie,
                  numeroPoliceCedante: dto.facultativeData.numeroPoliceCedante,
                  prime100Pct: dto.facultativeData.prime100Pct,
                  tauxPrime: dto.facultativeData.tauxPrime,
                  tauxCession: dto.facultativeData.tauxCession,
                  // FIX (Affaires pass — precision consistency): rounded
                  // to 3 decimals, matching the rounding applied above and
                  // in FacultativeService — previously stored raw
                  // floating-point.
                  primeCedee: this.round3(
                    Number(dto.facultativeData.prime100Pct)
                      * (Number(dto.facultativeData.tauxCession) / 100),
                  ),
                  tauxCommissionCedante: dto.facultativeData.tauxCommissionCedante,
                  commissionCedante: (dto.facultativeData.tauxCommissionCedante
                    ?? reassureurs[0]?.tauxCommissionCedante)
                    ? this.round3(
                        Number(dto.facultativeData.prime100Pct) *
                          (Number(dto.facultativeData.tauxCession) / 100) *
                          (Number(dto.facultativeData.tauxCommissionCedante
                            ?? reassureurs[0]?.tauxCommissionCedante) / 100),
                      )
                    : null,
                  guaranteeLines: dto.facultativeData.guaranteeLines
                    ? { create: dto.facultativeData.guaranteeLines }
                    : undefined,
                },
              }
            : undefined,
        },
        include: {
          cedante: true,
          reassureurs: { include: { reassureur: true } },
          facultativeData: { include: { assure: true, guaranteeLines: true } },
          traiteData: { include: { accountRubriques: true, pmdInstalments: true } },
        },
      });
      if (dto.traiteData) {
        await createTreatyDetail(
          tx,
          affaire.id,
          dto.type,
          dto.traiteData,
          this.commissionCalc,
        );
      }
      if (dto.facultativeData?.nonProportionalLines?.length) {
        await persistNonProportionalLayers(
          tx,
          { facultativeId: affaire.facultativeData!.id },
          dto.facultativeData.nonProportionalLines,
          this.commissionCalc,
        );
      }
      await tx.documentChecklist.create({
        data: {
          affaireId: affaire.id,
          items: { create: this.getDefaultChecklistItems(found) },
        },
      });

      await tx.auditLog.create({
        data: { userId, action: 'AFFAIRE_CREATED', entityType: 'Affaire', entityId: affaire.id, after: { numero, type: dto.type } },
      });

      return { affaire };
    });

    if (
      dto.type === AffaireType.FACULTATIVE
      && dto.facultativeData?.reassuranceType === ReassuranceType.PROPORTIONNEL
      && reassureurs.length > 0
    ) {
      await this.recalculateCommissions(affaire.id);
    }
    return this.findOne(affaire.id);
  }

  async update(id: string, dto: UpdateAffaireDto, userId: string) {
    this.assertChargeDossierInput(dto);
    if (dto.currency !== undefined) {
      const currency = await this.prisma.currency.findFirst({
        where: { code: dto.currency, isActive: true },
        select: { code: true },
      });
      if (!currency) throw new BadRequestException(`Devise introuvable ou inactive: ${dto.currency}`);
    }
    if (dto.chargeDossierId) {
      const chargeDossier = await this.prisma.user.findUnique({
        where: { id: dto.chargeDossierId },
        select: { id: true, isActive: true, fonctions: true },
      });
      if (
        !chargeDossier?.isActive
        || (dto.chargeDossierId !== userId && !chargeDossier.fonctions.includes(UserFonction.CHARGE_DOSSIER))
      ) {
        throw new BadRequestException(
          'Le chargé de dossier doit être actif et, s’il s’agit d’un autre utilisateur, avoir la fonction CHARGE_DOSSIER',
        );
      }
    }
    if (dto.facultativeData?.assureId) {
      const assure = await this.prisma.assure.findFirst({
        where: { id: dto.facultativeData.assureId, isActive: true },
        select: { id: true },
      });
      if (!assure) throw new BadRequestException('Assuré introuvable ou inactif');
    }

    await this.prisma.$transaction(async (tx) => {
      const lockedStatus = await lockAffaireForMutation(tx, id);
      const affaire = await tx.affaire.findUniqueOrThrow({
        where: { id },
        include: {
          reassureurs: true,
          facultativeData: true,
          traiteData: { include: { sections: { include: { placements: true } } } },
        },
      });

      if (affaire.statut === AffaireStatut.PLACEMENT_REALISE) {
        const topLevelChanges = Object.keys(dto).filter(
          (key) => !['renouvellementDetails', 'facultativeData', 'traiteData'].includes(key),
        );
        const hasInvalidFacultativeChange = dto.facultativeData
          ? Object.keys(dto.facultativeData).some((key) => key !== 'modeRenouvellement')
          : false;
        const hasInvalidTreatyChange = dto.traiteData
          ? Object.keys(dto.traiteData).some((key) => key !== 'modeRenouvellement')
          : false;
        if (topLevelChanges.length || hasInvalidFacultativeChange || hasInvalidTreatyChange) {
          throw new BadRequestException('Une affaire placée ne peut plus être modifiée, sauf son mode de renouvellement');
        }
      }
      if (dto.facultativeData && affaire.type !== AffaireType.FACULTATIVE) {
        throw new BadRequestException('Cette affaire n\'est pas de type FACULTATIVE');
      }
      if (dto.traiteData && affaire.type !== AffaireType.TRAITE && affaire.type !== AffaireType.FAC_OB) {
        throw new BadRequestException('Cette affaire n\'est pas de type TRAITE ou FAC_OB');
      }
      if (dto.facultativeData?.dateEffet || dto.facultativeData?.dateEcheance) {
        this.assertDateOrder(
          dto.facultativeData.dateEffet ?? affaire.facultativeData?.dateEffet?.toISOString(),
          dto.facultativeData.dateEcheance ?? affaire.facultativeData?.dateEcheance?.toISOString(),
        );
      }
      if (dto.traiteData?.dateEffet || dto.traiteData?.dateEcheance) {
        this.assertDateOrder(
          dto.traiteData.dateEffet ?? affaire.traiteData?.dateEffet?.toISOString(),
          dto.traiteData.dateEcheance ?? affaire.traiteData?.dateEcheance?.toISOString(),
        );
      }
      if (dto.facultativeData?.prime100Pct !== undefined && !(Number(dto.facultativeData.prime100Pct) > 0)) {
        throw new BadRequestException('La prime 100% globale doit être positive');
      }

      const storedReassuranceType =
        affaire.facultativeData?.reassuranceType ?? affaire.traiteData?.reassuranceType;
      const effectiveTauxCession =
        dto.facultativeData?.tauxCession ?? Number(affaire.facultativeData?.tauxCession ?? 0);
      if (storedReassuranceType === ReassuranceType.NON_PROPORTIONNEL && dto.reassureurs?.length) {
        throw new BadRequestException('Les réassureurs non proportionnels doivent être définis par couche');
      }
      if (
        dto.traiteData
        && storedReassuranceType === ReassuranceType.PROPORTIONNEL
        && dto.traiteData.nonProportionalLines?.length
      ) {
        throw new BadRequestException('Un traité proportionnel ne peut pas recevoir de couches XOL');
      }
      if (
        dto.traiteData
        && storedReassuranceType === ReassuranceType.NON_PROPORTIONNEL
        && dto.traiteData.sections?.length
      ) {
        throw new BadRequestException('Un traité non proportionnel ne peut pas recevoir de sections');
      }
      if (
        dto.facultativeData
        && storedReassuranceType === ReassuranceType.PROPORTIONNEL
        && dto.facultativeData.nonProportionalLines?.length
      ) {
        throw new BadRequestException('Une affaire facultative proportionnelle ne peut pas recevoir de couches XOL');
      }
      if (dto.reassureurs?.length) {
        const ids = [...new Set(dto.reassureurs.map((r) => r.reassureurId))];
        const activeReassureurs = await tx.reassureur.findMany({
          where: { id: { in: ids }, isActive: true },
          select: { id: true },
        });
        if (activeReassureurs.length !== ids.length) {
          throw new BadRequestException('Un ou plusieurs réassureurs sont introuvables ou inactifs');
        }
      }
      if (
        storedReassuranceType === ReassuranceType.PROPORTIONNEL
        && affaire.type === AffaireType.FACULTATIVE
      ) {
        const sharesToCheck = dto.reassureurs
          ?? (dto.facultativeData?.tauxCession !== undefined
            ? affaire.reassureurs.map((r) => ({ partPct: Number(r.partPct) }))
            : undefined);
        if (sharesToCheck) this.commissionCalc.validateSharesCap(sharesToCheck, effectiveTauxCession);
      }
      if (dto.reassureurs) {
        this.assertNoDuplicateReassureurs(dto.reassureurs);
        if (affaire.type === AffaireType.FACULTATIVE) {
          this.validateFacultativeReinsurerInputs(dto.reassureurs);
        }
      }
      if (
        (affaire.type === AffaireType.TRAITE || affaire.type === AffaireType.FAC_OB)
        && storedReassuranceType === ReassuranceType.PROPORTIONNEL
      ) {
        const effectiveHeaderPlacements = dto.reassureurs ?? affaire.reassureurs;
        const effectiveSectionPlacements = dto.traiteData?.sections !== undefined
          ? dto.traiteData.sections.flatMap((section) => section.placements ?? [])
          : affaire.traiteData?.sections.flatMap((section) => section.placements) ?? [];
        if (effectiveHeaderPlacements.length > 0 && effectiveSectionPlacements.length > 0) {
          throw new BadRequestException(
            'Un traité proportionnel ne peut pas mélanger les placements en en-tête et les placements par section',
          );
        }
      }
      const effectivePrime100Pct =
        affaire.type === AffaireType.FACULTATIVE
          ? Number(dto.facultativeData?.prime100Pct ?? affaire.facultativeData?.prime100Pct ?? 0)
          : undefined;

      if (lockedStatus === AffaireStatut.PLACEMENT_REALISE) {
        const topLevelChanges = Object.keys(dto).filter(
          (key) => !['renouvellementDetails', 'facultativeData', 'traiteData'].includes(key),
        );
        const hasInvalidFacultativeChange = dto.facultativeData
          ? Object.keys(dto.facultativeData).some((key) => key !== 'modeRenouvellement')
          : false;
        const hasInvalidTreatyChange = dto.traiteData
          ? Object.keys(dto.traiteData).some((key) => key !== 'modeRenouvellement')
          : false;
        if (topLevelChanges.length || hasInvalidFacultativeChange || hasInvalidTreatyChange) {
          throw new BadRequestException('Une affaire placée ne peut plus être modifiée, sauf son mode de renouvellement');
        }
      }

      if (dto.reassureurs) {
        await tx.affaireReassureur.deleteMany({ where: { affaireId: id } });
      }

      const updatedAffaire = await tx.affaire.update({
        where: { id },
        data: {
          ...(dto.modePaiement && { modePaiement: dto.modePaiement }),
          ...(dto.currency && { currency: dto.currency }),
          ...(dto.roe !== undefined && { roe: dto.roe }),
          ...((dto.chargeDossierId !== undefined || dto.chargeDossier !== undefined) && {
            chargeDossierId: dto.chargeDossierId || null,
            chargeDossier: dto.chargeDossier || null,
          }),
          ...(dto.nom !== undefined && { nom: dto.nom }),
          ...(dto.renouvellementDetails !== undefined && { renouvellementDetails: dto.renouvellementDetails }),
          ...(dto.reassureurs && {
            reassureurs: {
              create: dto.reassureurs.map((r) => ({
                reassureurId: r.reassureurId,
                partPct: r.partPct,
                prime100Pct: affaire.type === AffaireType.FACULTATIVE
                  ? effectivePrime100Pct
                  : r.prime100Pct,
                  tauxCommissionCedante: r.tauxCommissionCedante,
                  isLeader: r.isLeader ?? false,
                commissionMode: r.commissionMode ?? CommissionMode.CALCULABLE,
                tauxCommissionArs: r.tauxCommissionArs,
                commissionForfait: r.commissionForfait,
              })),
            },
          }),
          ...(dto.facultativeData && {
            facultativeData: {
              update: {
                ...(dto.facultativeData.assureId !== undefined && { assure: { connect: { id: dto.facultativeData.assureId } } }),
                ...(dto.facultativeData.dateEffet && { dateEffet: parseCalendarDate(dto.facultativeData.dateEffet) }),
                ...(dto.facultativeData.dateEcheance && { dateEcheance: parseCalendarDate(dto.facultativeData.dateEcheance) }),
                ...(dto.facultativeData.modeRenouvellement !== undefined && { modeRenouvellement: dto.facultativeData.modeRenouvellement }),
                ...(dto.facultativeData.payeurPrime !== undefined && { payeurPrime: dto.facultativeData.payeurPrime }),
                ...(dto.facultativeData.paysAssure !== undefined && { paysAssure: dto.facultativeData.paysAssure }),
                ...(dto.facultativeData.branche !== undefined && { branche: dto.facultativeData.branche }),
                ...(dto.facultativeData.produit !== undefined && { produit: dto.facultativeData.produit }),
                ...(dto.facultativeData.garantie !== undefined && { garantie: dto.facultativeData.garantie }),
                ...(dto.facultativeData.numeroPoliceCedante !== undefined && {
                  numeroPoliceCedante: dto.facultativeData.numeroPoliceCedante,
                }),
                ...(dto.facultativeData.guaranteeLines !== undefined && {
                  guaranteeLines: { deleteMany: {}, create: dto.facultativeData.guaranteeLines },
                }),
                ...(() => {
                  const needsRecompute =
                    dto.facultativeData.prime100Pct !== undefined ||
                    dto.facultativeData.tauxCession !== undefined ||
                    dto.facultativeData.tauxCommissionCedante !== undefined;

                  if (!needsRecompute) {
                    return dto.facultativeData.tauxPrime !== undefined
                      ? { tauxPrime: dto.facultativeData.tauxPrime }
                      : {};
                  }

                  const prime100 = dto.facultativeData.prime100Pct ?? Number(affaire.facultativeData?.prime100Pct ?? 0);
                  const tauxCession = dto.facultativeData.tauxCession ?? Number(affaire.facultativeData?.tauxCession ?? 0);
                  const tauxComm = dto.facultativeData.tauxCommissionCedante ?? Number(affaire.facultativeData?.tauxCommissionCedante ?? 0);
                  const primeCedee = this.round3(prime100 * (tauxCession / 100));
                  const commissionCedante = tauxComm
                    ? this.round3(prime100 * (tauxCession / 100) * (tauxComm / 100))
                    : null;

                  return {
                    ...(dto.facultativeData.prime100Pct !== undefined && { prime100Pct: prime100 }),
                    ...(dto.facultativeData.tauxPrime !== undefined && { tauxPrime: dto.facultativeData.tauxPrime }),
                    ...(dto.facultativeData.tauxCession !== undefined && { tauxCession }),
                    ...(dto.facultativeData.tauxCommissionCedante !== undefined && { tauxCommissionCedante: tauxComm }),
                    primeCedee,
                    commissionCedante,
                  };
                })(),
              },
            },
          }),
          ...(dto.traiteData && {
            traiteData: {
              update: {
                ...(dto.traiteData.referenceTraite !== undefined && { referenceTraite: dto.traiteData.referenceTraite }),
                ...(dto.traiteData.formeCouverture !== undefined && { formeCouverture: dto.traiteData.formeCouverture }),
                ...(dto.traiteData.dateEffet && {
                  dateEffet: parseCalendarDate(dto.traiteData.dateEffet),
                  anneeSouscription: parseCalendarDate(dto.traiteData.dateEffet).getUTCFullYear(),
                }),
                ...(dto.traiteData.dateEcheance && { dateEcheance: parseCalendarDate(dto.traiteData.dateEcheance) }),
                ...(dto.traiteData.modeRenouvellement !== undefined && { modeRenouvellement: dto.traiteData.modeRenouvellement }),
                ...(dto.traiteData.dateAvisResiliation !== undefined && {
                  dateAvisResiliation: dto.traiteData.dateAvisResiliation ? parseCalendarDate(dto.traiteData.dateAvisResiliation) : null,
                }),
                ...(dto.traiteData.zoneGeographique !== undefined && { zoneGeographique: dto.traiteData.zoneGeographique }),
                ...(dto.traiteData.branche !== undefined && { branche: dto.traiteData.branche }),
                ...(dto.traiteData.produit !== undefined && { produit: dto.traiteData.produit }),
                ...(dto.traiteData.garantie !== undefined && { garantie: dto.traiteData.garantie }),
                ...(dto.traiteData.primePrevisionnelle !== undefined && { primePrevisionnelle: dto.traiteData.primePrevisionnelle }),
                ...(dto.traiteData.pmd !== undefined && { pmd: dto.traiteData.pmd }),
                ...(dto.traiteData.tauxCommissionCedante !== undefined && { tauxCommissionCedante: dto.traiteData.tauxCommissionCedante }),
                ...(dto.traiteData.commissionLiquidationArs !== undefined && { commissionLiquidationArs: dto.traiteData.commissionLiquidationArs }),
                ...(dto.traiteData.seuilNotification !== undefined && { seuilNotification: dto.traiteData.seuilNotification }),
                ...(dto.traiteData.periodicite && { periodicite: dto.traiteData.periodicite }),
              },
            },
          }),
        },
        include: {
          cedante: true,
          reassureurs: { include: { reassureur: true } },
          facultativeData: { include: { assure: true, guaranteeLines: true } },
          traiteData: { include: { accountRubriques: true, pmdInstalments: true } },
        },
      });
      if (dto.traiteData && affaire.traiteData) {
        await persistTreatyCollections(
          tx,
          affaire.traiteData.id,
          dto.traiteData,
          this.commissionCalc,
        );
      }
      if (
        dto.facultativeData?.nonProportionalLines !== undefined
        && affaire.facultativeData
      ) {
        await assertLegacyXolCommissionInputsResolved(
          tx,
          { facultativeId: affaire.facultativeData.id },
          dto.facultativeData.nonProportionalLines,
        );
        await tx.nonProportionalLine.deleteMany({
          where: { facultativeId: affaire.facultativeData.id },
        });
        await persistNonProportionalLayers(
          tx,
          { facultativeId: affaire.facultativeData.id },
          dto.facultativeData.nonProportionalLines,
          this.commissionCalc,
        );
      }
      if (
        affaire.type === AffaireType.FACULTATIVE
        && affaire.facultativeData?.reassuranceType === ReassuranceType.PROPORTIONNEL
        && (
          dto.facultativeData?.prime100Pct !== undefined ||
          dto.facultativeData?.tauxCession !== undefined ||
          dto.facultativeData?.tauxCommissionCedante !== undefined ||
          dto.reassureurs
        )
      ) {
        await this.recalculateCommissions(id, tx);
      }
      if ((affaire.type === AffaireType.TRAITE || affaire.type === AffaireType.FAC_OB) && (
        dto.traiteData?.primePrevisionnelle !== undefined ||
        dto.traiteData?.tauxCommissionCedante !== undefined ||
        dto.reassureurs
      )) {
        await this.recalculateTreatyDistribution(id, tx);
      }
      return updatedAffaire;
    });

    await this.prisma.auditLog.create({
      data: { userId, action: 'AFFAIRE_UPDATED', entityType: 'Affaire', entityId: id },
    });

    return this.findOne(id);
  }

  async changeStatus(id: string, statut: AffaireStatut, userId: string) {
    await this.workflow.transition(id, statut, userId);
    return this.findOne(id);
  }

  async createNegotiation(affaireId: string, dto: CreateNegotiationDto, userId: string) {
    const affaire = await this.prisma.affaire.findUnique({ where: { id: affaireId }, select: { id: true, isActive: true } });
    if (!affaire || !affaire.isActive) throw new NotFoundException('Affaire introuvable');
    const latest = await this.prisma.affaireNegotiation.findFirst({
      where: { affaireId },
      orderBy: { round: 'desc' },
      select: { round: true },
    });
    const negotiation = await this.prisma.affaireNegotiation.create({
      data: {
        affaireId,
        round: dto.round ?? (latest ? latest.round + 1 : 1),
        date: new Date(dto.date),
        counterparty: dto.counterparty.trim(),
        subject: dto.subject,
        currentValue: dto.currentValue?.trim() || null,
        proposedValue: dto.proposedValue?.trim() || null,
        status: dto.status ?? NegotiationStatus.EN_COURS,
        deadline: dto.deadline ? new Date(dto.deadline) : null,
        notes: dto.notes?.trim() || null,
        createdByUserId: userId,
      },
    });
    await this.prisma.auditLog.create({
      data: { userId, action: 'NEGOTIATION_CREATED', entityType: 'AffaireNegotiation', entityId: negotiation.id },
    });
    return negotiation;
  }

  async updateRenewalDetails(affaireId: string, details: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockAffaireForMutation(tx, affaireId);
      return tx.affaire.update({
        where: { id: affaireId },
        data: { renouvellementDetails: details?.trim() || null },
      });
    });
  }

  async updateNegotiation(affaireId: string, negotiationId: string, dto: UpdateNegotiationDto, userId: string) {
    const existing = await this.prisma.affaireNegotiation.findFirst({ where: { id: negotiationId, affaireId } });
    if (!existing) throw new NotFoundException('Négociation introuvable');
    const updated = await this.prisma.affaireNegotiation.update({
      where: { id: negotiationId },
      data: {
        ...(dto.round !== undefined && { round: dto.round }),
        ...(dto.date !== undefined && { date: new Date(dto.date) }),
        ...(dto.counterparty !== undefined && { counterparty: dto.counterparty.trim() }),
        ...(dto.subject !== undefined && { subject: dto.subject }),
        ...(dto.currentValue !== undefined && { currentValue: dto.currentValue?.trim() || null }),
        ...(dto.proposedValue !== undefined && { proposedValue: dto.proposedValue?.trim() || null }),
        ...(dto.status !== undefined && { status: dto.status }),
        ...(dto.deadline !== undefined && { deadline: dto.deadline ? new Date(dto.deadline) : null }),
        ...(dto.notes !== undefined && { notes: dto.notes?.trim() || null }),
      },
    });
    await this.prisma.auditLog.create({
      data: { userId, action: 'NEGOTIATION_UPDATED', entityType: 'AffaireNegotiation', entityId: negotiationId },
    });
    return updated;
  }

  async deleteNegotiation(affaireId: string, negotiationId: string, userId: string) {
    const existing = await this.prisma.affaireNegotiation.findFirst({ where: { id: negotiationId, affaireId } });
    if (!existing) throw new NotFoundException('Négociation introuvable');
    await this.prisma.affaireNegotiation.delete({ where: { id: negotiationId } });
    await this.prisma.auditLog.create({
      data: { userId, action: 'NEGOTIATION_DELETED', entityType: 'AffaireNegotiation', entityId: negotiationId },
    });
  }

  async remove(id: string, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const statut = await lockAffaireForMutation(tx, id);
      if (statut === AffaireStatut.PLACEMENT_REALISE) {
        throw new BadRequestException('Impossible de supprimer une affaire placée');
      }
      const updated = await tx.affaire.update({ where: { id }, data: { isActive: false } });
      await tx.auditLog.create({
        data: { userId, action: 'AFFAIRE_DELETED', entityType: 'Affaire', entityId: id },
      });
      return updated;
    });
  }

  /** Recalculate and persist commission amounts on a facultative affaire */
  async recalculateCommissions(
    affaireId: string,
    db?: Prisma.TransactionClient,
  ): Promise<void> {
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
      affaire.type !== AffaireType.FACULTATIVE
      || !affaire.facultativeData
      || affaire.facultativeData.reassuranceType !== ReassuranceType.PROPORTIONNEL
      || affaire.reassureurs.length === 0
    ) return;

    const fac = affaire.facultativeData;

    const results = this.commissionCalc.calculate({
      prime100Pct: Number(fac.prime100Pct),
      tauxCommissionCedante: Number(fac.tauxCommissionCedante ?? 0),
      reassureurs: affaire.reassureurs.map((r) => ({
        reassureurId: r.reassureurId,
        partPct: Number(r.partPct),
        prime100Pct: Number(fac.prime100Pct),
        tauxCommissionCedante: r.tauxCommissionCedante == null
          ? undefined
          : Number(r.tauxCommissionCedante),
        commissionMode: r.commissionMode,
        tauxCommissionArs: Number(r.tauxCommissionArs ?? 0),
        commissionForfait: r.commissionForfait ? Number(r.commissionForfait) : undefined,
      })),
    });

    await Promise.all(
      results.map((res) =>
        db.affaireReassureur.updateMany({
          where: { affaireId, reassureurId: res.reassureurId },
          data: {
            prime100Pct: Number(fac.prime100Pct),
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
  }
  private async recalculateTreatyDistribution(
    affaireId: string,
    db?: Prisma.TransactionClient,
  ): Promise<void> {
    if (!db) {
      await this.prisma.$transaction(async (tx) => {
        assertAffaireNotPlaced(await lockAffaireForMutation(tx, affaireId));
        await this.recalculateTreatyDistribution(affaireId, tx);
      });
      return;
    }
    const affaire = await db.affaire.findUniqueOrThrow({
      where: { id: affaireId },
      include: { traiteData: true, reassureurs: true },
    });

    if (
      (affaire.type !== AffaireType.TRAITE && affaire.type !== AffaireType.FAC_OB)
      || !affaire.traiteData
      || affaire.traiteData.reassuranceType !== ReassuranceType.PROPORTIONNEL
    ) return;

    const traite = affaire.traiteData;
    const primePrevisionnelle = Number(traite.primePrevisionnelle ?? 0);
    if (affaire.reassureurs.length === 0) return;

    const tauxCommCed = Number(traite.tauxCommissionCedante ?? 0);

    const results = this.treatyCalc.calculateTreatyDistribution({
      primeCede: primePrevisionnelle,
      tauxCommissionCedante: tauxCommCed,
      reassureurs: affaire.reassureurs.map((r) => ({
        reassureurId: r.reassureurId,
        partPct: Number(r.partPct),
        tauxCommissionCedante: Number(r.tauxCommissionCedante ?? tauxCommCed),
        commissionMode: r.commissionMode,
        tauxCommissionArs: Number(r.tauxCommissionArs ?? 0),
        commissionForfait: r.commissionForfait ? Number(r.commissionForfait) : undefined,
      })),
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
  }

  private assertNoDuplicateReassureurs(reassureurs: { reassureurId: string }[]): void {
    const ids = reassureurs.map((r) => r.reassureurId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Un même réassureur ne peut apparaître qu\'une seule fois dans la table de participation');
    }
  }

  private assertChargeDossierInput(input: {
    chargeDossierId?: string | null;
    chargeDossier?: string | null;
  }): void {
    if (input.chargeDossierId && input.chargeDossier?.trim()) {
      throw new BadRequestException('Choisir un chargé de dossier dans la liste ou saisir son nom, pas les deux');
    }
  }

  private assertDateOrder(effet?: string, echeance?: string): void {
    if (!effet || !echeance) return;
    if (new Date(effet) > new Date(echeance)) {
      throw new BadRequestException("La date d'effet doit être antérieure ou égale à la date d'échéance");
    }
  }

  private getDefaultChecklistItems(
    reassureurs: { id: string; raisonSociale: string }[],
  ) {
    const items: {
      documentType: DocumentTypeCode;
      libelle: string;
      isMandatory: boolean;
      ordre: number;
      reassureurId?: string;
      requiredFrom?: AffaireStatut;
    }[] = [
      { documentType: DocumentTypeCode.NOTE_SYNTHESE, libelle: 'Note de Synthèse', isMandatory: true, ordre: 1 },
      { documentType: DocumentTypeCode.SLIP_COTATION, libelle: 'Slip de cotation', isMandatory: true, ordre: 2 },
      { documentType: DocumentTypeCode.ORDRE_ASSURANCE, libelle: "Ordre d'assurance (signé)", isMandatory: true, ordre: 3 },
      { documentType: DocumentTypeCode.SLIP_COUVERTURE, libelle: 'Slip de couverture (signé + approuvé)', isMandatory: true, ordre: 4 },
      {
        documentType: DocumentTypeCode.BORDEREAU_CESSION_CEDANTE,
        libelle: 'Bordereau de cession cédante',
        isMandatory: true,
        ordre: 5,
        requiredFrom: AffaireStatut.PLACEMENT_REALISE,
      },
      { documentType: DocumentTypeCode.CONVENTION_CEDANTE, libelle: 'Convention cédante', isMandatory: true, ordre: 6 },
    ];

    let ordre = items.length + 1;
    for (const r of reassureurs) {
      items.push({
        documentType: DocumentTypeCode.BORDEREAU_CESSION_REASSUREUR,
        libelle: `Bordereau de cession — ${r.raisonSociale}`,
        isMandatory: true,
        ordre: ordre++,
        reassureurId: r.id,
        requiredFrom: AffaireStatut.PLACEMENT_REALISE,
      });
      items.push({
        documentType: DocumentTypeCode.CONVENTION_REASSUREUR,
        libelle: `Convention réassureur — ${r.raisonSociale}`,
        isMandatory: true,
        ordre: ordre++,
        reassureurId: r.id,
      });
    }
    return items;
  }

  private round3(n: number): number {
    return Math.round(n * 1000) / 1000;
  }

  private validateFacultativeReinsurerInputs(
    reassureurs: CreateAffaireDto['reassureurs'],
  ): void {
    for (const [index, reassureur] of reassureurs.entries()) {
      if (reassureur.tauxCommissionCedante === undefined || reassureur.tauxCommissionCedante === null) {
        throw new BadRequestException(
          `Le taux de commission cédante est obligatoire pour le réassureur ${index + 1}`,
        );
      }
      if (
        (reassureur.commissionMode === undefined || reassureur.commissionMode === CommissionMode.CALCULABLE)
        && (reassureur.tauxCommissionArs === undefined || reassureur.tauxCommissionArs === null)
      ) {
        throw new BadRequestException(
          `Le taux de commission courtage est obligatoire pour le réassureur ${index + 1}`,
        );
      }
      if (
        reassureur.commissionMode === CommissionMode.FORFAITAIRE
        && (reassureur.commissionForfait === undefined || reassureur.commissionForfait === null)
      ) {
        throw new BadRequestException(
          `La commission forfaitaire est obligatoire pour le réassureur ${index + 1}`,
        );
      }
    }
  }
}
