import { BadRequestException, ConflictException } from '@nestjs/common';
import { AffaireType, CommissionMode, Periodicite, Prisma } from '@prisma/client';
import { CommissionCalculatorService } from '../commission-calculator.service';
import {
  PmdInstalmentDto,
  TraiteDataDto,
  TraiteSectionDto,
  TreatyAccountRubriqueDto,
} from '../traites/dto/traite-data.dto';
import { NonProportionalLineDto } from '../dto/shared/non-proportional-line.dto';
import { parseCalendarDate } from '../../../utils/calendar-date.util';

type TransactionClient = Prisma.TransactionClient;
// The schema enforces exactly one parent for each XOL line.
type XolParent = { traiteId: string; facultativeId?: never } | { facultativeId: string; traiteId?: never };

export async function createTreatyDetail(
  tx: TransactionClient,
  affaireId: string,
  affaireType: AffaireType,
  input: TraiteDataDto,
  commissionCalculator: CommissionCalculatorService,
) {
  if (
    input.reassuranceType === 'PROPORTIONNEL'
    && input.nonProportionalLines?.length
  ) {
    throw new BadRequestException('Un traité proportionnel ne peut pas recevoir de couches XOL');
  }
  if (
    input.reassuranceType === 'NON_PROPORTIONNEL'
    && input.sections?.length
  ) {
    throw new BadRequestException('Un traité non proportionnel ne peut pas recevoir de sections');
  }

  const dateEffet = parseCalendarDate(input.dateEffet);
  const traite = await tx.traiteAffaire.create({
    data: {
      affaireId,
      affaireType,
      referenceTraite: input.referenceTraite,
      anneeSouscription: dateEffet.getUTCFullYear(),
      reassuranceType: input.reassuranceType,
      formeCouverture: input.formeCouverture,
      dateEffet,
      dateEcheance: parseCalendarDate(input.dateEcheance),
      modeRenouvellement: input.modeRenouvellement,
      dateAvisResiliation: input.dateAvisResiliation ? parseCalendarDate(input.dateAvisResiliation) : undefined,
      zoneGeographique: input.zoneGeographique,
      branche: input.branche,
      produit: input.produit,
      garantie: input.garantie,
      periodicite: input.periodicite ?? Periodicite.TRIMESTRIELLE,
      primePrevisionnelle: input.primePrevisionnelle,
      pmd: input.pmd,
      tauxCommissionCedante: input.tauxCommissionCedante,
      commissionLiquidationArs: input.commissionLiquidationArs,
      seuilNotification: input.seuilNotification,
    },
  });

  if (input.accountRubriques?.length) {
    await Promise.all(input.accountRubriques.map((rubrique, index) =>
      tx.treatyAccountRubrique.create({
        data: {
          traiteId: traite.id,
          rubrique: rubrique.rubrique,
          compteReference: rubrique.compteReference,
          ordre: rubrique.ordre ?? index + 1,
        },
      }),
    ));
  }

  if (input.pmdInstalments !== undefined) {
    assertInstalmentsMatchPmd(input.pmdInstalments, input.pmd);
  }
  const pmdInstalments = input.pmdInstalments?.length
    ? input.pmdInstalments.map((item) => ({
        numeroTranche: item.numeroTranche,
        dateEcheance: parseCalendarDate(item.dateEcheance),
        montant: item.montant,
        tauxDeduction: item.tauxDeduction,
      }))
    : [];
  if (pmdInstalments.length) {
    await tx.pmdInstalment.createMany({
      data: pmdInstalments.map((item) => ({ ...item, traiteId: traite.id })),
    });
  }

  if (input.sections?.length) {
    await createTreatySections(tx, traite.id, input.sections);
  }
  if (input.nonProportionalLines?.length) {
    await persistNonProportionalLayers(
      tx,
      { traiteId: traite.id },
      input.nonProportionalLines,
      commissionCalculator,
    );
  }

  return tx.traiteAffaire.findUniqueOrThrow({
    where: { id: traite.id },
    include: {
      accountRubriques: { orderBy: { ordre: 'asc' } },
      pmdInstalments: { orderBy: { numeroTranche: 'asc' } },
      sections: {
        orderBy: { ordre: 'asc' },
        include: { placements: true, rubrique: true },
      },
      nonProportionalLines: {
        orderBy: { ordre: 'asc' },
        include: { placements: { include: { installments: { orderBy: { numeroTranche: 'asc' } } } } },
      },
    },
  });
}

