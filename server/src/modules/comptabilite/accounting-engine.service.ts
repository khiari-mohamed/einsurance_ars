import { Injectable, Logger, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { JournalEntryStatut, JournalEntryType, Prisma, ReassuranceType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { FiscalPeriodService } from './fiscal-period.service';
import { AuxiliaryAccountService } from './auxiliary-account.service';
import { SequenceService } from '../../shared/services/sequence.service';
import { TreatyCalculatorService } from '../affaires/traites/treaty-calculator.service';
import { acquireContractMutationLock } from '../affaires/affaire-mutation-lock';
import { calendarDateInTimeZone } from '../../utils/calendar-date.util';
import { millimesToString, roundDiv, sumMillimes, toMillimes, toScaled } from '../../utils/money.util';
import { rateToString, toTndMillimes } from './journal-integrity.util';

/** Bank general accounts by currency (CDC p.14: 532xxxxx). Unknown currency => explicit error, never a silent EUR fallback. */
const BANK_PREFIX_BY_CURRENCY: Record<string, string> = { TND: '5320', USD: '5321', EUR: '5322' };

/**
 * General accounts written in the CDC journal schemas (§VI, facultative and treaty). Matched EXACTLY: a prefix
 * search would silently pick another 401/411 account (e.g. an operating supplier account) once one is created.
 */
export const CDC_ACCOUNTS = { cedante: '41130000', reassureur: '40130000', commissionArs: '70510000' } as const;

/**
 * AccountingEngine — auto-generates BROUILLON journal entries from business events.
 * Every entry: exact integer-millime amounts, an accounting date (dateEcriture), an OPEN period (row lock),
 * a source link + DB unique index for idempotency. Ledger amounts are in TND; foreign amounts live on the lines
 * (currency / montantDevise / tauxChange) per CDC p.7 "enregistrement en dinars des affaires libellées en devise".
 */
@Injectable()
export class AccountingEngineService {
  private readonly logger = new Logger(AccountingEngineService.name);

  constructor(
    private prisma: PrismaService,
    private fiscalPeriod: FiscalPeriodService,
    private sequence: SequenceService,
    private auxiliary: AuxiliaryAccountService,
    private treatyCalculator: TreatyCalculatorService,
  ) {}

  // ── Shared helpers (declared first for readability) ──────────────

  /** Business calendar day (Africa/Tunis) of an instant; today when absent. */
  private accountingDate(date?: Date | null): Date {
    return calendarDateInTimeZone(date ?? new Date(), 'Africa/Tunis');
  }

  /** Year + month locks, taken inside the writing transaction (see FiscalPeriodService lock contract). */
  private lockOpenPeriod(tx: Prisma.TransactionClient, date: Date): Promise<string> {
    return this.fiscalPeriod.lockOpenPeriod(tx, date);
  }

  private exactAccount(compte: string) {
    return this.prisma.planComptable.findFirst({ where: { compte, isActive: true } });
  }

  /** Fails when the business source changed between the read used to build the lines and the locked re-read. */
  private assertUnchanged(before: unknown, after: unknown, label: string): void {
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      throw new ConflictException(`${label} a été modifié pendant la génération de l'écriture — relancez l'opération`);
    }
  }

  private async account(prefix: string) {
    return this.prisma.planComptable.findFirst({
      where: { compte: { startsWith: prefix }, isActive: true },
      orderBy: { compte: 'asc' },
    });
  }

  private async resolveBankAccount(currency: string, configured?: string | null) {
    if (configured) {
      const acc = await this.prisma.planComptable.findFirst({ where: { compte: configured, isActive: true } });
      if (!acc) throw new BadRequestException(`Le compte bancaire ${configured} est absent ou inactif dans le plan comptable`);
      return acc;
    }
    const prefix = BANK_PREFIX_BY_CURRENCY[currency];
    if (!prefix) throw new BadRequestException(`Aucun compte bancaire 532xxxxx n'est configuré pour la devise ${currency}`);
    const acc = await this.account(prefix);
    if (!acc) throw new BadRequestException(`Compte de banque ${prefix}xxxx manquant pour la devise ${currency} — configuration du plan comptable requise`);
    return acc;
  }

  private isUniqueViolation(e: unknown): boolean {
    return (e as { code?: string })?.code === 'P2002';
  }

  // ── FACULTATIVE — CDC §VI.a ───────────────────────────────────────

  /** Every value the facultative lines are built from. */
  private facultativeFingerprint(a: any) {
    const text = (v: any) => (v === null || v === undefined ? null : String(v));
    const fac = a.facultativeData ?? {};
    const rows = [
      ...(a.reassureurs ?? []).map((r: any) => [r.reassureurId, text(r.primeBrute), text(r.commissionCedante), text(r.commissionArs), text(r.primeNetteReassureur)]),
      ...(fac.nonProportionalLines ?? []).flatMap((l: any) => (l.placements ?? []).map((r: any) => [r.reassureurId, text(r.primePourOrdre), text(r.commissionCedante), text(r.commissionArs), text(r.primeNette)])),
    ].map((row) => JSON.stringify(row)).sort();
    return [a.statut ?? null, a.currency, text(a.roe), a.cedanteId, text(fac.primeCedee), text(fac.commissionCedante), rows];
  }

  async generateForFacultativeAffaire(affaireId: string, bordereauId?: string): Promise<string> {
    const source = {
      where: { id: affaireId },
      include: {
        facultativeData: {
          include: {
            nonProportionalLines: {
              include: { placements: { include: { reassureur: true } } },
            },
          },
        },
        cedante: true,
        reassureurs: { include: { reassureur: true } },
      },
    } satisfies Prisma.AffaireFindUniqueOrThrowArgs;
    const affaire = await this.prisma.affaire.findUniqueOrThrow(source);

    if (affaire.statut === 'EN_COTATION') {
      throw new BadRequestException('Une affaire "Pour cotation" n\'est pas placée : elle ne peut pas être comptabilisée');
    }
    if (!affaire.facultativeData) throw new BadRequestException('Données facultatives manquantes');
    const fac = affaire.facultativeData;
    const isXol = fac.reassuranceType === ReassuranceType.NON_PROPORTIONNEL;
    const placements = isXol
      ? fac.nonProportionalLines.flatMap((layer) => layer.placements.map((placement) => ({
          reassureurId: placement.reassureurId,
          reassureur: placement.reassureur,
          primeBrute: placement.primePourOrdre,
          commissionCedante: placement.commissionCedante,
          commissionArs: placement.commissionArs,
          primeNette: placement.primeNette,
        })))
      : affaire.reassureurs.map((placement) => ({
          reassureurId: placement.reassureurId,
          reassureur: placement.reassureur,
          primeBrute: placement.primeBrute,
          commissionCedante: placement.commissionCedante,
          commissionArs: placement.commissionArs,
          primeNette: placement.primeNetteReassureur,
        }));
    if (placements.length === 0) {
      throw new BadRequestException('Aucun placement réassureur à comptabiliser');
    }

    const grossPremium = sumMillimes(placements.map((placement) => toMillimes(placement.primeBrute)));
    const commissionCedante = sumMillimes(placements.map((placement) => toMillimes(placement.commissionCedante)));
    const totalArsComm = sumMillimes(placements.map((placement) => toMillimes(placement.commissionArs)));
    const totalReinsurerNet = sumMillimes(placements.map((placement) => toMillimes(placement.primeNette)));
    for (const placement of placements) {
      const gross = toMillimes(placement.primeBrute);
      const cedanteCommission = toMillimes(placement.commissionCedante);
      const arsCommission = toMillimes(placement.commissionArs);
      const net = toMillimes(placement.primeNette);
      if (gross !== cedanteCommission + arsCommission + net) {
        throw new BadRequestException(
          `Le placement de ${placement.reassureur.code} n'est pas équilibré; la passation est bloquée`,
        );
      }
    }
    if (
      isXol &&
      (grossPremium !== toMillimes(fac.primeCedee) || commissionCedante !== toMillimes(fac.commissionCedante))
    ) {
      throw new BadRequestException(
        'Les agrégats FAC XOL ne correspondent pas aux placements par couche; la passation est bloquée',
      );
    }
    // ACC-01: proportional placements must add up to the affair's authoritative ceded premium.
    // A mismatch (including a pure millime rounding residue) stays BLOCKED until ARS confirms the residual policy (ACC-02).
    if (!isXol) {
      if (fac.primeCedee === null || fac.primeCedee === undefined) {
        throw new BadRequestException('La prime cédée de l\'affaire est absente; la passation est bloquée');
      }
      const primeCedee = toMillimes(fac.primeCedee);
      if (grossPremium !== primeCedee) {
        throw new BadRequestException(
          `Les placements (${millimesToString(grossPremium)}) ne couvrent pas la prime cédée de l'affaire (${millimesToString(primeCedee)}); ` +
          `passation bloquée (écart ${millimesToString(grossPremium - primeCedee)}; règle d'arrondi à confirmer par ARS)`,
        );
      }
    }
    const totalDebit = grossPremium - commissionCedante;
    const totalCredit = totalArsComm + totalReinsurerNet;
    if (totalDebit <= 0n || totalDebit !== totalCredit) {
      throw new BadRequestException('La passation facultative serait déséquilibrée; la génération est bloquée');
    }

    // Currency: the ledger is in TND. A foreign-currency affair needs its taux de réalisation (Affaire.roe).
    const isForeign = affaire.currency !== 'TND';
    if (isForeign && (!affaire.roe || toScaled(affaire.roe, 6) <= 0n)) {
      throw new BadRequestException(`Taux de réalisation (ROE) requis pour comptabiliser une affaire en ${affaire.currency}`);
    }
    const tnd = (m: bigint): bigint => (isForeign ? toTndMillimes(m, affaire.roe) : m);
    const fxFields = (m: bigint) =>
      isForeign ? { currency: affaire.currency, montantDevise: millimesToString(m), tauxChange: rateToString(affaire.roe) } : {};

    const tndDebit = tnd(totalDebit);
    const tndArs = tnd(totalArsComm);
    const netByReinsurer = new Map<string, { reassureur: typeof placements[number]['reassureur']; net: bigint }>();
    for (const placement of placements) {
      const current = netByReinsurer.get(placement.reassureurId) ?? { reassureur: placement.reassureur, net: 0n };
      current.net += toMillimes(placement.primeNette);
      netByReinsurer.set(placement.reassureurId, current);
    }
    const tndCredits = tndArs + sumMillimes(Array.from(netByReinsurer.values()).map((item) => (item.net > 0n ? tnd(item.net) : 0n)));
    if (tndDebit !== tndCredits) {
      throw new BadRequestException('La conversion en TND crée un écart d\'arrondi; passation bloquée (règle de résidu à confirmer par ARS)');
    }

    const dateEcriture = this.accountingDate(affaire.dateComptabilisation);

    const [cedanteAccount, arsCommAccount, reassureurAccount] = await Promise.all([
      this.exactAccount(CDC_ACCOUNTS.cedante),
      this.exactAccount(CDC_ACCOUNTS.commissionArs),
      this.exactAccount(CDC_ACCOUNTS.reassureur),
    ]);

    const missing: string[] = [];
    if (!cedanteAccount) missing.push('41130000 (cédantes)');
    if (totalArsComm > 0n && !arsCommAccount) missing.push('70510000 (commission courtage ARS)');
    if (totalReinsurerNet > 0n && !reassureurAccount) missing.push('40130000 (réassureurs)');
    if (missing.length > 0) {
      throw new BadRequestException(
        `Comptes manquants dans le plan comptable, impossible de générer l'écriture: ${missing.join(', ')}`,
      );
    }

    const lines: any[] = [];
    let lineOrder = 1;

    const auxCedante = await this.auxiliary.createForCedante(affaire.cedanteId, affaire.cedante.compteComptable, affaire.cedante.raisonSociale);

    lines.push({
      planComptableId: cedanteAccount!.id,
      auxiliaryId: auxCedante?.id,
      cedanteId: affaire.cedanteId,
      debit: millimesToString(tndDebit),
      credit: null,
      libelle: `Prime cédée — ${affaire.numero}`,
      ordre: lineOrder++,
      ...fxFields(totalDebit),
    });

    if (totalArsComm > 0n) {
      lines.push({
        planComptableId: arsCommAccount!.id,
        debit: null,
        credit: millimesToString(tndArs),
        libelle: `Commission courtage ARS — ${affaire.numero}`,
        ordre: lineOrder++,
        ...fxFields(totalArsComm),
      });
    }

    for (const [reassureurId, item] of netByReinsurer) {
      if (item.net <= 0n) continue;
      const auxRea = await this.auxiliary.createForReassureur(
        reassureurId,
        item.reassureur.compteComptable,
        item.reassureur.raisonSociale,
      );
      lines.push({
        planComptableId: reassureurAccount!.id,
        auxiliaryId: auxRea?.id,
        reassureurId,
        debit: null,
        credit: millimesToString(tnd(item.net)),
        libelle: `Prime nette réassureur ${item.reassureur.code} — ${affaire.numero}`,
        ordre: lineOrder++,
        ...fxFields(item.net),
      });
    }

    let entry;
    try {
      entry = await this.prisma.$transaction(async (tx) => {
        await acquireContractMutationLock(tx);
        await tx.$queryRaw`SELECT "id" FROM "Affaire" WHERE "id" = ${affaireId} FOR UPDATE`;
        this.assertUnchanged(
          this.facultativeFingerprint(affaire),
          this.facultativeFingerprint(await tx.affaire.findUniqueOrThrow(source)),
          `L'affaire ${affaire.numero}`,
        );
        const fiscalPeriodId = await this.lockOpenPeriod(tx, dateEcriture);
        await this.assertNotAlreadyGenerated(
          JournalEntryType.PASSATION_CA_FACULTATIVE,
          affaireId,
          affaire.numero,
          tx,
        );
        return tx.journalEntry.create({
          data: {
            numero: await this.sequence.next('JOURNAL_ENTRY', tx),
            statut: 'BROUILLON',
            type: JournalEntryType.PASSATION_CA_FACULTATIVE,
            affaireId,
            bordereauId,
            fiscalPeriodId,
            dateEcriture,
            currency: 'TND',
            description: `Passation CA facultative — ${affaire.numero}`,
            lines: { create: lines },
          },
        });
      });
    } catch (e) {
      if (this.isUniqueViolation(e)) throw new ConflictException(`Une écriture de passation existe déjà pour ${affaire.numero}`);
      throw e;
    }

    this.logger.log(`Journal entry created: ${entry.numero} for affaire ${affaire.numero}`);
    return entry.id;
  }

  async reconcileFacultativeBordereauReplacement(
    input: {
      affaireId: string;
      originalBordereauId: string;
      replacementBordereauId: string;
      nextNumero: () => Promise<string>;
    },
    tx: Prisma.TransactionClient,
  ): Promise<{ generateMissingEntry: boolean }> {
    let existing = await tx.journalEntry.findFirst({
      where: {
        bordereauId: input.originalBordereauId,
        type: JournalEntryType.PASSATION_CA_FACULTATIVE,
      },
      include: {
        lines: { orderBy: { ordre: 'asc' } },
      },
    });
    if (!existing) {
      existing = await tx.journalEntry.findFirst({
        where: {
          affaireId: input.affaireId,
          bordereauId: null,
          type: JournalEntryType.PASSATION_CA_FACULTATIVE,
        },
        include: {
          lines: { orderBy: { ordre: 'asc' } },
        },
        orderBy: { createdAt: 'desc' },
      });
    }

    if (!existing) return { generateMissingEntry: true };
    if (existing.bordereauId && existing.bordereauId !== input.originalBordereauId) {
      throw new ConflictException('L’écriture comptable est déjà liée à un autre bordereau');
    }
    if (existing.lines.length === 0) {
      throw new BadRequestException(`L’écriture ${existing.numero} ne contient aucune ligne à transférer`);
    }
    const debit = sumMillimes(existing.lines.map((line) => toMillimes(line.debit)));
    const credit = sumMillimes(existing.lines.map((line) => toMillimes(line.credit)));
    if (debit !== credit) {
      throw new BadRequestException(`L’écriture ${existing.numero} n’est pas équilibrée; le remplacement est bloqué`);
    }

    if (existing.statut === JournalEntryStatut.BROUILLON) {
      await tx.journalEntry.update({
        where: { id: existing.id },
        data: {
          bordereauId: input.replacementBordereauId,
          description: `Passation CA facultative — remplacement ${input.replacementBordereauId}`,
        },
      });
      return { generateMissingEntry: false };
    }

    // Keep the posted entry untouched and book both corrections in the current open period.
    const dateEcriture = this.accountingDate();
    const fiscalPeriodId = await this.lockOpenPeriod(tx, dateEcriture);
    const reversalNumero = await input.nextNumero();
    const replacementNumero = await input.nextNumero();

    const shared = {
      affaireId: input.affaireId,
      fiscalPeriodId,
      dateEcriture,
      currency: existing.currency,
    };
    const reversalLines = existing.lines.map((line) => ({
      planComptableId: line.planComptableId,
      auxiliaryId: line.auxiliaryId,
      cedanteId: line.cedanteId,
      reassureurId: line.reassureurId,
      debit: line.credit,
      credit: line.debit,
      currency: line.currency,
      montantDevise: line.montantDevise,
      tauxChange: line.tauxChange,
      libelle: `Extourne ${existing.numero} — ${line.libelle ?? ''}`.trim(),
      ordre: line.ordre,
    }));
    const replacementLines = existing.lines.map((line) => ({
      planComptableId: line.planComptableId,
      auxiliaryId: line.auxiliaryId,
      cedanteId: line.cedanteId,
      reassureurId: line.reassureurId,
      debit: line.debit,
      credit: line.credit,
      currency: line.currency,
      montantDevise: line.montantDevise,
      tauxChange: line.tauxChange,
      libelle: line.libelle,
      ordre: line.ordre,
    }));

    await tx.journalEntry.create({
      data: {
        ...shared,
        numero: reversalNumero,
        type: JournalEntryType.EXTOURNE,
        reversalOfId: existing.id,
        statut: JournalEntryStatut.BROUILLON,
        bordereauId: input.originalBordereauId,
        description: `Extourne de ${existing.numero} — remplacement du bordereau`,
        lines: { create: reversalLines },
      },
    });
    await tx.journalEntry.create({
      data: {
        ...shared,
        numero: replacementNumero,
        type: JournalEntryType.PASSATION_CA_FACULTATIVE,
        statut: JournalEntryStatut.BROUILLON,
        bordereauId: input.replacementBordereauId,
        description: `Passation CA facultative — bordereau de remplacement`,
        lines: { create: replacementLines },
      },
    });

    return { generateMissingEntry: false };
  }
  /**
   * CDC §VI.b — "1. Passation du chiffre d'affaires (Bordereaux de
   * Cession) par trimestre".
   */
  async generateForTraiteSituation(situationId: string): Promise<string> {
    const situation = await this.prisma.situation.findUnique({
      where: { id: situationId },
      include: {
        cedante: true,
        traite: {
          include: {
            affaire: { include: { reassureurs: { include: { reassureur: true } } } },
            sections: { include: { placements: { include: { reassureur: true } } } },
            nonProportionalLines: { include: { placements: { include: { reassureur: true } } } },
          },
        },
      },
    });
    if (!situation) throw new NotFoundException('Situation introuvable');
    if (!situation.traiteId || !situation.traite) {
      throw new BadRequestException('Cette situation n\'est pas liée à un traité — utilisez la génération facultative pour les affaires facultatives');
    }

    if (toMillimes(situation.totalDebit ?? 0) <= 0n) {
      throw new BadRequestException('Le débit total (primes) de cette situation est nul — rien à comptabiliser');
    }

    const traite = situation.traite;
    const affaire = traite.affaire;
    throw new BadRequestException(
      'La passation du traité par situation est suspendue: ARS doit confirmer la règle d’allocation entre la situation, les sections et les réassureurs.',
    );

    const headerPlacements = affaire.reassureurs;
    const sectionPlacements = traite.sections.flatMap((section) =>
      section.placements.map((placement) => ({ ...placement, section })),
    );
    if (traite.reassuranceType === ReassuranceType.NON_PROPORTIONNEL) {
      throw new BadRequestException(
        'La passation XOL par situation est suspendue: ARS doit confirmer les montants de prime dus pour chaque couche et réassureur dans la période.',
      );
    }
    if (sectionPlacements.length > 0) {
      throw new BadRequestException(
        'La passation par section est suspendue: ARS doit confirmer les montants de prime par section et réassureur dans la période.',
      );
    }
    if (headerPlacements.length > 0 && sectionPlacements.length > 0) {
      throw new BadRequestException(
        'Un traité proportionnel ne peut pas mélanger les placements en en-tête et les placements par section',
      );
    }

    const financialPlacements: Array<{
      reassureurId: string;
      reassureur: typeof affaire.reassureurs[number]['reassureur'];
      primeBrute: bigint;
      commissionCedante: bigint;
      commissionArs: bigint;
      primeNette: bigint;
      libelle: string;
    }> = [];
    const distribution = this.treatyCalculator.calculateTreatyDistribution({
      primeCede: Number(situation.totalDebit),
      tauxCommissionCedante: Number(traite.tauxCommissionCedante ?? 0),
      reassureurs: headerPlacements.map((placement) => ({
        reassureurId: placement.reassureurId,
        partPct: Number(placement.partPct),
        tauxCommissionCedante: Number(
          placement.tauxCommissionCedante ?? traite.tauxCommissionCedante ?? 0,
        ),
        commissionMode: placement.commissionMode,
        tauxCommissionArs: Number(placement.tauxCommissionArs ?? 0),
        commissionForfait: placement.commissionForfait ? Number(placement.commissionForfait) : undefined,
      })),
    });
    for (const item of distribution) {
      const placement = headerPlacements.find((candidate) => candidate.reassureurId === item.reassureurId)!;
      financialPlacements.push({
        reassureurId: item.reassureurId,
        reassureur: placement.reassureur,
        primeBrute: toMillimes(item.primeBrute),
        commissionCedante: toMillimes(item.commissionCedante),
        commissionArs: toMillimes(item.commissionArs),
        primeNette: toMillimes(item.primeNetteReassureur),
        libelle: 'Placement en en-tête',
      });
    }
    if (financialPlacements.length === 0) {
      throw new BadRequestException('Aucun placement réassureur à comptabiliser pour ce traité');
    }

    const totalPrime = sumMillimes(financialPlacements.map((placement) => placement.primeBrute));
    const totalCommissionCedante = sumMillimes(financialPlacements.map((placement) => placement.commissionCedante));
    const totalArsComm = sumMillimes(financialPlacements.map((placement) => placement.commissionArs));
    const totalReinsurerNet = sumMillimes(financialPlacements.map((placement) => placement.primeNette));
    for (const placement of financialPlacements) {
      if (
        placement.primeBrute !== placement.commissionCedante + placement.commissionArs + placement.primeNette
      ) {
        throw new BadRequestException(
          `Le placement ${placement.reassureur.code} (${placement.libelle}) n'est pas équilibré`,
        );
      }
    }
    const totalDebit = totalPrime - totalCommissionCedante;
    const totalCredit = totalArsComm + totalReinsurerNet;
    if (totalDebit !== toMillimes(situation.totalDebit)) {
      throw new BadRequestException(
        'Les placements en en-tête ne couvrent pas le débit de cette situation; la passation est bloquée jusqu’à la confirmation de la règle de rétention.',
      );
    }
    if (totalDebit <= 0n || totalDebit !== totalCredit) {
      throw new BadRequestException('La passation du traité serait déséquilibrée; la génération est bloquée');
    }

    const [cedanteAccount, arsCommAccount, reassureurAccount] = await Promise.all([
      this.prisma.planComptable.findFirst({ where: { compte: { startsWith: '411' } } }),
      this.prisma.planComptable.findFirst({ where: { compte: { startsWith: '705' } } }),
      this.prisma.planComptable.findFirst({ where: { compte: { startsWith: '401' } } }),
    ]);

    const missing: string[] = [];
    if (!cedanteAccount) missing.push('411xxxxx (cédantes)');
    if (totalArsComm > 0n && !arsCommAccount) missing.push('705xxxxx (commission courtage ARS)');
    if (totalReinsurerNet > 0n && !reassureurAccount) missing.push('401xxxxx (réassureurs)');
    if (missing.length > 0) {
      throw new BadRequestException(`Comptes manquants dans le plan comptable: ${missing.join(', ')}`);
    }

    const period = await this.fiscalPeriod.getOrCreateCurrent();
    const numero = await this.sequence.next('JOURNAL_ENTRY');
    const auxCedante = await this.auxiliary.createForCedante(
      situation.cedanteId,
      situation.cedante.compteComptable,
      situation.cedante.raisonSociale,
    );

    const lines: any[] = [
      {
        planComptableId: cedanteAccount!.id,
        auxiliaryId: auxCedante?.id,
        cedanteId: situation.cedanteId,
        debit: millimesToString(totalDebit),
        credit: null,
        libelle: `Passation CA traité — ${situation.reference}`,
        ordre: 1,
      },
    ];
    let lineOrder = 2;

    if (totalArsComm > 0) {
      lines.push({
        planComptableId: arsCommAccount!.id,
        debit: null,
        credit: millimesToString(totalArsComm),
        libelle: `Commission courtage ARS — ${situation.reference}`,
        ordre: lineOrder++,
      });
    }

    const netByReinsurer = new Map<string, { reassureur: typeof financialPlacements[number]['reassureur']; net: bigint }>();
    for (const placement of financialPlacements) {
      const current = netByReinsurer.get(placement.reassureurId) ?? {
        reassureur: placement.reassureur,
        net: 0n,
      };
      current.net += placement.primeNette;
      netByReinsurer.set(placement.reassureurId, current);
    }
    for (const [reassureurId, item] of netByReinsurer) {
      if (item.net <= 0n) continue;
      const auxRea = await this.auxiliary.createForReassureur(
        reassureurId,
        item.reassureur.compteComptable,
        item.reassureur.raisonSociale,
      );
      lines.push({
        planComptableId: reassureurAccount!.id,
        auxiliaryId: auxRea?.id,
        reassureurId,
        debit: null,
        credit: millimesToString(item.net),
        libelle: `Prime nette réassureur ${item.reassureur.code} — ${situation.reference}`,
        ordre: lineOrder++,
      });
    }

    const entry = await this.prisma.$transaction(async (tx) => {
      await acquireContractMutationLock(tx);
      await tx.$queryRaw`SELECT "id" FROM "Situation" WHERE "id" = ${situationId} FOR UPDATE`;
      const existing = await tx.journalEntry.findFirst({
        where: { type: JournalEntryType.PASSATION_CA_TRAITE, situationId },
        select: { numero: true },
      });
      if (existing) {
        throw new ConflictException(
          `Une écriture existe déjà pour la situation ${situation.reference} (${existing.numero})`,
        );
      }
      return tx.journalEntry.create({
        data: {
          numero,
          statut: 'BROUILLON',
          type: JournalEntryType.PASSATION_CA_TRAITE,
          affaireId: affaire.id,
          situationId,
          fiscalPeriodId: period.id,
          currency: situation.currency,
          description: `Passation CA traité — ${situation.reference}`,
          lines: { create: lines },
        },
      });
    });

    this.logger.log(`Journal entry created: ${entry.numero} for situation ${situation.reference}`);
    return entry.id;
  }

  // ── ENCAISSEMENT / DECAISSEMENT — cash movements ──────────────────
  // Source state is enforced (validated receipt / executed payment), the journal carries the source id
  // (unique index => idempotent under concurrency) and amounts are exact millime strings.

  private async legacyEntryMentioning(reference: string) {
    // Entries generated before the source link existed only carry the reference in their description.
    const candidates = await this.prisma.journalEntry.findMany({
      where: { encaissementId: null, decaissementId: null, description: { contains: reference } },
      select: { numero: true, description: true },
    });
    // Whole-reference match: "ENC-10000" must not be considered as already booked by "ENC-100000".
    const escaped = reference.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const whole = new RegExp(`(^|[^A-Za-z0-9-])${escaped}($|[^A-Za-z0-9-])`);
    return candidates.find((c) => whole.test(c.description ?? '')) ?? null;
  }

  /**
   * Exact amounts of a cash movement. For a foreign currency the stored TND equivalent must equal
   * round-half-up(montant x tauxReglement) to the millime (rate = TND per 1 unit, 6 decimals).
   */
  private cashAmounts(row: { currency: string; montant: Prisma.Decimal | string; montantTnd: Prisma.Decimal | string | null; tauxReglement: Prisma.Decimal | string | null }, label: string) {
    const foreign = toMillimes(row.montant);
    if (foreign <= 0n) throw new BadRequestException(`Montant invalide sur ${label}`);
    if (row.currency === 'TND') {
      if (row.montantTnd !== null && row.montantTnd !== undefined && toMillimes(row.montantTnd) !== foreign) {
        throw new BadRequestException(`${label} en TND: le montant TND diffère du montant; comptabilisation bloquée`);
      }
      return { foreign, tnd: foreign, fx: null as null | { currency: string; rate: string } };
    }
    if (row.montantTnd === null || row.tauxReglement === null) {
      throw new BadRequestException(`${label} en ${row.currency}: montant TND et taux de règlement requis avant comptabilisation`);
    }
    const tnd = toMillimes(row.montantTnd);
    if (tnd <= 0n) throw new BadRequestException(`Montant TND invalide sur ${label}`);
    const expected = toTndMillimes(foreign, row.tauxReglement);
    if (tnd !== expected) {
      throw new BadRequestException(
        `${label}: montant TND ${millimesToString(tnd)} incohérent avec ${millimesToString(foreign)} ${row.currency} ` +
        `au taux ${rateToString(row.tauxReglement)} (attendu ${millimesToString(expected)}); comptabilisation bloquée`,
      );
    }
    return { foreign, tnd, fx: { currency: row.currency, rate: rateToString(row.tauxReglement) } };
  }

  private assertBankMovementMatches(
    movement: { currency?: string | null; type?: string | null } | null | undefined,
    currency: string,
    type: 'ENCAISSEMENT' | 'DECAISSEMENT',
    label: string,
  ): void {
    if (!movement) return;
    if (movement.currency && movement.currency !== currency) {
      throw new BadRequestException(`${label} en ${currency} rapproché d'un mouvement bancaire en ${movement.currency}; comptabilisation bloquée`);
    }
    if (movement.type && movement.type !== type) {
      throw new BadRequestException(`${label} rapproché d'un mouvement bancaire de sens opposé; comptabilisation bloquée`);
    }
  }

  private cashFingerprint(row: any) {
    const text = (value: unknown) => value === null || value === undefined ? null : String(value);
    const date = (value: Date | null | undefined) => value?.toISOString() ?? null;
    const movement = row.bankMovement;
    return {
      id: row.id,
      reference: row.reference,
      partyType: row.partyType,
      status: row.isValidated ?? row.statut ?? null,
      currency: row.currency,
      montant: text(row.montant),
      montantTnd: text(row.montantTnd),
      tauxReglement: text(row.tauxReglement),
      dateEncaissement: date(row.dateEncaissement),
      executedAt: date(row.executedAt),
      affaireId: row.affaireId ?? null,
      sinistreId: row.sinistreId ?? null,
      cedanteId: row.cedanteId ?? null,
      reassureurId: row.reassureurId ?? null,
      bankMovementId: row.bankMovementId ?? null,
      bankMovement: movement ? {
        id: movement.id,
        type: movement.type,
        currency: movement.currency,
        companyBankAccountId: movement.companyBankAccountId ?? null,
        compteComptable: movement.companyBankAccount?.compteComptable ?? null,
      } : null,
      cedanteAccount: row.cedante?.compteComptable ?? null,
      cedanteName: row.cedante?.raisonSociale ?? null,
      reassureurAccount: row.reassureur?.compteComptable ?? null,
      reassureurName: row.reassureur?.raisonSociale ?? null,
      affaireNumero: row.affaire?.numero ?? null,
      compensations: (row.compensations ?? []).map((item: { id: string }) => item.id).sort(),
    };
  }

  private async lockCashBankMovement(tx: Prisma.TransactionClient, bankMovementId?: string | null): Promise<void> {
    if (!bankMovementId) return;
    const movements = await tx.$queryRaw<Array<{ companyBankAccountId: string | null }>>`
      SELECT "companyBankAccountId" FROM "BankMovement" WHERE "id" = ${bankMovementId} FOR SHARE`;
    if (movements.length === 0) {
      throw new ConflictException('Le mouvement bancaire lié a été supprimé — relancez l’opération');
    }
    if (movements[0].companyBankAccountId) {
      await tx.$queryRaw`SELECT "id" FROM "CompanyBankAccount" WHERE "id" = ${movements[0].companyBankAccountId} FOR SHARE`;
    }
  }

  async generateForEncaissement(encaissementId: string): Promise<string> {
    const enc = await this.prisma.encaissement.findUniqueOrThrow({
      where: { id: encaissementId },
      include: {
        cedante: true,
        affaire: { select: { numero: true } },
        bankMovement: { include: { companyBankAccount: { select: { id: true, compteComptable: true } } } },
      },
    });

    if (!enc.isValidated) {
      throw new BadRequestException(`L'encaissement ${enc.reference} n'est pas validé : il ne peut pas être comptabilisé`);
    }
    // [OPEN] Accounts for Client-ARS receipts (assuré), reinsurer claim-recovery receipts and co-courtiers are not given by the CDC.
    if (enc.partyType !== 'CEDANTE' || !enc.cedanteId || !enc.cedante || enc.sinistreId) {
      throw new BadRequestException(
        'Génération automatique non supportée pour ce type de partie versante (règle comptable à confirmer par ARS) — complétez l\'écriture manuellement.',
      );
    }
    const legacy = await this.legacyEntryMentioning(enc.reference);
    if (legacy) throw new ConflictException(`Une écriture existe déjà pour l'encaissement ${enc.reference} (${legacy.numero})`);

    try {
      const entry = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Encaissement" WHERE "id" = ${encaissementId} FOR UPDATE`;
        await this.lockCashBankMovement(tx, enc.bankMovementId);
        const fresh = await tx.encaissement.findUniqueOrThrow({
          where: { id: encaissementId },
          include: {
            cedante: true,
            affaire: { select: { numero: true } },
            bankMovement: { include: { companyBankAccount: { select: { id: true, compteComptable: true } } } },
          },
        });
        if (!fresh.isValidated) throw new ConflictException(`L'encaissement ${enc.reference} n'est plus validé`);
        this.assertUnchanged(this.cashFingerprint(enc), this.cashFingerprint(fresh), `L'encaissement ${enc.reference}`);
        this.assertBankMovementMatches(fresh.bankMovement, fresh.currency, 'ENCAISSEMENT', `L'encaissement ${fresh.reference}`);
        const amounts = this.cashAmounts(fresh, `l'encaissement ${fresh.reference}`);
        const bankAccount = await this.resolveBankAccount(fresh.currency, fresh.bankMovement?.companyBankAccount?.compteComptable);
        const cedanteAccount = await this.exactAccount(CDC_ACCOUNTS.cedante);
        if (!cedanteAccount) throw new BadRequestException('Compte 41130000 (cédantes) manquant dans le plan comptable');
        const dateEcriture = this.accountingDate(fresh.dateEncaissement);
        const auxCedante = await this.auxiliary.createForCedante(
          fresh.cedanteId, fresh.cedante!.compteComptable, fresh.cedante!.raisonSociale,
        );
        const fx = amounts.fx
          ? { currency: amounts.fx.currency, montantDevise: millimesToString(amounts.foreign), tauxChange: amounts.fx.rate }
          : {};
        const tnd = millimesToString(amounts.tnd);
        const fiscalPeriodId = await this.lockOpenPeriod(tx, dateEcriture);
        const existing = await tx.journalEntry.findFirst({ where: { encaissementId, type: { not: JournalEntryType.EXTOURNE } }, select: { numero: true } });
        if (existing) throw new ConflictException(`Une écriture existe déjà pour l'encaissement ${enc.reference} (${existing.numero})`);
        return tx.journalEntry.create({
          data: {
            numero: await this.sequence.next('JOURNAL_ENTRY', tx), statut: 'BROUILLON', type: JournalEntryType.ENCAISSEMENT_PRIME_CEDEE,
            affaireId: fresh.affaireId, encaissementId, fiscalPeriodId,
            dateEcriture, currency: 'TND',
            description: `Encaissement ${fresh.reference}${fresh.affaire ? ' — ' + fresh.affaire.numero : ''}`,
            lines: {
              create: [
                { planComptableId: bankAccount.id, debit: tnd, credit: null, libelle: `Encaissement ${fresh.reference}`, ordre: 1, ...fx },
                {
                  planComptableId: cedanteAccount.id, auxiliaryId: auxCedante?.id, cedanteId: fresh.cedanteId,
                  debit: null, credit: tnd, libelle: `Encaissement ${fresh.reference} — ${fresh.cedante!.raisonSociale}`, ordre: 2, ...fx,
                },
              ],
            },
          },
        });
      });
      return entry.id;
    } catch (e) {
      if (this.isUniqueViolation(e)) throw new ConflictException(`Une écriture existe déjà pour l'encaissement ${enc.reference}`);
      throw e;
    }
  }

  async generateForDecaissement(decaissementId: string): Promise<string> {
    const dec = await this.prisma.decaissement.findUniqueOrThrow({
      where: { id: decaissementId },
      include: {
        reassureur: true,
        compensations: { select: { id: true } },
        bankMovement: { include: { companyBankAccount: { select: { id: true, compteComptable: true } } } },
      },
    });

    if (dec.statut !== 'EXECUTE' || !dec.executedAt) {
      throw new BadRequestException(`Le décaissement ${dec.reference} n'est pas exécuté (statut ${dec.statut}) : il ne peut pas être comptabilisé`);
    }
    if (dec.partyType !== 'REASSUREUR' || !dec.reassureurId || !dec.reassureur) {
      throw new BadRequestException('Génération automatique non supportée pour ce bénéficiaire (règle comptable à confirmer par ARS) — complétez manuellement.');
    }
    // [OPEN] A payment netted against a claim recovery (compensation) or tied to a claim has no approved accounting rule.
    if (dec.compensations.length > 0 || dec.sinistreId) {
      throw new BadRequestException('Décaissement lié à une compensation / un sinistre : règle comptable à confirmer par ARS — complétez manuellement.');
    }
    const legacy = await this.legacyEntryMentioning(dec.reference);
    if (legacy) throw new ConflictException(`Une écriture existe déjà pour le décaissement ${dec.reference} (${legacy.numero})`);

    try {
      const entry = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Decaissement" WHERE "id" = ${decaissementId} FOR UPDATE`;
        await this.lockCashBankMovement(tx, dec.bankMovementId);
        const fresh = await tx.decaissement.findUniqueOrThrow({
          where: { id: decaissementId },
          include: {
            reassureur: true,
            compensations: { select: { id: true } },
            bankMovement: { include: { companyBankAccount: { select: { id: true, compteComptable: true } } } },
          },
        });
        if (fresh.statut !== 'EXECUTE' || !fresh.executedAt) {
          throw new ConflictException(`Le décaissement ${dec.reference} n'est plus au statut exécuté`);
        }
        this.assertUnchanged(this.cashFingerprint(dec), this.cashFingerprint(fresh), `Le décaissement ${dec.reference}`);
        if (fresh.partyType !== 'REASSUREUR' || !fresh.reassureurId || !fresh.reassureur
          || fresh.compensations.length > 0 || fresh.sinistreId) {
          throw new ConflictException(`Le décaissement ${fresh.reference} n'est plus admissible à la comptabilisation`);
        }
        this.assertBankMovementMatches(fresh.bankMovement, fresh.currency, 'DECAISSEMENT', `Le décaissement ${fresh.reference}`);
        const amounts = this.cashAmounts(fresh, `le décaissement ${fresh.reference}`);
        const bankAccount = await this.resolveBankAccount(fresh.currency, fresh.bankMovement?.companyBankAccount?.compteComptable);
        const reassureurAccount = await this.exactAccount(CDC_ACCOUNTS.reassureur);
        if (!reassureurAccount) throw new BadRequestException('Compte 40130000 (réassureurs) manquant dans le plan comptable');
        const dateEcriture = this.accountingDate(fresh.executedAt);
        const auxRea = await this.auxiliary.createForReassureur(
          fresh.reassureur.id, fresh.reassureur.compteComptable, fresh.reassureur.raisonSociale,
        );
        const fx = amounts.fx
          ? { currency: amounts.fx.currency, montantDevise: millimesToString(amounts.foreign), tauxChange: amounts.fx.rate }
          : {};
        const tnd = millimesToString(amounts.tnd);
        const fiscalPeriodId = await this.lockOpenPeriod(tx, dateEcriture);
        const existing = await tx.journalEntry.findFirst({ where: { decaissementId, type: { not: JournalEntryType.EXTOURNE } }, select: { numero: true } });
        if (existing) throw new ConflictException(`Une écriture existe déjà pour le décaissement ${dec.reference} (${existing.numero})`);
        return tx.journalEntry.create({
          data: {
            numero: await this.sequence.next('JOURNAL_ENTRY', tx), statut: 'BROUILLON', type: JournalEntryType.REGLEMENT_REASSUREUR,
            affaireId: fresh.affaireId, decaissementId, fiscalPeriodId,
            dateEcriture, currency: 'TND',
            description: `Décaissement ${fresh.reference} — ${fresh.reassureur.raisonSociale}`,
            lines: {
              create: [
                { planComptableId: reassureurAccount.id, auxiliaryId: auxRea?.id, reassureurId: fresh.reassureur.id, debit: tnd, credit: null, libelle: `Règlement ${fresh.reference}`, ordre: 1, ...fx },
                { planComptableId: bankAccount.id, debit: null, credit: tnd, libelle: `Décaissement ${fresh.reference}`, ordre: 2, ...fx },
              ],
            },
          },
        });
      });
      return entry.id;
    } catch (e) {
      if (this.isUniqueViolation(e)) throw new ConflictException(`Une écriture existe déjà pour le décaissement ${dec.reference}`);
      throw e;
    }
  }

  // ── SINISTRES ──────────────────────────────────────────────────────
  // [OPEN] The CDC gives NO accounts/lines for claim accounting (schema: COMPTABILISATION_SINISTRE, RECUPERATION_*).
  // The 622 / 411 / 401 mapping below is the pre-existing ASSUMPTION, unchanged; what is fixed here is the INPUT:
  // amounts come from the persisted claim ledger (SinistrePayment / SinistreRecovery), never from header shares.
  // Foreign-currency claims are blocked until ARS defines the rate to use.

  /**
   * Books the claim payments made by the cédante that are not booked yet (delta of the payment ledger, reversals
   * included, versus what earlier entries already debited on the claim account). Idempotent: no new payment => refused.
   */
  async generateForSinistrePaiement(sinistreId: string): Promise<string> {
    const sinistre = await this.prisma.sinistre.findUniqueOrThrow({
      where: { id: sinistreId },
      include: { affaire: { include: { cedante: true } } },
    });
    if (sinistre.affaire.currency !== 'TND') {
      throw new BadRequestException('Comptabilisation d\'un sinistre en devise : taux de change à confirmer par ARS — complétez manuellement.');
    }
    const sinistreAccount = await this.account('622');
    const cedanteAccount = await this.exactAccount(CDC_ACCOUNTS.cedante);
    if (!sinistreAccount) throw new BadRequestException('Compte de sinistres (classe 622x) manquant dans le plan comptable — à créer avant génération.');
    if (!cedanteAccount) throw new BadRequestException('Compte 41130000 (cédantes) manquant.');

    const dateEcriture = this.accountingDate();
    const aux = await this.auxiliary.createForCedante(sinistre.affaire.cedanteId, sinistre.affaire.cedante.compteComptable, sinistre.affaire.cedante.raisonSociale);

    const entry = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Sinistre" WHERE "id" = ${sinistreId} FOR UPDATE`;
      const fiscalPeriodId = await this.lockOpenPeriod(tx, dateEcriture);
      const payments = await tx.sinistrePayment.findMany({ where: { sinistreId }, select: { montant100: true } });
      const paid = sumMillimes(payments.map((p) => toMillimes(p.montant100)));
      const booked = await tx.journalLine.findMany({
        where: {
          planComptableId: sinistreAccount.id,
          journalEntry: { sinistreId, type: { in: [JournalEntryType.COMPTABILISATION_SINISTRE, JournalEntryType.SAP_RECONSTITUTION] } },
        },
        select: { debit: true, credit: true },
      });
      const alreadyBooked = sumMillimes(booked.map((l) => toMillimes(l.debit) - toMillimes(l.credit)));
      const delta = paid - alreadyBooked;
      if (delta === 0n) {
        throw new ConflictException(`Aucun nouveau règlement à comptabiliser (réglé ${millimesToString(paid)}, déjà comptabilisé ${millimesToString(alreadyBooked)})`);
      }
      if (delta < 0n) {
        throw new BadRequestException('Un règlement a été extourné après comptabilisation : passez l\'extourne manuellement (règle à confirmer par ARS).');
      }
      const amount = millimesToString(delta);
      return tx.journalEntry.create({
        data: {
          numero: await this.sequence.next('JOURNAL_ENTRY', tx), statut: 'BROUILLON', type: JournalEntryType.COMPTABILISATION_SINISTRE,
          affaireId: sinistre.affaireId, sinistreId, fiscalPeriodId,
          dateEcriture, currency: 'TND',
          description: `Règlement sinistre — ${sinistre.numero}`,
          lines: {
            create: [
              { planComptableId: sinistreAccount.id, debit: amount, credit: null, libelle: `Sinistre réglé — ${sinistre.numero}`, ordre: 1 },
              { planComptableId: cedanteAccount.id, auxiliaryId: aux?.id, cedanteId: sinistre.affaire.cedanteId, debit: null, credit: amount, libelle: `Sinistre — ${sinistre.affaire.cedante.raisonSociale}`, ordre: 2 },
            ],
          },
        },
      });
    });
    return entry.id;
  }

  /**
   * Books the reinsurers' share of a claim from the persisted SinistreRecovery rows (reinsurer, layer, amount,
   * method already decided by the claim module). One debit line per recovery row, tagged with sinistreRecoveryId
   * (unique): a row can never be booked twice and later rows can be booked in a later entry. Collection
   * (encaissement / compensation) is a separate cash event and is NOT generated here.
   */
  async generateForSinistreRecuperation(sinistreId: string): Promise<string> {
    const sinistre = await this.prisma.sinistre.findUniqueOrThrow({
      where: { id: sinistreId },
      include: { affaire: true },
    });
    if (!['EN_RECUPERATION', 'RECUPERE', 'FLUX_COMPTABILISES', 'CLOS'].includes(sinistre.statut)) {
      throw new BadRequestException(`Le sinistre doit être en cours de récupération ou récupéré pour générer cette écriture (statut actuel: ${sinistre.statut})`);
    }
    if (sinistre.affaire.currency !== 'TND') {
      throw new BadRequestException('Comptabilisation d\'un sinistre en devise : taux de change à confirmer par ARS — complétez manuellement.');
    }
    const sinistreAccount = await this.account('622');
    const reassureurAccount = await this.exactAccount(CDC_ACCOUNTS.reassureur);
    if (!sinistreAccount) throw new BadRequestException('Compte de sinistres (classe 622x) manquant.');
    if (!reassureurAccount) throw new BadRequestException('Compte 40130000 (réassureurs) manquant.');

    const dateEcriture = this.accountingDate();

    try {
      const entry = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Sinistre" WHERE "id" = ${sinistreId} FOR UPDATE`;
        const fiscalPeriodId = await this.lockOpenPeriod(tx, dateEcriture);
        const rows = await tx.sinistreRecovery.findMany({
          where: { sinistreId, statut: { not: 'ANNULE' }, journalLines: { none: {} } },
          include: { reassureur: true },
          orderBy: { createdAt: 'asc' },
        });
        if (rows.length === 0) throw new BadRequestException('Aucune récupération non comptabilisée sur ce sinistre — rien à comptabiliser.');

        const lines: any[] = [];
        let total = 0n;
        let ordre = 1;
        for (const r of rows) {
          if (r.currency !== 'TND') throw new BadRequestException(`Récupération en ${r.currency} : taux de change à confirmer par ARS.`);
          const amount = toMillimes(r.montant);
          if (amount <= 0n) continue;
          const aux = await this.auxiliary.createForReassureur(r.reassureurId, r.reassureur.compteComptable, r.reassureur.raisonSociale);
          total += amount;
          lines.push({
            planComptableId: reassureurAccount.id, auxiliaryId: aux?.id, reassureurId: r.reassureurId,
            sinistreRecoveryId: r.id, debit: millimesToString(amount), credit: null,
            libelle: `Récupération sinistre ${sinistre.numero} — ${r.reassureur.code}${r.layerId ? ' (couche XOL)' : ''}`,
            ordre: ordre++,
          });
        }
        if (total <= 0n) throw new BadRequestException('Montant de récupération nul — rien à comptabiliser.');
        lines.push({ planComptableId: sinistreAccount.id, debit: null, credit: millimesToString(total), libelle: `Récupération sinistre ${sinistre.numero}`, ordre: ordre++ });

        return tx.journalEntry.create({
          data: {
            numero: await this.sequence.next('JOURNAL_ENTRY', tx), statut: 'BROUILLON', type: JournalEntryType.RECUPERATION_SINISTRE_REASSUREUR,
            affaireId: sinistre.affaireId, sinistreId, fiscalPeriodId,
            dateEcriture, currency: 'TND',
            description: `Récupération sinistre auprès des réassureurs — ${sinistre.numero}`,
            lines: { create: lines },
          },
        });
      });
      return entry.id;
    } catch (e) {
      if (this.isUniqueViolation(e)) throw new ConflictException('Une récupération de ce sinistre est déjà comptabilisée (concurrence)');
      throw e;
    }
  }

  // ── TRAITÉ — liquidation ─────────────────────────────────────────

  async generateForTraiteLiquidation(liquidationId: string): Promise<string> {
    const liquidation = await this.prisma.traiteLiquidation.findUniqueOrThrow({
      where: { id: liquidationId },
      include: {
        traite: {
          include: {
            affaire: { include: { cedante: true, reassureurs: { include: { reassureur: true } } } },
            sections: { include: { placements: true } },
          },
        },
      },
    });

    if (liquidation.statut !== 'VALIDEE') {
      throw new BadRequestException('Seule une liquidation validée peut être comptabilisée.');
    }

    const affaire = liquidation.traite.affaire;
    const reference = `LIQ-${affaire.numero}-${liquidation.periodeDebut.toISOString().slice(0, 10)}`;

    const soldeNet = toMillimes(liquidation.soldeNet);
    if (soldeNet === 0n) {
      throw new BadRequestException('Le solde net de cette liquidation est nul — rien à comptabiliser.');
    }
    if (liquidation.soldeDirection !== 'CEDANTE_DOIT' || soldeNet < 0n) {
      throw new BadRequestException(
        `Comptabilisation automatique non supportée pour le sens "${liquidation.soldeDirection}" (écritures à confirmer par ARS) — complétez manuellement.`,
      );
    }
    // ACC-05: fail closed on every component that has no confirmed account line (only the ceded premiums are represented).
    const unmapped: string[] = [];
    // Any non-zero value blocks: a negative amount (release, reversal, adjustment) must not silently disappear.
    const nonZero = (v: Prisma.Decimal | string | null, label: string) => { if (toMillimes(v) !== 0n) unmapped.push(label); };
    nonZero(liquidation.commissionCedante, 'Commission cédante');
    nonZero(liquidation.commissionLiquidationArs, 'Commission de liquidation ARS');
    nonZero(liquidation.sinistresPayes, 'Sinistres payés');
    nonZero(liquidation.recConstitues, 'REC constitués');
    nonZero(liquidation.recLiberes, 'REC libérés');
    nonZero(liquidation.reservesConstituees, 'Réserves constituées (SAP)');
    nonZero(liquidation.reservesLibereesAnterieur, 'Réserves libérées antérieures');
    nonZero(liquidation.participationsBenefRecues, 'Participations bénéficiaires reçues');
    nonZero(liquidation.interetsSurDepots, 'Intérêts sur dépôts');
    nonZero(liquidation.courtage, 'Courtage (distinct de la commission ARS)');
    nonZero(liquidation.taxes, 'Taxes');
    nonZero(liquidation.pmdDeductible, 'PMD déductible');
    if (unmapped.length > 0) {
      throw new BadRequestException(
        `Cette liquidation comporte des montants sur des postes sans compte comptable confirmé (${unmapped.join(', ')}). ` +
        `Comptabilisez-les manuellement, ou complétez le mapping de comptes avant de régénérer.`,
      );
    }
    // With every other component at zero, the net balance can only be the ceded premium itself.
    if (toMillimes(liquidation.primesCedees) !== soldeNet) {
      throw new BadRequestException(
        `Le solde net (${millimesToString(soldeNet)}) ne correspond pas aux primes cédées de la liquidation; comptabilisation bloquée`,
      );
    }
    // SIN-01 equivalent: section placements override header placements — their allocation is not confirmed, so block.
    if (liquidation.traite.sections.some((s) => s.placements.length > 0)) {
      throw new BadRequestException('Traité avec placements par section : allocation par réassureur à confirmer par ARS — comptabilisation bloquée.');
    }
    const headers = affaire.reassureurs.filter((r) => toScaled(r.partPct, 4) > 0n);
    if (headers.length === 0) throw new BadRequestException('Aucun placement réassureur à comptabiliser pour cette liquidation.');
    const totalPct = headers.reduce((s, r) => s + toScaled(r.partPct, 4), 0n);
    const shares = headers.map((r) => ({ r, amount: roundDiv(soldeNet * toScaled(r.partPct, 4), totalPct) }));
    if (sumMillimes(shares.map((s) => s.amount)) !== soldeNet) {
      throw new BadRequestException('La répartition du solde entre réassureurs crée un écart d\'arrondi; comptabilisation bloquée (règle de résidu à confirmer par ARS).');
    }

    const [cedanteAccount, reassureurAccount] = await Promise.all([
      this.exactAccount(CDC_ACCOUNTS.cedante),
      this.exactAccount(CDC_ACCOUNTS.reassureur),
    ]);
    const missing: string[] = [];
    if (!cedanteAccount) missing.push('41130000 (cédantes)');
    if (!reassureurAccount) missing.push('40130000 (réassureurs)');
    if (missing.length > 0) throw new BadRequestException(`Comptes manquants dans le plan comptable: ${missing.join(', ')}`);

    const dateEcriture = this.accountingDate();
    const auxCedante = await this.auxiliary.createForCedante(affaire.cedanteId, affaire.cedante.compteComptable, affaire.cedante.raisonSociale);

    const lines: any[] = [{
      planComptableId: cedanteAccount!.id, auxiliaryId: auxCedante?.id, cedanteId: affaire.cedanteId,
      debit: millimesToString(soldeNet), credit: null, libelle: `Solde liquidation traité (cédante doit) — ${reference}`, ordre: 1,
    }];
    let ordre = 2;
    for (const { r, amount } of shares) {
      if (amount <= 0n) continue;
      const auxRea = await this.auxiliary.createForReassureur(r.reassureurId, r.reassureur.compteComptable, r.reassureur.raisonSociale);
      lines.push({
        planComptableId: reassureurAccount!.id, auxiliaryId: auxRea?.id, reassureurId: r.reassureurId,
        debit: null, credit: millimesToString(amount), libelle: `Solde liquidation traité ${r.reassureur.code} — ${reference}`, ordre: ordre++,
      });
    }

    const entry = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "TraiteLiquidation" WHERE "id" = ${liquidationId} FOR UPDATE`;
      const fresh = await tx.traiteLiquidation.findUniqueOrThrow({ where: { id: liquidationId } });
      if (fresh.statut !== 'VALIDEE' || toMillimes(fresh.soldeNet) !== soldeNet) {
        throw new ConflictException('La liquidation a été modifiée pendant la génération — relancez l\'opération');
      }
      const fiscalPeriodId = await this.lockOpenPeriod(tx, dateEcriture);
      const existing = await tx.journalEntry.findFirst({
        where: { type: JournalEntryType.LIQUIDATION_TRAITE, affaireId: affaire.id, description: { contains: reference } },
        select: { numero: true },
      });
      if (existing) throw new ConflictException(`Une écriture existe déjà pour cette liquidation (${existing.numero})`);
      return tx.journalEntry.create({
        data: {
          numero: await this.sequence.next('JOURNAL_ENTRY', tx), statut: 'BROUILLON', type: JournalEntryType.LIQUIDATION_TRAITE,
          affaireId: affaire.id, traiteId: liquidation.traiteId, fiscalPeriodId,
          dateEcriture, currency: 'TND',
          description: `Liquidation traité — ${reference}`,
          lines: { create: lines },
        },
      });
    });

    this.logger.log(`Journal entry created: ${entry.numero} for treaty liquidation ${liquidationId}`);
    return entry.id;
  }

  // ── Shared helpers ───────────────────────────────────────────────
  private async assertNotAlreadyGenerated(
    type: JournalEntryType,
    affaireId: string,
    refLabel: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const existing = await db.journalEntry.findFirst({ where: { type, affaireId } });
    if (existing) {
      throw new ConflictException(`Une écriture ${type} existe déjà pour ${refLabel} (${existing.numero})`);
    }
  }
}