import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { JournalEntryStatut } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { FiscalPeriodService } from './fiscal-period.service';
import { ValidateEntryDto } from './dto/validate-entry.dto';
import { ExportEntriesDto } from './dto/export-entries.dto';
import { assertJournalBalanced, sumDecimals, toCalendarDay } from './journal-integrity.util';
import { millimesToString, toMillimes } from '../../utils/money.util';
import { serializeCsvRow } from './csv.util';

@Injectable()
export class ComptabiliteService {
  constructor(private prisma: PrismaService, private fiscalPeriod: FiscalPeriodService) {}

  async findAll(filters: { statut?: JournalEntryStatut; type?: string; affaireId?: string; fiscalPeriodId?: string; page?: number; limit?: number }) {
    const { statut, type, affaireId, fiscalPeriodId, page = 1, limit = 20 } = filters;
    const skip = (page - 1) * limit;
    const where: any = {};
    if (statut) where.statut = statut;
    if (type) where.type = type;
    if (affaireId) where.affaireId = affaireId;
    if (fiscalPeriodId) where.fiscalPeriodId = fiscalPeriodId;

    const [data, total] = await Promise.all([
      this.prisma.journalEntry.findMany({
        where, include: {
          lines: {
            include: { planComptable: true, auxiliary: true, cedante: true, reassureur: true },
            orderBy: { ordre: 'asc' },
          },
          affaire: {
            select: {
              numero: true,
              cedante: { select: { id: true, code: true, raisonSociale: true } },
              reassureurs: {
                include: { reassureur: { select: { id: true, code: true, raisonSociale: true } } },
              },
              coCourtiers: {
                include: {
                  coCourtier: { select: { id: true, code: true, raisonSociale: true, compteComptable: true } },
                },
              },
              traiteData: { select: { referenceTraite: true } },
            },
          },
          traite: { select: { referenceTraite: true } },
          fiscalPeriod: { select: { annee: true, mois: true, dateDebut: true, dateFin: true } },
        },
        skip, take: limit, orderBy: [{ dateEcriture: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.journalEntry.count({ where }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findOne(id: string) {
    const entry = await this.prisma.journalEntry.findUnique({
      where: { id },
      include: {
        lines: { include: { planComptable: true, auxiliary: true, cedante: true, reassureur: true }, orderBy: { ordre: 'asc' } },
        affaire: {
          select: {
            numero: true,
            currency: true,
            cedante: { select: { id: true, code: true, raisonSociale: true } },
            reassureurs: {
              include: { reassureur: { select: { id: true, code: true, raisonSociale: true } } },
            },
            coCourtiers: {
              include: {
                coCourtier: { select: { id: true, code: true, raisonSociale: true, compteComptable: true } },
              },
            },
            traiteData: { select: { referenceTraite: true } },
          },
        },
        traite: { select: { referenceTraite: true } },
        fiscalPeriod: { select: { annee: true, mois: true, dateDebut: true, dateFin: true } },
        validatedByUser: { select: { nom: true, prenom: true } },
        situation: { select: { reference: true } },
        sinistre: { select: { numero: true } },
        bordereau: { select: { numero: true } },
        documents: {
          include: { document: { select: { id: true, nom: true, originalName: true } } },
        },
      },
    });
    if (!entry) throw new NotFoundException('Écriture introuvable');
    return entry;
  }

  async getTreatyStatement(filters: { affaireId?: string; dateFrom?: string; dateTo?: string }) {
    const { affaireId, dateFrom, dateTo } = filters;
    if (!affaireId || !dateFrom || !dateTo) {
      throw new BadRequestException('affaireId, dateFrom et dateTo sont obligatoires');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      throw new BadRequestException('Les dates doivent être au format YYYY-MM-DD');
    }

    const from = toCalendarDay(dateFrom);
    const to = toCalendarDay(dateTo);
    if (from > to) throw new BadRequestException('dateFrom doit être antérieure ou égale à dateTo');

    const treaty = await this.prisma.traiteAffaire.findUnique({
      where: { affaireId },
      include: {
        accountRubriques: { orderBy: { ordre: 'asc' } },
        affaire: {
          include: {
            cedante: { select: { id: true, code: true, raisonSociale: true, compteComptable: true } },
            reassureurs: {
              include: { reassureur: { select: { id: true, code: true, raisonSociale: true } } },
            },
          },
        },
        sections: {
          include: {
            placements: {
              include: { reassureur: { select: { id: true, code: true, raisonSociale: true } } },
            },
          },
        },
      },
    });
    if (!treaty) throw new NotFoundException('Traité introuvable');
    await this.validateTreatyStatementPeriod(treaty.periodicite, from, to);

    const cedante = treaty.affaire.cedante;
    const configuredCedanteAuxiliary = cedante.compteComptable
      ? await this.prisma.auxiliaryAccount.findFirst({
          where: {
            cedanteId: cedante.id,
            code: cedante.compteComptable,
            isActive: true,
            planComptable: { compte: cedante.compteComptable },
          },
          select: { id: true, code: true, cedanteId: true },
        })
      : null;

    const journalLines = await this.prisma.journalLine.findMany({
      where: {
        journalEntry: {
          statut: JournalEntryStatut.VALIDE,
          dateEcriture: { gte: from, lte: to },
          OR: [
            { affaireId: treaty.affaireId },
            { traiteId: treaty.id },
            { situation: { is: { traiteId: treaty.id } } },
          ],
        },
      },
      include: {
        planComptable: { select: { compte: true, libelle: true } },
        auxiliary: {
          select: {
            id: true,
            code: true,
            libelle: true,
            cedanteId: true,
          },
        },
        cedante: { select: { id: true, code: true, raisonSociale: true } },
        reassureur: { select: { id: true, code: true, raisonSociale: true } },
        journalEntry: {
          select: { id: true, numero: true, dateEcriture: true, codeJournal: true, pieceComptable: true },
        },
      },
      orderBy: [
        { journalEntry: { dateEcriture: 'asc' } },
        { journalEntry: { numero: 'asc' } },
        { ordre: 'asc' },
      ],
    });

    const accountReferences = treaty.accountRubriques.map((rubrique) => rubrique.compteReference);
    const accountCounts = new Map<string, number>();
    for (const reference of accountReferences) {
      accountCounts.set(reference, (accountCounts.get(reference) ?? 0) + 1);
    }
    const uniqueReferences = [...new Set(accountReferences.filter((reference) => reference.trim()))];
    const availableAccounts = await this.prisma.planComptable.findMany({
      where: { compte: { in: uniqueReferences } },
      select: { compte: true },
    });
    const availableReferences = new Set(availableAccounts.map((account) => account.compte));

    const configurationIssues: string[] = [];
    const rubriques = treaty.accountRubriques.map((rubrique) => {
      const reference = rubrique.compteReference;
      const isUnique = Boolean(reference.trim()) && accountCounts.get(reference) === 1;
      const accountExists = isUnique && availableReferences.has(reference);
      if (!reference.trim()) configurationIssues.push(`La rubrique « ${rubrique.rubrique} » n'a pas de compte de référence.`);
      else if (accountCounts.get(reference)! > 1) {
        configurationIssues.push(`Le compte ${reference} est attribué à plusieurs rubriques; aucune ventilation n'est appliquée.`);
      } else if (!availableReferences.has(reference)) {
        configurationIssues.push(`Le compte ${reference} de la rubrique « ${rubrique.rubrique} » est absent du plan comptable.`);
      }
      return {
        id: rubrique.id,
        rubrique: rubrique.rubrique,
        compteReference: reference,
        debit: 0n,
        credit: 0n,
        isResolved: accountExists,
      };
    });
    const rubriqueByReference = new Map(
      rubriques
        .filter((rubrique) => rubrique.isResolved)
        .map((rubrique) => [rubrique.compteReference, rubrique]),
    );

    let totalDebit = 0n;
    let totalCredit = 0n;
    let cedanteDebit = 0n;
    let cedanteCredit = 0n;
    let cedanteScopeLineCount = 0;
    let cedanteScopeIssue = false;
    const cedanteAccount = cedante.compteComptable;
    const reinsurerTotals = new Map<string, {
      id: string;
      code: string;
      raisonSociale: string;
      debit: bigint;
      credit: bigint;
    }>();
    const lines = journalLines.map((line) => {
      const debit = toMillimes(line.debit);
      const credit = toMillimes(line.credit);
      totalDebit += debit;
      totalCredit += credit;

      const isCedanteAccount = Boolean(
        cedanteAccount
        && configuredCedanteAuxiliary
        && line.planComptable.compte === cedanteAccount
        && line.auxiliary?.id === configuredCedanteAuxiliary.id
        && line.auxiliary.cedanteId === cedante.id
        && line.cedante?.id === cedante.id,
      );
      if (cedanteAccount && line.planComptable.compte === cedanteAccount) {
        if (isCedanteAccount) {
          cedanteDebit += debit;
          cedanteCredit += credit;
          cedanteScopeLineCount += 1;
        } else {
          cedanteScopeIssue = true;
        }
      }

      const rubrique = rubriqueByReference.get(line.planComptable.compte);
      if (rubrique) {
        rubrique.debit += debit;
        rubrique.credit += credit;
      }

      if (line.reassureur) {
        const total = reinsurerTotals.get(line.reassureur.id) ?? {
          id: line.reassureur.id,
          code: line.reassureur.code,
          raisonSociale: line.reassureur.raisonSociale,
          debit: 0n,
          credit: 0n,
        };
        total.debit += debit;
        total.credit += credit;
        reinsurerTotals.set(line.reassureur.id, total);
      }

      return {
        id: line.id,
        journalEntryId: line.journalEntry.id,
        numeroEcriture: line.journalEntry.numero,
        dateEcriture: line.journalEntry.dateEcriture,
        codeJournal: line.journalEntry.codeJournal,
        pieceComptable: line.journalEntry.pieceComptable,
        rubriqueId: rubrique?.id ?? null,
        compte: line.planComptable.compte,
        compteLibelle: line.planComptable.libelle,
        compteAuxiliaire: line.auxiliary?.code ?? null,
        compteAuxiliaireLibelle: line.auxiliary?.libelle ?? null,
        cedante: line.cedante,
        reassureur: line.reassureur,
        libelle: line.libelle,
        devise: line.currency,
        montantDevise: line.montantDevise?.toString() ?? null,
        tauxChange: line.tauxChange?.toString() ?? null,
        debit: millimesToString(debit),
        credit: millimesToString(credit),
      };
    });

    const hasRubriques = rubriques.length > 0;
    if (!hasRubriques) configurationIssues.push('Aucune rubrique comptable n’est configurée pour ce traité.');
    const unmappedLines = lines.filter((line) => line.rubriqueId === null);
    if (unmappedLines.length > 0) {
      configurationIssues.push(`${unmappedLines.length} ligne(s) validée(s) ne correspondent pas à une rubrique comptable unique.`);
    }
    if (!cedanteAccount) {
      configurationIssues.push('Le compte comptable de la cédante n’est pas renseigné.');
    } else if (!configuredCedanteAuxiliary) {
      configurationIssues.push('Le compte auxiliaire actif de la cédante n’est pas configuré.');
    }
    const lineWithMissingAuxiliary = lines.filter((line) => (
      (line.cedante !== null || line.reassureur !== null) && line.compteAuxiliaire === null
    ));
    if (lineWithMissingAuxiliary.length > 0) {
      configurationIssues.push(`${lineWithMissingAuxiliary.length} ligne(s) de tiers validée(s) n’ont pas de compte auxiliaire.`);
    }
    const complete = configurationIssues.length === 0;
    let balanceReason: string | null = null;
    let soldeCedante: string | null = null;
    if (!cedanteAccount) {
      balanceReason = 'Solde cédante indisponible: compte comptable de la cédante non renseigné.';
    } else if (!configuredCedanteAuxiliary) {
      balanceReason = 'Solde cédante indisponible: compte auxiliaire actif de la cédante non configuré.';
    } else if (cedanteScopeIssue) {
      balanceReason = 'Solde cédante indisponible: une ligne du compte cédante ne porte pas les relations cédante/auxiliaire requises.';
    } else if (cedanteScopeLineCount === 0) {
      balanceReason = 'Solde cédante indisponible: aucune ligne validée ne correspond au compte auxiliaire exact de la cédante.';
    } else {
      soldeCedante = millimesToString(cedanteCredit - cedanteDebit);
    }
    const participations = [
      ...treaty.affaire.reassureurs.map((placement) => ({
        source: 'AFFAIRE' as const,
        section: null,
        reassureurId: placement.reassureurId,
        code: placement.reassureur.code,
        raisonSociale: placement.reassureur.raisonSociale,
        partPct: placement.partPct.toString(),
        isLeader: placement.isLeader,
      })),
      ...treaty.sections.flatMap((section) => section.placements.map((placement) => ({
        source: 'SECTION' as const,
        section: section.libelle,
        reassureurId: placement.reassureurId,
        code: placement.reassureur.code,
        raisonSociale: placement.reassureur.raisonSociale,
        partPct: placement.partPct.toString(),
        isLeader: placement.isLeader,
      }))),
    ];

    return {
      period: { dateFrom: from, dateTo: to },
      treaty: {
        affaireId: treaty.affaireId,
        affaireNumero: treaty.affaire.numero,
        referenceTraite: treaty.referenceTraite,
        periodicite: treaty.periodicite,
        currency: treaty.affaire.currency,
        cedante: treaty.affaire.cedante,
        commissionLiquidationArs: treaty.commissionLiquidationArs?.toString() ?? null,
        participations,
      },
      rubriques: rubriques.map((rubrique) => ({
        id: rubrique.id,
        rubrique: rubrique.rubrique,
        compteReference: rubrique.compteReference,
        debit: millimesToString(rubrique.debit),
        credit: millimesToString(rubrique.credit),
        isResolved: rubrique.isResolved,
      })),
      totalDebit: millimesToString(totalDebit),
      totalCredit: millimesToString(totalCredit),
      soldeCedante,
      balanceReason,
      complete,
      configurationIssues,
      hasSectionPlacements: treaty.sections.some((section) => section.placements.length > 0),
      reinsurerTotals: [...reinsurerTotals.values()].map((total) => ({
        ...total,
        debit: millimesToString(total.debit),
        credit: millimesToString(total.credit),
      })),
      lines,
    };
  }

  private async validateTreatyStatementPeriod(
    periodicite: string,
    from: Date,
    to: Date,
  ): Promise<void> {
    const day = (date: Date) => date.toISOString().slice(0, 10);
    const fromDay = day(from);
    const toDay = day(to);
    const periods = await this.prisma.fiscalPeriod.findMany({
      where: {
        OR: [
          { annee: from.getUTCFullYear() },
          { annee: to.getUTCFullYear() },
        ],
      },
      select: { annee: true, mois: true, dateDebut: true, dateFin: true },
      orderBy: [{ annee: 'asc' }, { dateDebut: 'asc' }, { mois: 'asc' }],
    });

    const annualRows = periods.filter((period) => period.mois === null);
    const annualExact = annualRows.find((period) =>
      period.mois === null
      && day(period.dateDebut) === fromDay
      && day(period.dateFin) === toDay,
    );
    if (periodicite === 'ANNUELLE') {
      if (!annualExact) {
        throw new BadRequestException('Pour un traité annuel, la demande doit couvrir exactement la période annuelle configurée.');
      }
      return;
    }
    const annual = annualRows.find((period) =>
      day(period.dateDebut) <= fromDay && day(period.dateFin) >= toDay,
    );
    if (!annual) {
      throw new BadRequestException('Aucune période annuelle configurée ne couvre la plage demandée.');
    }

    const monthly = periods
      .filter((period) =>
        period.mois !== null
        && period.annee === annual.annee
        && day(period.dateDebut) >= day(annual.dateDebut)
        && day(period.dateFin) <= day(annual.dateFin))
      .sort((left, right) => day(left.dateDebut).localeCompare(day(right.dateDebut)));
    if (monthly.length === 0) {
      throw new BadRequestException(`Les périodes mensuelles de l’exercice ${annual.annee} ne sont pas configurées.`);
    }

    const seenMonths = new Set<number>();
    const seenStarts = new Set<string>();
    const seenEnds = new Set<string>();
    for (const period of monthly) {
      const start = day(period.dateDebut);
      const end = day(period.dateFin);
      if (period.mois === null
        || seenMonths.has(period.mois)
        || seenStarts.has(start)
        || seenEnds.has(end)
        || start > end) {
        throw new BadRequestException('Les périodes mensuelles configurées contiennent des bornes ambiguës ou dupliquées.');
      }
      seenMonths.add(period.mois);
      seenStarts.add(start);
      seenEnds.add(end);
    }
    for (let index = 1; index < monthly.length; index += 1) {
      const previousEnd = new Date(`${day(monthly[index - 1].dateFin)}T00:00:00Z`);
      previousEnd.setUTCDate(previousEnd.getUTCDate() + 1);
      if (day(monthly[index].dateDebut) !== previousEnd.toISOString().slice(0, 10)) {
        throw new BadRequestException('Les périodes mensuelles configurées présentent un écart, un chevauchement ou une discontinuité.');
      }
    }
    const groupSize = periodicite === 'TRIMESTRIELLE' ? 3 : periodicite === 'SEMESTRIELLE' ? 6 : 0;
    if (!groupSize) {
      throw new BadRequestException(`Périodicité de traité non prise en charge: ${periodicite}`);
    }
    for (let start = 0; start + groupSize <= monthly.length; start += groupSize) {
      const group = monthly.slice(start, start + groupSize);
      if (group.length === groupSize
        && day(group[0].dateDebut) === fromDay
        && day(group[group.length - 1].dateFin) === toDay) return;
    }
    throw new BadRequestException(
      periodicite === 'TRIMESTRIELLE'
        ? 'Pour un traité trimestriel, la demande doit couvrir exactement un trimestre configuré.'
        : 'Pour un traité semestriel, la demande doit couvrir exactement un semestre configuré.',
    );
  }

  /**
   * Validation = one transaction: row lock -> exact balance check -> open-period check -> conditional
   * BROUILLON->VALIDE update -> audit. A second concurrent request fails on the conditional update.
   */
  async validate(id: string, dto: ValidateEntryDto, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ statut: string }>>`
        SELECT "statut" FROM "JournalEntry" WHERE "id" = ${id} FOR UPDATE`;
      if (!locked.length) throw new NotFoundException('Écriture introuvable');
      if (locked[0].statut === JournalEntryStatut.VALIDE) throw new BadRequestException('Écriture déjà validée');

      const entry = await tx.journalEntry.findUniqueOrThrow({ where: { id }, include: { lines: true } });
      const totals = assertJournalBalanced(entry.lines);

      const periodId = await this.fiscalPeriod.lockOpenPeriod(tx, entry.dateEcriture);

      const claimed = await tx.journalEntry.updateMany({
        where: { id, statut: JournalEntryStatut.BROUILLON },
        data: {
          statut: JournalEntryStatut.VALIDE,
          validatedAt: new Date(),
          validatedByUserId: userId,
          fiscalPeriodId: periodId,
          pieceComptable: dto.pieceComptable,
          codeJournal: dto.codeJournal,
        },
      });
      if (claimed.count !== 1) throw new ConflictException('Écriture modifiée par une autre opération — réessayez');

      await tx.auditLog.create({
        data: {
          userId, action: 'JOURNAL_ENTRY_VALIDATED', entityType: 'JournalEntry', entityId: id,
          before: { statut: 'BROUILLON' },
          after: {
            statut: 'VALIDE', numero: entry.numero, fiscalPeriodId: periodId,
            totalDebit: millimesToString(totals.debit), totalCredit: millimesToString(totals.credit),
            ...(dto.note ? { note: dto.note } : {}),
          },
        },
      });
      return tx.journalEntry.findUniqueOrThrow({ where: { id } });
    });
  }

  async delete(id: string, userId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ statut: string; exportedAt: Date | null; numero: string; type: string }>>`
        SELECT "statut", "exportedAt", "numero", "type" FROM "JournalEntry" WHERE "id" = ${id} FOR UPDATE`;
      if (!locked.length) throw new NotFoundException('Écriture introuvable');
      if (locked[0].statut === JournalEntryStatut.VALIDE) throw new BadRequestException('Impossible de supprimer une écriture validée');
      if (locked[0].exportedAt) throw new BadRequestException('Impossible de supprimer une écriture déjà exportée');
      // Deleting the reversal of a bordereau replacement would leave the original AND its replacement booked.
      if (locked[0].type === 'EXTOURNE') {
        throw new BadRequestException('Une écriture d\'extourne ne peut pas être supprimée : validez-la avec l\'écriture de remplacement');
      }
      await tx.journalLine.deleteMany({ where: { journalEntryId: id } });
      const deleted = await tx.journalEntry.delete({ where: { id } });
      await tx.auditLog.create({
        data: { userId, action: 'JOURNAL_ENTRY_DELETED', entityType: 'JournalEntry', entityId: id, before: { numero: locked[0].numero, statut: locked[0].statut } },
      });
      return deleted;
    });
  }

  /**
   * General ledger. Validated entries only by default (same population as the trial balance);
   * drafts are an explicit preview. Filtered on the accounting date, not on createdAt.
   */
  async getLedger(filters: { compte?: string; cedanteId?: string; reassureurId?: string; year?: number; includeDrafts?: boolean }) {
    const { compte, cedanteId, reassureurId, year, includeDrafts } = filters;
    const where: any = {
      journalEntry: {
        ...(includeDrafts ? {} : { statut: JournalEntryStatut.VALIDE }),
        ...(year ? { dateEcriture: { gte: new Date(Date.UTC(year, 0, 1)), lte: new Date(Date.UTC(year, 11, 31)) } } : {}),
      },
    };
    if (compte) where.planComptable = { compte: { startsWith: compte } };
    if (cedanteId) where.cedanteId = cedanteId;
    if (reassureurId) where.reassureurId = reassureurId;

    const lines = await this.prisma.journalLine.findMany({
      where,
      include: {
        planComptable: true,
        journalEntry: { select: { numero: true, statut: true, type: true, description: true, codeJournal: true, pieceComptable: true, createdAt: true, dateEcriture: true } },
        cedante: { select: { code: true, raisonSociale: true } },
        reassureur: { select: { code: true, raisonSociale: true } },
      },
      orderBy: [{ journalEntry: { dateEcriture: 'desc' } }, { journalEntry: { createdAt: 'desc' } }, { ordre: 'asc' }],
    });

    const debit = sumDecimals(lines.map((l) => l.debit));
    const credit = sumDecimals(lines.map((l) => l.credit));
    return { lines, includeDrafts: Boolean(includeDrafts), totalDebit: millimesToString(debit), totalCredit: millimesToString(credit), solde: millimesToString(debit - credit) };
  }

  async getTrialBalance(year?: number, mois?: number) {
    const targetYear = year ?? this.fiscalPeriod.today().getUTCFullYear();
    const from = new Date(Date.UTC(targetYear, mois ? mois - 1 : 0, 1));
    const to = mois ? new Date(Date.UTC(targetYear, mois, 0)) : new Date(Date.UTC(targetYear, 11, 31));

    const lines = await this.prisma.journalLine.findMany({
      where: { journalEntry: { statut: JournalEntryStatut.VALIDE, dateEcriture: { gte: from, lte: to } } },
      include: { planComptable: true },
    });

    const grouped = new Map<string, { compte: string; libelle: string; debit: bigint; credit: bigint }>();
    for (const l of lines) {
      const key = l.planComptable.compte;
      if (!grouped.has(key)) grouped.set(key, { compte: key, libelle: l.planComptable.libelle, debit: 0n, credit: 0n });
      const g = grouped.get(key)!;
      g.debit += toMillimes(l.debit);
      g.credit += toMillimes(l.credit);
    }
    return Array.from(grouped.values())
      .map((g) => ({ compte: g.compte, libelle: g.libelle, debit: millimesToString(g.debit), credit: millimesToString(g.credit), solde: millimesToString(g.debit - g.credit) }))
      .sort((a, b) => a.compte.localeCompare(b.compte));
  }

  async getProfitLoss(year?: number) {
    const balance = await this.getTrialBalance(year);
    const charges = balance.filter((b) => b.compte.startsWith('6'));
    const produits = balance.filter((b) => b.compte.startsWith('7'));
    const totalCharges = charges.reduce((s, c) => s + toMillimes(c.debit) - toMillimes(c.credit), 0n);
    const totalProduits = produits.reduce((s, p) => s + toMillimes(p.credit) - toMillimes(p.debit), 0n);
    return {
      year: year ?? this.fiscalPeriod.today().getUTCFullYear(), charges, produits,
      totalCharges: millimesToString(totalCharges), totalProduits: millimesToString(totalProduits),
      resultatNet: millimesToString(totalProduits - totalCharges),
    };
  }

  /**
   * Ad-hoc download of validated entries. Filtered on the accounting date (inclusive calendar days).
   * TXT = semicolon text. EXCEL = same columns with a UTF-8 BOM so Excel opens it directly
   * (a true .xlsx writer is not part of this module; the external accounting format is still OPEN with ARS).
   */
  async exportEntries(dto: ExportEntriesDto) {
    const where: any = { statut: JournalEntryStatut.VALIDE };
    if (dto.dateFrom || dto.dateTo) {
      where.dateEcriture = {};
      if (dto.dateFrom) where.dateEcriture.gte = toCalendarDay(dto.dateFrom);
      if (dto.dateTo) where.dateEcriture.lte = toCalendarDay(dto.dateTo);
      if (dto.dateFrom && dto.dateTo && toCalendarDay(dto.dateFrom) > toCalendarDay(dto.dateTo)) {
        throw new BadRequestException('dateFrom doit être antérieure ou égale à dateTo');
      }
    }
    if (dto.codeJournal) where.codeJournal = dto.codeJournal;
    if (dto.entryIds?.length) where.id = { in: dto.entryIds };

    const entries = await this.prisma.journalEntry.findMany({
      where, include: { lines: { include: { planComptable: true }, orderBy: { ordre: 'asc' } } },
      orderBy: [{ dateEcriture: 'asc' }, { createdAt: 'asc' }],
    });

    const rows: string[] = [serializeCsvRow(['JournalCode', 'PieceNumero', 'Date', 'Compte', 'Libelle', 'Debit', 'Credit', 'Devise'], ';')];
    for (const e of entries) {
      for (const l of e.lines) {
        rows.push(serializeCsvRow([
          e.codeJournal ?? '', e.pieceComptable ?? e.numero, e.dateEcriture.toISOString().split('T')[0],
          l.planComptable.compte, l.libelle ?? '',
          millimesToString(toMillimes(l.debit)), millimesToString(toMillimes(l.credit)), e.currency,
        ], ';'));
      }
    }
    const body = rows.join('\r\n');
    const isExcel = dto.format === 'EXCEL';
    return { format: dto.format, content: isExcel ? `\uFEFF${body}` : body, count: entries.length, mimeType: isExcel ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8' };
  }
}