export async function createTreatySections(
  tx: TransactionClient,
  traiteId: string,
  sections: TraiteSectionDto[],
) {
  const placementIds = [...new Set(sections.flatMap((section) =>
    (section.placements ?? []).map((placement) => placement.reassureurId),
  ))];
  const activeReinsurers = await tx.reassureur.findMany({
    where: { id: { in: placementIds }, isActive: true },
    select: { id: true },
  });
  if (activeReinsurers.length !== placementIds.length) {
    throw new BadRequestException('Un ou plusieurs réassureurs de section sont introuvables ou inactifs');
  }

  const rubriques = await tx.treatyAccountRubrique.findMany({
    where: { traiteId },
    select: { id: true, rubrique: true },
  });
  const rubriqueIds = new Map(rubriques.map((rubrique) => [rubrique.rubrique, rubrique.id]));

  for (const [index, section] of sections.entries()) {
    const placements = section.placements ?? [];
    if (new Set(placements.map((placement) => placement.reassureurId)).size !== placements.length) {
      throw new BadRequestException(`Un réassureur ne peut apparaître qu'une fois dans la section ${index + 1}`);
    }
    if (placements.filter((placement) => placement.isLeader).length > 1) {
      throw new BadRequestException(`Une seule ligne de placement peut être leader dans la section ${index + 1}`);
    }
    if (placements.reduce((total, placement) => total + placement.partPct, 0) > 100.0001) {
      throw new BadRequestException(`La somme des parts dépasse 100% dans la section ${index + 1}`);
    }
    const rubriqueId = section.rubrique ? rubriqueIds.get(section.rubrique) : undefined;
    if (section.rubrique && !rubriqueId) {
      throw new BadRequestException(`Rubrique comptable introuvable pour la section ${index + 1}`);
    }
    await tx.traiteSection.create({
      data: {
        traiteId,
        libelle: section.libelle,
        formeCouverture: section.formeCouverture,
        branche: section.branche,
        anneeSouscription: section.anneeSouscription,
        primePrevisionnelle: section.primePrevisionnelle,
        retention: section.retention,
        capacite: section.capacite,
        rubriqueId,
        ordre: section.ordre ?? index + 1,
        placements: placements.length
          ? {
              create: placements.map((placement) => ({
                reassureurId: placement.reassureurId,
                partPct: placement.partPct,
                tauxCommissionCedante: placement.tauxCommissionCedante,
                tauxCommissionArs: placement.tauxCommissionArs ?? 0,
                isLeader: placement.isLeader ?? false,
              })),
            }
          : undefined,
      },
    });
  }
}

export async function syncTreatyAccountRubriques(
  tx: TransactionClient,
  traiteId: string,
  rubriques: TreatyAccountRubriqueDto[],
) {
  if (new Set(rubriques.map((item) => item.rubrique)).size !== rubriques.length) {
    throw new BadRequestException('Une rubrique comptable ne peut apparaître qu’une fois par traité');
  }
  const existing = await tx.treatyAccountRubrique.findMany({
    where: { traiteId },
    select: { id: true, rubrique: true },
  });
  const incomingNames = new Set(rubriques.map((item) => item.rubrique));
  const removed = existing.filter((item) => !incomingNames.has(item.rubrique));
  if (removed.length) {
    const referencedSections = await tx.traiteSection.findMany({
      where: { rubriqueId: { in: removed.map((item) => item.id) } },
      select: { id: true },
      take: 1,
    });
    if (referencedSections.length) {
      throw new BadRequestException('Une rubrique utilisée par une section ne peut pas être supprimée');
    }
    await tx.treatyAccountRubrique.deleteMany({
      where: { id: { in: removed.map((item) => item.id) } },
    });
  }

  const existingByName = new Map(existing.map((item) => [item.rubrique, item.id]));
  for (const [index, item] of rubriques.entries()) {
    const id = existingByName.get(item.rubrique);
    if (id) {
      await tx.treatyAccountRubrique.update({
        where: { id },
        data: {
          compteReference: item.compteReference,
          ordre: item.ordre ?? index + 1,
        },
      });
    } else {
      await tx.treatyAccountRubrique.create({
        data: {
          traiteId,
          rubrique: item.rubrique,
          compteReference: item.compteReference,
          ordre: item.ordre ?? index + 1,
        },
      });
    }
  }
}

export async function clearTreatySections(tx: TransactionClient, traiteId: string) {
  const existing = await tx.traiteSection.findMany({
    where: { traiteId },
    select: {
      _count: { select: { sinistres: true, situationLines: true, bordereauLines: true } },
    },
  });
  if (existing.some((section) =>
    section._count.sinistres > 0
    || section._count.situationLines > 0
    || section._count.bordereauLines > 0,
  )) {
    throw new BadRequestException('Les sections référencées par des sinistres, situations ou bordereaux ne peuvent pas être remplacées');
  }
  await tx.traiteSection.deleteMany({ where: { traiteId } });
}

/** CDC p.21: the instalment schedule must add up to the PMD (millime tolerance). */
export const PMD_TOLERANCE_TND = 0.0005;
const PMD_FLOAT_EPSILON = 1e-12;

export function assertInstalmentsMatchPmd(
  instalments: { montant: number }[],
  pmd: number | undefined,
): void {
  if (!pmd || pmd <= 0) return;
  const total = instalments.reduce((sum, item) => sum + item.montant, 0);
  if (Math.abs(total - pmd) > PMD_TOLERANCE_TND + PMD_FLOAT_EPSILON) {
    throw new BadRequestException(
      `Le total des tranches PMD (${total.toFixed(3)}) doit être égal au PMD (${pmd.toFixed(3)})`,
    );
  }
}

export async function replaceTreatyPmdInstalments(
  tx: TransactionClient,
  traiteId: string,
  instalments: PmdInstalmentDto[],
) {
  const current = await tx.traiteAffaire.findUniqueOrThrow({
    where: { id: traiteId },
    select: { pmd: true },
  });
  assertInstalmentsMatchPmd(
    instalments,
    current.pmd == null ? undefined : Number(current.pmd),
  );
  const existing = await tx.pmdInstalment.findMany({
    where: { traiteId },
    select: { isPaid: true },
  });
  if (existing.some((item) => item.isPaid)) {
    throw new BadRequestException('Impossible de remplacer le calendrier : au moins une tranche est déjà payée');
  }
  await tx.pmdInstalment.deleteMany({ where: { traiteId } });
  if (instalments.length) {
    await tx.pmdInstalment.createMany({
      data: instalments.map((item) => ({
        traiteId,
        numeroTranche: item.numeroTranche,
        dateEcheance: parseCalendarDate(item.dateEcheance),
        montant: item.montant,
        tauxDeduction: item.tauxDeduction,
      })),
    });
  }
}

export async function persistTreatyCollections(
  tx: TransactionClient,
  traiteId: string,
  input: Pick<TraiteDataDto, 'accountRubriques' | 'pmdInstalments' | 'sections' | 'nonProportionalLines'>,
  calculator: CommissionCalculatorService,
) {
  if (input.sections !== undefined) await clearTreatySections(tx, traiteId);
  if (input.accountRubriques !== undefined) {
    await syncTreatyAccountRubriques(tx, traiteId, input.accountRubriques);
  }
  if (input.sections !== undefined) {
    await createTreatySections(tx, traiteId, input.sections);
  }
  if (input.pmdInstalments !== undefined) {
    await replaceTreatyPmdInstalments(tx, traiteId, input.pmdInstalments);
  }
  if (input.nonProportionalLines !== undefined) {
    await assertLegacyXolCommissionInputsResolved(
      tx,
      { traiteId },
      input.nonProportionalLines,
    );
    await tx.nonProportionalLine.deleteMany({ where: { traiteId } });
    await persistNonProportionalLayers(tx, { traiteId }, input.nonProportionalLines, calculator);
  }
}

export async function assertLegacyXolCommissionInputsResolved(
  tx: TransactionClient,
  parent: XolParent,
  incomingLines: NonProportionalLineDto[],
) {
  const where: Prisma.NonProportionalLineWhereInput =
    'traiteId' in parent
      ? { traiteId: parent.traiteId }
      : { facultativeId: parent.facultativeId };
  const existing = await tx.nonProportionalLine.findMany({
    where,
    select: {
      placements: {
        where: { commissionMode: null },
        select: { id: true },
      },
    },
  });
  if (!existing.some((line) => line.placements.length > 0)) return;

  const incomingPlacements = incomingLines.flatMap((line) => line.placements ?? []);
  if (incomingPlacements.some((placement) => placement.commissionMode == null)) {
    throw new ConflictException(
      'Une commission XOL historique n’a pas de mode connu. Renvoyez explicitement le mode et, pour FORFAITAIRE, le montant avant de recalculer les placements.',
    );
  }
}

export async function persistNonProportionalLayers(
  tx: TransactionClient,
  parent: XolParent,
  lines: NonProportionalLineDto[],
  calculator: CommissionCalculatorService,
) {
  const placementIds = [...new Set(lines.flatMap((line) =>
    (line.placements ?? []).map((placement) => placement.reassureurId),
  ))];
  const activeReinsurers = await tx.reassureur.findMany({
    where: { id: { in: placementIds }, isActive: true },
    select: { id: true },
  });
  if (activeReinsurers.length !== placementIds.length) {
    throw new BadRequestException('Un ou plusieurs réassureurs de couche sont introuvables ou inactifs');
  }

  for (const [index, line] of lines.entries()) {
    const placements = line.placements ?? [];
    if (line.pmd <= 0 || line.portee <= 0) {
      throw new BadRequestException(`PMD et portée doivent être positifs pour la couche ${index + 1}`);
    }
    if (placements.reduce((sum, placement) => sum + placement.partPct, 0) > 100.001) {
      throw new BadRequestException(`La somme des parts dépasse 100% à la couche ${index + 1}`);
    }
    if (new Set(placements.map((placement) => placement.reassureurId)).size !== placements.length) {
      throw new BadRequestException(`Un réassureur ne peut apparaître qu'une fois à la couche ${index + 1}`);
    }
    if (placements.filter((placement) => placement.isLeader).length > 1) {
      throw new BadRequestException(`Un seul réassureur peut être leader à la couche ${index + 1}`);
    }

    const result = calculator.calculateNonProportionalLine(line);
    const primeBase = calculator.nonProportionalPremiumBase(line);
    const calculatedPlacements = placements.map((placement) => {
      const tauxCommissionCedante = placement.tauxCommissionCedante ?? line.tauxCommissionCedante ?? 0;
      const tauxCommissionArs = (placement.commissionMode ?? CommissionMode.CALCULABLE) === CommissionMode.FORFAITAIRE
        ? placement.tauxCommissionArs ?? 0
        : placement.tauxCommissionArs ?? line.tauxCommissionArs ?? 0;
      return {
        reassureurId: placement.reassureurId,
        partPct: placement.partPct,
        isLeader: placement.isLeader ?? false,
        commissionMode: placement.commissionMode ?? CommissionMode.CALCULABLE,
        commissionForfait: placement.commissionMode === CommissionMode.FORFAITAIRE
          ? placement.commissionForfait
          : null,
        tauxCommissionCedante,
        tauxCommissionArs,
        ...calculator.calculateNonProportionalPlacement(
          primeBase,
          { ...placement, tauxCommissionCedante, tauxCommissionArs },
          line.installments ?? [],
        ),
      };
    });

    await tx.nonProportionalLine.create({
      data: {
        ...parent,
        ordre: line.ordre ?? index + 1,
        priorite: line.priorite,
        pmd: line.pmd,
        portee: line.portee,
        epi: line.epi,
        tauxPrime: line.tauxPrime,
        tauxCommissionCedante: line.tauxCommissionCedante ?? 0,
        tauxCommissionArs: line.tauxCommissionArs ?? 0,
        primeAnnuelle: result.primeAnnuelle,
        commissionCedante: calculatedPlacements.length
          ? calculatedPlacements.reduce((sum, placement) => sum + placement.commissionCedante, 0)
          : result.commissionCedante,
        commissionArs: calculatedPlacements.length
          ? calculatedPlacements.reduce((sum, placement) => sum + placement.commissionArs, 0)
          : result.commissionArs,
        primeNette: calculatedPlacements.length
          ? calculatedPlacements.reduce((sum, placement) => sum + placement.primeNette, 0)
          : result.primeNette,
        placements: calculatedPlacements.length
          ? {
              create: calculatedPlacements.map((placement) => ({
                reassureurId: placement.reassureurId,
                partPct: placement.partPct,
                isLeader: placement.isLeader,
                commissionMode: placement.commissionMode,
                commissionForfait: placement.commissionForfait,
                tauxCommissionCedante: placement.tauxCommissionCedante,
                tauxCommissionArs: placement.tauxCommissionArs,
                primePourOrdre: placement.primePourOrdre,
                commissionCedante: placement.commissionCedante,
                commissionArs: placement.commissionArs,
                primeNette: placement.primeNette,
                installments: placement.installments.length
                  ? { create: placement.installments }
                  : undefined,
              })),
            }
          : undefined,
      },
    });
  }
}
