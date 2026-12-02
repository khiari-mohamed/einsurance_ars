import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { BordereauStatut, BordereauType, DocumentStatut, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';
import type { SequenceEntity } from '../../shared/services/sequence.service';
import { AmountToWordsService } from '../../shared/services/amount-to-words.service';
import { StorageService } from '../../shared/services/storage.service';
import { EmailService } from '../../shared/services/email.service';
import { PdfGeneratorService } from '../reporting/pdf-generator.service';
import { AccountingEngineService } from '../comptabilite/accounting-engine.service';
import { CreateBordereauDto } from './dto/create-bordereau.dto';
import { UpdateBordereauDto } from './dto/update-bordereau.dto';
import { GenerateBordereauDto } from './dto/generate-bordereau.dto';
import { RejectBordereauDto } from './dto/reject-bordereau.dto';
import { SendBordereauDto } from './dto/send-bordereau.dto';
import { PayBordereauDto } from './dto/pay-bordereau.dto';
import { AttachDocumentDto, RESERVED_DOCUMENT_TYPES } from './dto/attach-document.dto';
import { CancelBordereauDto, ReplaceBordereauDto } from './dto/cancel-bordereau.dto';
import { ListBordereauQueryDto } from './dto/list-bordereau.query.dto';
import { buildBordereauViewModel } from './bordereau-output.utils';
import {
  BordereauCalcError, BordereauTypeName, MONEY_FIELDS, RATE_FIELDS, computeTotals, normaliseLine, resolveAmountScale,
} from './bordereau-calc';
import {
  MoneyError, MoneyInput, millimesToString, percentOf, sumMillimes, toMillimes, toScaled,
} from '../../utils/money.util';

// ─────────────────────────────────────────────────────────────────────────────
// constants
// ─────────────────────────────────────────────────────────────────────────────

type TemplateName = 'bordereau-cession' | 'bordereau-traite' | 'bordereau-releve' | 'bordereau-claim-payment';

function resolveTemplate(type: BordereauType): TemplateName {
  switch (type) {
    case BordereauType.CESSION_CEDANTE:
    case BordereauType.CESSION_REASSUREUR:
      return 'bordereau-cession';
    case BordereauType.SITUATION_TRAITE:
    case BordereauType.FACTURE_DEPOT_PRIME:
    case BordereauType.FACTURE_PRIME_REASSURANCE_DEPOT:
    case BordereauType.FACTURE_PRIME_REASSURANCE_AJUSTEMENT:
    case BordereauType.ETAT_DE_TRANSFERT:
      return 'bordereau-traite';
    case BordereauType.SINISTRE_FACULTATIVE:
      return 'bordereau-claim-payment';
    case BordereauType.NOTE_DE_CREDIT:
    case BordereauType.SITUATION_FINANCIERE:
      return 'bordereau-releve';
    default:
      return 'bordereau-cession';
  }
}

const TYPE_TITLES: Record<BordereauType, string> = {
  CESSION_CEDANTE: 'Bordereau de Cession — Cédante',
  CESSION_REASSUREUR: 'Bordereau de Cession — Réassureur',
  SINISTRE_FACULTATIVE: 'Bordereau Sinistre — Facultative',
  SITUATION_TRAITE: 'Situation de Traité',
  FACTURE_DEPOT_PRIME: 'Facture — Dépôt de Prime',
  NOTE_DE_CREDIT: 'Note de Crédit',
  ETAT_DE_TRANSFERT: 'État de Transfert',
  SITUATION_FINANCIERE: 'Situation Financière',
  FACTURE_PRIME_REASSURANCE_DEPOT: 'Facture Prime de Réassurance — Dépôt',
  FACTURE_PRIME_REASSURANCE_AJUSTEMENT: 'Facture Prime de Réassurance — Ajustement',
};

const DEFAULT_PAYMENT_TERM_DAYS = 30;
const DAY_MS = 86_400_000;
const ISSUED_DOCUMENT_TYPE = 'BORDEREAU_EMIS';
const DOCUMENTS_DIR = 'bordereaux';
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const REMINDER_COOLDOWN_MS = 10 * 60 * 1000;
const CLAIM_STATUSES = ['VALIDE', 'DECLARE_REASSUREURS', 'EN_RECUPERATION', 'RECUPERE', 'CLOS'] as const;

const LINE_TEXT = ['numeroSinistre', 'assure', 'branche', 'couverture'] as const;
const LINE_DATES = ['dateSinistre', 'periodeDebut', 'periodeFin'] as const;

/** Statuses of a document that has been released to the partner (immutable content). */
const ISSUED_STATUSES: BordereauStatut[] = [
  BordereauStatut.EMIS, BordereauStatut.ACQUITTE, BordereauStatut.ARCHIVE, BordereauStatut.ANNULE,
];
const FINANCIAL_STATUSES: BordereauStatut[] = [
  BordereauStatut.VALIDE, BordereauStatut.EMIS, BordereauStatut.ACQUITTE, BordereauStatut.ARCHIVE,
];

type Db = PrismaService | Prisma.TransactionClient;

type UploadedFile = { buffer: Buffer; originalname: string; mimetype: string; size: number };

export type BordereauQueryFilters = Partial<ListBordereauQueryDto>;

/** Internal creation input: lines may carry Decimals/strings coming from the DB or the generators. */
interface CreateInput {
  type: BordereauType;
  affaireId?: string | null;
  situationId?: string | null;
  cedanteId?: string | null;
  reassureurCode?: string | null;
  anneeSurvenance?: number | null;
  datePeriodeDebut?: string | Date | null;
  datePeriodeFin?: string | Date | null;
  dateLimitePaiement?: string | Date | null;
  currency?: string | null;
  notes?: string | null;
  lines?: any[];
  versionNumber?: number;
  supersedesId?: string;
}

const has = (v: unknown) => v !== null && v !== undefined && v !== '';
const endOfDay = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T23:59:59.999Z`) : new Date(s));
const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

@Injectable()
export class BordereauxService {
  private readonly logger = new Logger(BordereauxService.name);

  constructor(
    private prisma: PrismaService,
    private sequence: SequenceService,
    private amountToWords: AmountToWordsService,
    private pdfGenerator: PdfGeneratorService,
    private storage: StorageService,
    private email: EmailService,
    private accounting: AccountingEngineService,
  ) {}

  // ───────────────────────────────────────────────────────────────────────────
  // helpers
  // ───────────────────────────────────────────────────────────────────────────

  /** Audit trail. Best-effort by default (never blocks a read path); `strict` inside a transaction. */
  private async logAudit(
    userId: string | undefined,
    bordereauId: string,
    action: string,
    message?: string,
    db: Db = this.prisma,
    strict = false,
  ) {
    const write = () =>
      db.auditLog.create({
        data: {
          userId: userId ?? undefined,
          action,
          entityType: 'Bordereau',
          entityId: bordereauId,
          after: message ? { message } : undefined,
        },
      });
    if (strict) {
      await write();
      return;
    }
    try {
      await write();
    } catch (err: any) {
      this.logger.warn(`Audit log write failed for bordereau ${bordereauId}: ${err.message}`);
    }
  }

  /** `solde`/`isOverdue` derived with exact arithmetic; `solde` stays a number for the existing frontend. */
  private withDerived(b: any) {
    if (!b) return b;
    const solde = toMillimes(b.montantTotal ?? 0) - toMillimes(b.montantRegle ?? 0);
    const positive = solde > 0n ? solde : 0n;
    return {
      ...b,
      solde: Number(millimesToString(positive)),
      soldeExact: millimesToString(positive),
      isOverdue: Boolean(
        b.statut === BordereauStatut.EMIS &&
          b.dateLimitePaiement &&
          new Date(b.dateLimitePaiement) < new Date() &&
          solde > 0n,
      ),
    };
  }

  private sequenceKeyFor(type: BordereauType): SequenceEntity {
    return `BORDEREAU_${type}` as SequenceEntity;
  }

  private notFound(): never {
    throw new NotFoundException('Bordereau introuvable');
  }

  /** Normalises every line and computes totals; calculation errors become 400s. */
  private prepare(type: BordereauType, rawLines: any[], currency: string) {
    const scale = resolveAmountScale();
    try {
      const lines = rawLines.map((line, i) =>
        normaliseLine(type as BordereauTypeName, this.prepareInstallments(line, i), scale, i),
      );
      const totals = computeTotals(type as BordereauTypeName, lines);
      const montantEnLettres = this.amountToWords.toWords(totals.montantTotal, currency);
      return { lines, ...totals, montantEnLettres };
    } catch (err) {
      if (err instanceof BordereauCalcError || err instanceof MoneyError) throw new BadRequestException((err as Error).message);
      if (err instanceof Error && /devise|currency|monnaie/i.test(err.message)) throw new BadRequestException(err.message);
      throw err;
    }
  }

  private prepareInstallments(line: any, index: number) {
    if (line.installments === undefined || line.installments === null) return line;
    if (!Array.isArray(line.installments) || line.installments.length === 0 || line.installments.length > 100) {
      throw new BadRequestException(`Ligne ${index + 1}: le calendrier doit contenir de 1 à 100 tranches`);
    }

    const installments = line.installments.map((installment: any, installmentIndex: number) => {
      const expectedNumber = installmentIndex + 1;
      if (installment.numeroTranche !== expectedNumber) {
        throw new BadRequestException(`Ligne ${index + 1}: les numéros de tranche doivent se suivre à partir de 1`);
      }
      const dueDate = new Date(installment.dateEcheance);
      if (Number.isNaN(dueDate.getTime())) {
        throw new BadRequestException(`Ligne ${index + 1}: date d'échéance invalide pour la tranche ${expectedNumber}`);
      }
      const amounts = ['primeBrute', 'commissionCedante', 'commissionCourtage', 'primeNette'] as const;
      const normalized: Record<string, unknown> = {
        numeroTranche: expectedNumber,
        dateEcheance: dueDate.toISOString(),
      };
      for (const field of amounts) {
        if (installment[field] === undefined || installment[field] === null) {
          throw new BadRequestException(`Ligne ${index + 1}: ${field} est requis pour chaque tranche`);
        }
        const amount = toMillimes(installment[field] as MoneyInput);
        if (amount < 0n) throw new BadRequestException(`Ligne ${index + 1}: montant négatif interdit dans le calendrier`);
        normalized[field] = millimesToString(amount);
      }
      if (installmentIndex > 0) {
        const previous = new Date(line.installments[installmentIndex - 1].dateEcheance);
        if (dueDate <= previous) {
          throw new BadRequestException(`Ligne ${index + 1}: les échéances doivent être strictement croissantes`);
        }
      }
      return normalized;
    });

    for (const field of ['primeBrute', 'commissionCedante', 'commissionCourtage', 'primeNette'] as const) {
      if (line[field] === undefined || line[field] === null) {
        throw new BadRequestException(`Ligne ${index + 1}: ${field} est requis avec un calendrier de tranches`);
      }
      const installmentTotal = sumMillimes(installments.map((installment) => toMillimes(installment[field] as MoneyInput)));
      if (installmentTotal !== toMillimes(line[field] as MoneyInput)) {
        throw new BadRequestException(`Ligne ${index + 1}: le total ${field} ne correspond pas au calendrier des tranches`);
      }
    }

    return { ...line, installments };
  }

  /** Whitelist mapping of a (normalised) line to Prisma data. Never spreads untrusted objects. */
  private lineData(l: any, i: number): Prisma.BordereauLineCreateWithoutBordereauInput {
    const out: Record<string, unknown> = { libelle: String(l.libelle ?? '') };
    for (const f of LINE_TEXT) if (has(l[f])) out[f] = String(l[f]);
    for (const f of LINE_DATES) if (has(l[f])) out[f] = new Date(l[f]);
    for (const f of [...MONEY_FIELDS, ...RATE_FIELDS]) if (has(l[f])) out[f] = String(l[f]);
    if (Array.isArray(l.installments)) out.installments = l.installments as Prisma.InputJsonValue;
    if (l.isGlobal === true) out.isGlobal = true;
    out.ordre = Number.isInteger(l.ordre) && l.ordre > 0 ? l.ordre : i + 1;
    return out as Prisma.BordereauLineCreateWithoutBordereauInput;
  }

  private assertPeriod(debut?: string | Date | null, fin?: string | Date | null) {
    if (debut && fin && new Date(debut).getTime() > new Date(fin).getTime()) {
      throw new BadRequestException('La date de début de période doit précéder la date de fin');
    }
  }

  /** Foreign keys are checked up front so the caller gets a 400, not a Prisma P2003 500. */
  private async assertReferences(input: CreateInput, db: Db = this.prisma) {
    const checks: Array<Promise<void>> = [];
    if (input.affaireId) {
      checks.push(db.affaire.findUnique({ where: { id: input.affaireId }, select: { id: true } })
        .then((r) => { if (!r) throw new BadRequestException('Affaire introuvable'); }));
    }
    if (input.cedanteId) {
      checks.push(db.cedante.findUnique({ where: { id: input.cedanteId }, select: { id: true } })
        .then((r) => { if (!r) throw new BadRequestException('Cédante introuvable'); }));
    }
    if (input.situationId) {
      checks.push(db.situation.findUnique({ where: { id: input.situationId }, select: { id: true } })
        .then((r) => { if (!r) throw new BadRequestException('Situation introuvable'); }));
    }
    if (input.reassureurCode) {
      checks.push(db.reassureur.findFirst({ where: { code: input.reassureurCode }, select: { id: true } })
        .then((r) => { if (!r) throw new BadRequestException(`Réassureur introuvable: ${input.reassureurCode}`); }));
    }
    await Promise.all(checks);
    if (input.type === BordereauType.CESSION_REASSUREUR && !input.reassureurCode) {
      throw new BadRequestException('reassureurCode est requis pour un bordereau de cession réassureur');
    }
  }

  /** Re-derives the totals from the STORED lines and refuses to issue a document that does not foot. */
  private assertConsistent(b: any) {
    const scale = resolveAmountScale();
    try {
      const lines = (b.lines ?? []).map((l: any, i: number) => normaliseLine(b.type, l, scale, i));
      const totals = computeTotals(b.type, lines);
      if (toMillimes(totals.montantTotal) !== toMillimes(b.montantTotal ?? 0) || (totals.soldeDirection ?? null) !== (b.soldeDirection ?? null)) {
        throw new BadRequestException(
          `Total enregistré (${millimesToString(toMillimes(b.montantTotal ?? 0))}) différent du total recalculé (${totals.montantTotal}) — modifiez et enregistrez le bordereau`,
        );
      }
    } catch (err) {
      if (err instanceof BordereauCalcError || err instanceof MoneyError) throw new BadRequestException((err as Error).message);
      throw err;
    }
  }

  /** Status-guarded write: only succeeds if the row is STILL in one of `from` (no lost updates). */
  private async transition(db: Db, id: string, from: BordereauStatut[], data: Prisma.BordereauUpdateManyMutationInput & Record<string, unknown>) {
    const r = await db.bordereau.updateMany({ where: { id, statut: { in: from } }, data: data as any });
    if (r.count === 1) return;
    const current = await db.bordereau.findUnique({ where: { id }, select: { statut: true } });
    if (!current) this.notFound();
    throw new BadRequestException(`Action impossible depuis le statut ${current.statut} (attendu: ${from.join(' ou ')})`);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // read
  // ───────────────────────────────────────────────────────────────────────────

  async findAll(filters: BordereauQueryFilters) {
    const {
      affaireId, type, statut, cedanteId, reassureurCode, search,
      minAmount, maxAmount, overdue, currency, createdByUserId,
      sortBy = 'createdAt', sortOrder = 'desc', page = 1, limit = 20,
    } = filters;
    const take = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const pageNo = Math.max(Number(page) || 1, 1);
    const skip = (pageNo - 1) * take;

    const where: Prisma.BordereauWhereInput = {};
    if (affaireId) where.affaireId = affaireId;
    if (type) where.type = type;
    if (statut) where.statut = statut;
    if (cedanteId) where.cedanteId = cedanteId;
    if (reassureurCode) where.reassureurCode = reassureurCode;
    if (currency) where.currency = currency;
    if (createdByUserId) where.createdByUserId = createdByUserId;
    if (minAmount != null || maxAmount != null) {
      where.montantTotal = {
        ...(minAmount != null && { gte: String(minAmount) }),
        ...(maxAmount != null && { lte: String(maxAmount) }),
      };
    }
    if (overdue === 'true') {
      where.statut = BordereauStatut.EMIS;
      where.dateLimitePaiement = { lt: new Date() };
    }
    if (search) {
      where.OR = [
        { numero: { contains: search, mode: 'insensitive' } },
        { reassureurCode: { contains: search, mode: 'insensitive' } },
        { cedante: { raisonSociale: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.bordereau.findMany({
        where,
        include: {
          affaire: { select: { numero: true, type: true } },
          cedante: { select: { raisonSociale: true } },
          _count: { select: { lines: true, payments: true, documents: true } },
        },
        skip,
        take,
        orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }],
      }),
      this.prisma.bordereau.count({ where }),
    ]);

    const codes = [...new Set(data.map((b) => b.reassureurCode).filter(Boolean))] as string[];
    const reassureurs = codes.length
      ? await this.prisma.reassureur.findMany({ where: { code: { in: codes } }, select: { code: true, raisonSociale: true } })
      : [];
    const reassureurMap = new Map(reassureurs.map((r) => [r.code, r.raisonSociale]));

    return {
      data: data.map((b) =>
        this.withDerived({
          ...b,
          reassureur: b.reassureurCode
            ? { raisonSociale: reassureurMap.get(b.reassureurCode) ?? b.reassureurCode }
            : null,
        }),
      ),
      total,
      page: pageNo,
      limit: take,
    };
  }

  async findOne(id: string) {
    const b = await this.prisma.bordereau.findUnique({
      where: { id },
      include: {
        affaire: {
          include: {
            cedante: true,
            reassureurs: { include: { reassureur: true } },
            facultativeData: { include: { assure: true, guaranteeLines: true } },
            traiteData: { include: { accountRubriques: true } },
          },
        },
        cedante: true,
        situation: { include: { cedante: true } },
        lines: { orderBy: { ordre: 'asc' } },
        payments: { orderBy: { datePaiement: 'desc' } },
        journalEntries: true,
      },
    });
    if (!b) this.notFound();

    const userIds = [b.createdByUserId, b.validatedByUserId].filter(Boolean) as string[];
    const [users, reassureur, supersedes, replacements] = await Promise.all([
      userIds.length
        ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, nom: true, prenom: true, email: true } })
        : Promise.resolve([]),
      b.reassureurCode
        ? this.prisma.reassureur.findFirst({ where: { code: b.reassureurCode }, select: { raisonSociale: true, compteComptable: true } })
        : Promise.resolve(null),
      b.supersedesId
        ? this.prisma.bordereau.findUnique({ where: { id: b.supersedesId }, select: { id: true, numero: true, versionNumber: true } })
        : Promise.resolve(null),
      this.prisma.bordereau.findMany({
        where: { supersedesId: b.id },
        select: { id: true, numero: true, statut: true, versionNumber: true },
        orderBy: { versionNumber: 'asc' },
      }),
    ]);
    const userMap = new Map(users.map((u) => [u.id, u]));

    return this.withDerived({
      ...b,
      reassureur,
      supersedes,
      replacements,
      createdBy: b.createdByUserId ? userMap.get(b.createdByUserId) ?? null : null,
      validatedBy: b.validatedByUserId ? userMap.get(b.validatedByUserId) ?? null : null,
    });
  }

  async findByNumero(numero: string) {
    if (!/^[A-Za-z0-9][A-Za-z0-9-]{2,39}$/.test(numero)) throw new BadRequestException('Numéro invalide');
    const b = await this.prisma.bordereau.findFirst({ where: { numero }, select: { id: true } });
    if (!b) this.notFound();
    return this.findOne(b.id);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // create / update / delete / replace / cancel
  // ───────────────────────────────────────────────────────────────────────────

  /** Shared by create(), generate() and replaceIssued(). The sequence number is consumed in `tx`. */
  private async createInternal(input: CreateInput, userId: string | undefined, tx: Prisma.TransactionClient) {
    this.assertPeriod(input.datePeriodeDebut, input.datePeriodeFin);
    await this.assertReferences(input, tx);

    const currency = input.currency ?? 'TND';
    const prepared = this.prepare(input.type, input.lines ?? [], currency);
    // Numbering restarts every year: BCC-2026-0001 (client decision). Year = year of creation in Tunis time.
    const year = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Tunis', year: 'numeric' }).format(new Date()));
    const numero = await this.sequence.nextYearly(this.sequenceKeyFor(input.type), year, tx);

    return tx.bordereau.create({
      data: {
        numero,
        type: input.type,
        statut: BordereauStatut.BROUILLON,
        versionNumber: input.versionNumber,
        supersedesId: input.supersedesId,
        affaireId: input.affaireId ?? undefined,
        situationId: input.situationId ?? undefined,
        cedanteId: input.cedanteId ?? undefined,
        reassureurCode: input.reassureurCode ?? undefined,
        anneeSurvenance: input.anneeSurvenance ?? undefined,
        datePeriodeDebut: input.datePeriodeDebut ? new Date(input.datePeriodeDebut) : undefined,
        datePeriodeFin: input.datePeriodeFin ? new Date(input.datePeriodeFin) : undefined,
        dateLimitePaiement: input.dateLimitePaiement ? new Date(input.dateLimitePaiement) : undefined,
        currency,
        notes: input.notes ?? undefined,
        montantTotal: prepared.montantTotal,
        montantEnLettres: prepared.montantEnLettres,
        soldeDirection: prepared.soldeDirection as any,
        createdByUserId: userId,
        lines: { create: prepared.lines.map((l, i) => this.lineData(l, i)) },
      },
      include: { lines: true },
    });
  }

  async create(dto: CreateBordereauDto, userId?: string) {
    const b = await this.prisma.$transaction((tx) => this.createInternal(dto, userId, tx));
    await this.logAudit(userId, b.id, 'CREATE', `Bordereau ${b.numero} créé (${b.type})`);
    return b;
  }

  async update(id: string, dto: UpdateBordereauDto, userId?: string) {
    const existing = await this.prisma.bordereau.findUnique({ where: { id }, include: { lines: true } });
    if (!existing) this.notFound();
    if (existing.statut !== BordereauStatut.BROUILLON) {
      throw new BadRequestException('Seul un bordereau BROUILLON peut être modifié');
    }

    const merged: CreateInput = {
      type: existing.type,
      affaireId: dto.affaireId ?? existing.affaireId,
      situationId: dto.situationId ?? existing.situationId,
      cedanteId: dto.cedanteId ?? existing.cedanteId,
      reassureurCode: dto.reassureurCode ?? existing.reassureurCode,
      datePeriodeDebut: dto.datePeriodeDebut ?? existing.datePeriodeDebut,
      datePeriodeFin: dto.datePeriodeFin ?? existing.datePeriodeFin,
    };
    this.assertPeriod(merged.datePeriodeDebut, merged.datePeriodeFin);
    await this.assertReferences(merged);

    const currency = dto.currency ?? existing.currency;
    // Changing the currency (or the lines) re-derives totals and words from the lines that will be stored.
    const linesChanged = dto.lines !== undefined || (dto.currency !== undefined && dto.currency !== existing.currency);
    const prepared = linesChanged ? this.prepare(existing.type, dto.lines ?? existing.lines, currency) : null;

    const b = await this.prisma.$transaction(async (tx) => {
      // Guard INSIDE the transaction: a concurrent submit between the read above and here must win.
      const guard = await tx.bordereau.updateMany({
        where: { id, statut: BordereauStatut.BROUILLON },
        data: {
          affaireId: dto.affaireId,
          situationId: dto.situationId,
          cedanteId: dto.cedanteId,
          reassureurCode: dto.reassureurCode,
          anneeSurvenance: dto.anneeSurvenance,
          datePeriodeDebut: dto.datePeriodeDebut ? new Date(dto.datePeriodeDebut) : undefined,
          datePeriodeFin: dto.datePeriodeFin ? new Date(dto.datePeriodeFin) : undefined,
          dateLimitePaiement: dto.dateLimitePaiement ? new Date(dto.dateLimitePaiement) : undefined,
          currency: dto.currency,
          notes: dto.notes,
          ...(prepared && {
            montantTotal: prepared.montantTotal,
            montantEnLettres: prepared.montantEnLettres,
            soldeDirection: prepared.soldeDirection as any,
          }),
        },
      });
      if (guard.count !== 1) throw new ConflictException('Le bordereau a changé de statut pendant la modification');
      if (prepared) {
        await tx.bordereauLine.deleteMany({ where: { bordereauId: id } });
        await tx.bordereauLine.createMany({
          data: prepared.lines.map((l, i) => ({ ...(this.lineData(l, i) as object), bordereauId: id })) as any,
        });
      }
      return tx.bordereau.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { ordre: 'asc' } } } });
    });

    await this.logAudit(userId, id, 'UPDATE', 'Bordereau modifié');
    return b;
  }

  async remove(id: string, userId?: string) {
    const b = await this.prisma.bordereau.findUnique({
      where: { id },
      select: { id: true, numero: true, statut: true, _count: { select: { journalEntries: true } } },
    });
    if (!b) this.notFound();
    if (b.statut !== BordereauStatut.BROUILLON) {
      throw new BadRequestException('Seul un bordereau BROUILLON peut être supprimé — annulez-le sinon');
    }
    if (b._count.journalEntries > 0) {
      throw new ForbiddenException('Ce bordereau a des écritures comptables liées et ne peut pas être supprimé');
    }

    const orphanFiles: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      const links = await tx.documentLink.findMany({ where: { bordereauId: id }, select: { id: true, documentId: true } });
      for (const l of links) orphanFiles.push(...(await this.dropLink(tx, l.id)));
      await tx.bordereauLine.deleteMany({ where: { bordereauId: id } });
      const del = await tx.bordereau.deleteMany({ where: { id, statut: BordereauStatut.BROUILLON } });
      if (del.count !== 1) throw new ConflictException('Le bordereau a changé de statut pendant la suppression');
    });
    await Promise.all(orphanFiles.map((f) => this.storage.deleteFile(f).catch((e) => this.logger.warn(`orphan cleanup: ${e.message}`))));

    await this.logAudit(userId, id, 'DELETE', `Bordereau ${b.numero} supprimé`);
    return { deleted: true };
  }

  /**
   * "Annule et remplace" (client scan): cancels the issued document and opens a new BROUILLON
   * (next number, version+1, supersedesId) with the same lines. The original is kept, marked ANNULE.
   */
  async replaceIssued(id: string, dto: ReplaceBordereauDto, userId?: string) {
    const original = await this.prisma.bordereau.findUnique({
      where: { id },
      include: { lines: { orderBy: { ordre: 'asc' } } },
    });
    if (!original) this.notFound();
    this.assertCancellable(original, 'remplacé');

    const hasFacultativeAccounting =
      original.type === BordereauType.CESSION_CEDANTE && Boolean(original.affaireId);

    const result = await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, id, [BordereauStatut.VALIDE, BordereauStatut.EMIS], {
        statut: BordereauStatut.ANNULE,
        annulledAt: new Date(),
        annulledByUserId: userId,
      });
      const created = await this.createInternal(
        {
          type: original.type,
          affaireId: original.affaireId,
          situationId: original.situationId,
          cedanteId: original.cedanteId,
          reassureurCode: original.reassureurCode,
          anneeSurvenance: original.anneeSurvenance,
          datePeriodeDebut: original.datePeriodeDebut,
          datePeriodeFin: original.datePeriodeFin,
          dateLimitePaiement: original.dateLimitePaiement,
          currency: original.currency,
          notes: original.notes,
          lines: original.lines,
          versionNumber: original.versionNumber + 1,
          supersedesId: original.id,
        },
        userId,
        tx,
      );
      let generateMissingEntry = false;
      if (hasFacultativeAccounting) {
        const accounting = await this.accounting.reconcileFacultativeBordereauReplacement(
          {
            affaireId: original.affaireId!,
            originalBordereauId: id,
            replacementBordereauId: created.id,
            nextNumero: () => this.sequence.next('JOURNAL_ENTRY', tx),
          },
          tx,
        );
        generateMissingEntry = accounting.generateMissingEntry;
      }
      await this.logAudit(userId, id, 'REPLACE', `Annulé et remplacé par ${created.numero} — motif : ${dto.reason}`, tx, true);
      return { created, generateMissingEntry };
    });
    if (result.generateMissingEntry && original.affaireId) {
      await this.accounting.generateForFacultativeAffaire(original.affaireId, result.created.id);
    }
    await this.logAudit(userId, result.created.id, 'CREATE', `Remplace ${original.numero} (v${result.created.versionNumber})`);
    return result.created;
  }

  /** Cancels an issued/validated bordereau WITHOUT replacement. */
  async cancel(id: string, dto: CancelBordereauDto, userId?: string) {
    const original = await this.prisma.bordereau.findUnique({ where: { id } });
    if (!original) this.notFound();
    this.assertCancellable(original, 'annulé');
    await this.assertNoPostedAccounting(original);
    await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, id, [BordereauStatut.VALIDE, BordereauStatut.EMIS], {
        statut: BordereauStatut.ANNULE,
        annulledAt: new Date(),
        annulledByUserId: userId,
      });
      await this.logAudit(userId, id, 'CANCEL', `Bordereau ${original.numero} annulé — motif : ${dto.reason}`, tx, true);
    });
    return this.findOne(id);
  }

  /**
   * Cancelling without replacement does not reverse posted accounting: those entries are linked to the
   * AFFAIRE, so they must be reversed explicitly in Comptabilité. Replacements use the dedicated
   * transactional reversal/replacement flow in AccountingEngineService.
   */
  private async assertNoPostedAccounting(b: { type: BordereauType; affaireId: string | null }) {
    if (b.type !== BordereauType.CESSION_CEDANTE || !b.affaireId) return;
    const posted = await this.prisma.journalEntry.findFirst({
      where: { affaireId: b.affaireId, type: 'PASSATION_CA_FACULTATIVE' as any, statut: { not: 'BROUILLON' as any } },
      select: { numero: true },
    });
    if (posted) {
      throw new BadRequestException(
        `L'écriture comptable ${posted.numero} est déjà validée : extournez-la dans Comptabilité avant d'annuler ce bordereau`,
      );
    }
  }

  private assertCancellable(b: { statut: BordereauStatut; montantRegle: unknown }, verb: string) {
    if (b.statut === BordereauStatut.ANNULE) throw new BadRequestException('Ce bordereau est déjà annulé');
    if (b.statut !== BordereauStatut.VALIDE && b.statut !== BordereauStatut.EMIS) {
      throw new BadRequestException(
        b.statut === BordereauStatut.ACQUITTE || b.statut === BordereauStatut.ARCHIVE
          ? `Un bordereau ${b.statut} ne peut pas être ${verb} — établissez une note de crédit`
          : 'Seul un bordereau validé ou émis peut être annulé ou remplacé',
      );
    }
    if (toMillimes(b.montantRegle as MoneyInput) > 0n) {
      throw new BadRequestException(`Des paiements sont enregistrés : le bordereau ne peut pas être ${verb}`);
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // generation (from placements / claims)
  // ───────────────────────────────────────────────────────────────────────────

  async generate(dto: GenerateBordereauDto, userId?: string) {
    if (dto.type === BordereauType.SINISTRE_FACULTATIVE && dto.cedanteId) {
      if (dto.affaireId) throw new BadRequestException('Fournissez affaireId ou cedanteId, pas les deux');
      return this.generateClaims(dto, userId, { cedanteId: dto.cedanteId });
    }
    if (!dto.affaireId) throw new BadRequestException('affaireId est requis pour ce type de génération');
    this.assertPeriod(dto.datePeriodeDebut, dto.datePeriodeFin);

    const affaire = await this.prisma.affaire.findUnique({
      where: { id: dto.affaireId },
      include: {
        cedante: true,
        facultativeData: {
          include: {
            guaranteeLines: true,
            assure: true,
            nonProportionalLines: {
              orderBy: { ordre: 'asc' },
              include: { placements: { include: { reassureur: true, installments: { orderBy: { numeroTranche: 'asc' } } } } },
            },
          },
        },
        traiteData: {
          include: {
            accountRubriques: true,
            nonProportionalLines: {
              orderBy: { ordre: 'asc' },
              include: { placements: { include: { reassureur: true, installments: { orderBy: { numeroTranche: 'asc' } } } } },
            },
          },
        },
        reassureurs: { include: { reassureur: true } },
      },
    });
    if (!affaire) throw new NotFoundException('Affaire introuvable');
    if (affaire.statut !== 'PLACEMENT_REALISE') {
      throw new BadRequestException("L'affaire doit être placée pour générer un bordereau");
    }

    if (dto.type === BordereauType.SINISTRE_FACULTATIVE) {
      return this.generateClaims(dto, userId, { affaireId: affaire.id });
    }

    const xolInvoice =
      dto.type === BordereauType.FACTURE_DEPOT_PRIME ||
      dto.type === BordereauType.FACTURE_PRIME_REASSURANCE_DEPOT;
    if (
      !xolInvoice &&
      dto.type !== BordereauType.CESSION_CEDANTE &&
      dto.type !== BordereauType.CESSION_REASSUREUR
    ) {
      throw new BadRequestException(
        `La génération automatique n'est pas implémentée pour le type ${dto.type}. Créez-le manuellement via POST /bordereaux.`,
      );
    }

    const base = {
      affaireId: affaire.id,
      currency: affaire.currency,
      datePeriodeDebut: dto.datePeriodeDebut,
      datePeriodeFin: dto.datePeriodeFin,
      dateLimitePaiement: dto.dateLimitePaiement,
    };

    let inputs: CreateInput[];
    if (dto.type === BordereauType.CESSION_CEDANTE) {
      inputs = [{ ...base, type: dto.type, cedanteId: affaire.cedanteId, lines: this.buildCedanteLines(affaire) }];
    } else if (xolInvoice) {
      const placements = [
        ...(affaire.facultativeData?.nonProportionalLines ?? []),
        ...(affaire.traiteData?.nonProportionalLines ?? []),
      ].flatMap((line: any) => line.placements ?? []);
      const selectedByReinsurer = new Map<string, any>();
      for (const placement of placements) {
        if (!selectedByReinsurer.has(placement.reassureurId)) {
          selectedByReinsurer.set(placement.reassureurId, placement);
        }
      }
      const selected = [...selectedByReinsurer.values()].filter(
        (placement) => !dto.reassureurId || placement.reassureurId === dto.reassureurId,
      );
      if (selected.length === 0) throw new BadRequestException('Aucun réassureur placé correspondant');
      inputs = selected.map((placement: any) => ({
        ...base,
        type: dto.type,
        cedanteId: affaire.cedanteId,
        reassureurCode: placement.reassureur.code,
        lines: this.buildXolInvoiceLines(affaire, placement.reassureurId),
      }));
    } else {
      const targets = dto.reassureurId
        ? affaire.reassureurs.filter((r: any) => r.reassureurId === dto.reassureurId)
        : affaire.reassureurs;
      if (targets.length === 0) throw new BadRequestException('Aucun réassureur placé correspondant');
      inputs = targets.map((r: any) => ({
        ...base,
        type: dto.type,
        reassureurCode: r.reassureur.code,
        lines: this.buildReassureurLines(affaire, r),
      }));
    }

    // One cession per (affaire, type, reinsurer): generating twice would duplicate the document AND
    // the accounting entries posted below.
    for (const input of inputs) {
      const dup = await this.prisma.bordereau.findFirst({
        where: {
          affaireId: affaire.id,
          type: input.type,
          reassureurCode: input.reassureurCode ?? null,
          statut: { not: BordereauStatut.ANNULE },
        },
        select: { numero: true },
      });
      if (dup) {
        throw new ConflictException(
          `Un bordereau ${input.type} existe déjà pour cette affaire (${dup.numero}). Annulez-le (annule et remplace) avant d'en générer un nouveau.`,
        );
      }
    }

    // All-or-nothing, so a failure on the 3rd reinsurer doesn't leave two orphans behind.
    const results = await this.prisma.$transaction(
      async (tx) => {
        const created = [];
        for (const input of inputs) created.push(await this.createInternal(input, userId, tx));
        return created;
      },
      { timeout: 30_000 },
    );
    for (const b of results) await this.logAudit(userId, b.id, 'CREATE', `Bordereau ${b.numero} généré (${b.type})`);

    if (dto.type === BordereauType.CESSION_CEDANTE) {
      // Posted AFTER the documents are committed. A failure is logged (not thrown): the bordereau
      // exists and the accounting step can be replayed; throwing here would hide the created document.
      try {
        // The engine is idempotent per affaire and throws a Conflict if the passation entry already
        // exists (e.g. after a draft was deleted/replaced): that is not a failure, skip it quietly.
        const already = await this.prisma.journalEntry.findFirst({
          where: { type: 'PASSATION_CA_FACULTATIVE' as any, affaireId: affaire.id },
          select: { numero: true },
        });
        if (already) this.logger.log(`Passation entry ${already.numero} already exists for affaire ${affaire.numero}`);
        else await this.accounting.generateForFacultativeAffaire(affaire.id, results[0].id);
      } catch (err: any) {
        this.logger.error(`Accounting generation failed for affaire ${affaire.id}: ${err.message}`);
        await this.logAudit(userId, results[0].id, 'ACCOUNTING_FAILED', `Écritures non générées : ${err.message}`);
      }
    }
    return results;
  }

  private async generateClaims(
    dto: GenerateBordereauDto,
    userId: string | undefined,
    scope: { affaireId: string } | { cedanteId: string },
  ) {
    let affaireIds: string[];
    let cedanteId: string | undefined;
    if ('cedanteId' in scope) {
      const cedante = await this.prisma.cedante.findUnique({ where: { id: scope.cedanteId }, select: { id: true } });
      if (!cedante) throw new NotFoundException('Cédante introuvable');
      cedanteId = cedante.id;
      const affaires = await this.prisma.affaire.findMany({
        where: { cedanteId: cedante.id, type: 'FACULTATIVE', statut: 'PLACEMENT_REALISE' },
        select: { id: true },
      });
      if (affaires.length === 0) throw new BadRequestException('Aucune affaire facultative placée pour cette cédante');
      affaireIds = affaires.map((a) => a.id);
    } else {
      affaireIds = [scope.affaireId];
    }
    this.assertPeriod(dto.datePeriodeDebut, dto.datePeriodeFin);

    const sinistres = await this.prisma.sinistre.findMany({
      where: { affaireId: { in: affaireIds }, statut: { in: [...CLAIM_STATUSES] as any } },
      include: {
        affaire: { include: { facultativeData: { include: { assure: true } } } },
        participations: true,
        payments: { include: { participations: true } },
      },
    });

    const from = dto.datePeriodeDebut ? new Date(dto.datePeriodeDebut) : undefined;
    const to = dto.datePeriodeFin ? endOfDay(dto.datePeriodeFin) : undefined;
    const groups = new Map<string, { reassureurCode: string; year: number; currency: string; affaireId: string | null; lines: any[] }>();

    for (const sinistre of sinistres) {
      for (const payment of sinistre.payments) {
        if (from && payment.datePaiement < from) continue;
        if (to && payment.datePaiement > to) continue;
        const parts: Array<{ reassureurCode: string; partPct: unknown; montantPart: unknown }> = payment.participations.length
          ? payment.participations
          : sinistre.participations.map((p) => ({
              reassureurCode: p.reassureurCode,
              partPct: p.partPct,
              // exact: montant100 × part% (4-dec rate), half-away rounding
              montantPart: millimesToString(percentOf(toMillimes(payment.montant100), p.partPct as MoneyInput)),
            }));
        const year = sinistre.dateSurvenance.getFullYear();
        const currency = sinistre.affaire.currency;
        const ref = sinistre.numeroSinistreCedante ?? sinistre.numero;
        for (const part of parts) {
          const key = `${part.reassureurCode}:${year}:${currency}`;
          const group = groups.get(key) ?? {
            reassureurCode: part.reassureurCode, year, currency, affaireId: 'affaireId' in scope ? scope.affaireId : null, lines: [],
          };
          group.lines.push({
            libelle: `Sinistre ${ref}`,
            numeroSinistre: ref,
            assure: sinistre.affaire.facultativeData?.assure?.raisonSociale,
            branche: sinistre.affaire.facultativeData?.branche,
            couverture: sinistre.affaire.facultativeData?.garantie,
            periodeDebut: payment.datePaiement,
            periodeFin: payment.datePaiement,
            dateSinistre: sinistre.dateSurvenance,
            montantPaye100: payment.montant100,
            partPct: part.partPct,
            montantPart: part.montantPart, // normaliseLine → sinistresPayes = montantPart
            ordre: group.lines.length + 1,
          });
          groups.set(key, group);
        }
      }
    }
    if (groups.size === 0) throw new BadRequestException('Aucun paiement de sinistre dans la période sélectionnée');

    // Overlap guard: without a payment↔bordereau link in the schema, the same claim payment could be
    // billed twice by two overlapping generations. Refuse overlapping periods for the same reinsurer/year.
    if (from && to) {
      for (const g of groups.values()) {
        const overlap = await this.prisma.bordereau.findFirst({
          where: {
            type: BordereauType.SINISTRE_FACULTATIVE,
            statut: { not: BordereauStatut.ANNULE },
            reassureurCode: g.reassureurCode,
            anneeSurvenance: g.year,
            currency: g.currency,
            ...(cedanteId ? { cedanteId } : { affaireId: g.affaireId! }),
            datePeriodeDebut: { lte: to },
            datePeriodeFin: { gte: from },
          },
          select: { numero: true },
        });
        if (overlap) {
          throw new ConflictException(
            `La période chevauche le bordereau sinistre ${overlap.numero} (${g.reassureurCode}, ${g.year}) : risque de double facturation`,
          );
        }
      }
    }

    const results = await this.prisma.$transaction(
      async (tx) => {
        const created = [];
        for (const g of groups.values()) {
          created.push(
            await this.createInternal(
              {
                type: BordereauType.SINISTRE_FACULTATIVE,
                affaireId: g.affaireId,
                cedanteId: cedanteId ?? undefined,
                reassureurCode: g.reassureurCode,
                anneeSurvenance: g.year,
                datePeriodeDebut: dto.datePeriodeDebut,
                datePeriodeFin: dto.datePeriodeFin,
                dateLimitePaiement: dto.dateLimitePaiement,
                currency: g.currency,
                lines: g.lines,
              },
              userId,
              tx,
            ),
          );
        }
        return created;
      },
      { timeout: 30_000 },
    );
    for (const b of results) await this.logAudit(userId, b.id, 'CREATE', `Bordereau ${b.numero} généré (${b.type})`);
    return results;
  }

  private sumField(items: any[], field: string): bigint {
    return sumMillimes(items.map((r) => (has(r[field]) ? toMillimes(r[field]) : 0n)));
  }

  private buildCedanteLines(affaire: any): any[] {
    if (affaire.facultativeData) {
      const fac = affaire.facultativeData;
      const rs: any[] = affaire.reassureurs;
      const linePrime = this.sumField(rs, 'primeBrute');
      const lineComm = this.sumField(rs, 'commissionCedante');
      const lineCourtage = this.sumField(rs, 'commissionArs');
      const primeBrute = linePrime > 0n ? linePrime : toMillimes(fac.primeCedee ?? 0);
      const commissionCedante = lineComm > 0n ? lineComm : toMillimes(fac.commissionCedante ?? 0);
      const partPct = rs.reduce((s, r) => s + (has(r.partPct) ? toScaled(r.partPct, 4) : 0n), 0n);
      const capitaux = fac.guaranteeLines.length ? this.sumField(fac.guaranteeLines, 'capitauxAssures100') : undefined;
      return [
        {
          libelle: `${affaire.numero} — ${fac.garantie ?? 'Toutes garanties'}`,
          partPct: `${partPct / 10_000n}.${(partPct % 10_000n).toString().padStart(4, '0')}`,
          prime100: has(fac.prime100Pct) ? fac.prime100Pct : undefined,
          tauxCession: has(fac.tauxCession) ? fac.tauxCession : undefined,
          primeBrute: millimesToString(primeBrute),
          commissionCedante: millimesToString(commissionCedante),
          commissionCourtage: millimesToString(lineCourtage),
          // primeNette derived by normaliseLine: A − © (ARS brokerage is NOT deducted from the cédante)
          couverture: fac.garantie ?? undefined,
          periodeDebut: fac.dateEffet,
          periodeFin: fac.dateEcheance,
          capitaux100: capitaux !== undefined ? millimesToString(capitaux) : undefined,
          ordre: 1,
        },
      ];
    }
    if (affaire.traiteData) {
      const rubriques: any[] = affaire.traiteData.accountRubriques;
      if (rubriques.length === 0) return [];
      // Exact split of PMD over the rubriques: the remainder (in millimes) goes to the first lines,
      // so Σ lines == PMD to the millime (3 × 333.333 would have lost 0.001).
      const pmd = toMillimes(affaire.traiteData.pmd ?? 0);
      const n = BigInt(rubriques.length);
      const baseShare = pmd / n;
      const remainder = pmd % n;
      return rubriques.map((rub, i) => {
        const share = baseShare + (BigInt(i) < remainder ? 1n : 0n);
        return {
          libelle: rub.rubrique,
          couverture: rub.compteReference,
          primeBrute: millimesToString(share),
          commissionCedante: '0.000',
          ordre: i + 1,
        };
      });
    }
    return [];
  }

  private buildReassureurLines(affaire: any, rp: any): any[] {
    if (affaire.facultativeData) {
      const fac = affaire.facultativeData;
      const brute = toMillimes(rp.primeBrute ?? 0);
      const comm = toMillimes(rp.commissionCedante ?? 0);
      const courtage = toMillimes(rp.commissionArs ?? 0);
      const capitaux = fac.guaranteeLines.length ? this.sumField(fac.guaranteeLines, 'capitauxAssures100') : undefined;
      const derivedNet = brute - comm - courtage;
      if (has(rp.primeNetteReassureur) && toMillimes(rp.primeNetteReassureur) !== derivedNet) {
        this.logger.warn(
          `Placement ${affaire.numero}/${rp.reassureur.code}: primeNetteReassureur (${rp.primeNetteReassureur}) ≠ brute − © − Z (${millimesToString(derivedNet)}); the derived value is used.`,
        );
      }
      return [
        {
          libelle: `Part ${rp.reassureur.code} (${rp.partPct}%)`,
          partPct: rp.partPct,
          primeBrute: millimesToString(brute),
          commissionCedante: millimesToString(comm),
          commissionCourtage: millimesToString(courtage),
          capitaux100: capitaux !== undefined ? millimesToString(capitaux) : undefined,
          couverture: fac.garantie ?? undefined,
          periodeDebut: fac.dateEffet,
          periodeFin: fac.dateEcheance,
          prime100: rp.prime100Pct ?? fac.prime100Pct,
          ordre: 1,
        },
      ];
    }
    const part = percentOf(toMillimes(affaire.traiteData?.pmd ?? 0), rp.partPct ?? 0);
    return [
      {
        libelle: `Part traité ${rp.reassureur.code} (${rp.partPct}%)`,
        partPct: rp.partPct,
        primeBrute: millimesToString(part),
        ordre: 1,
      },
    ];
  }

  private buildXolInvoiceLines(affaire: any, reassureurId: string): any[] {
    const nonProportionalLines = [
      ...(affaire.facultativeData?.nonProportionalLines ?? []),
      ...(affaire.traiteData?.nonProportionalLines ?? []),
    ];
    let order = 0;
    const lines: any[] = nonProportionalLines.flatMap((line: any) => {
      const placement = line.placements.find((item: any) => item.reassureurId === reassureurId);
      if (!placement) return [];
      if (toMillimes(line.pmd ?? 0) <= 0n) {
        throw new BadRequestException(`La ligne XOL ${line.ordre} doit avoir un PMD positif`);
      }
      if (!placement.installments?.length) {
        throw new BadRequestException(
          `La ligne XOL ${line.ordre} n'a pas de calendrier de tranches pour le réassureur ${placement.reassureur.code}`,
        );
      }
      return [{
        libelle: `${affaire.numero} — XOL ${line.ordre}`,
        priorite: line.priorite,
        portee: line.portee,
        prime100: line.primeAnnuelle,
        partPct: placement.partPct,
        primeBrute: placement.primePourOrdre,
        commissionCedante: placement.commissionCedante,
        commissionCourtage: placement.commissionArs,
        primeNette: placement.primeNette,
        periodeDebut: affaire.facultativeData?.dateEffet ?? affaire.traiteData?.dateEffet,
        periodeFin: affaire.facultativeData?.dateEcheance ?? affaire.traiteData?.dateEcheance,
        installments: placement.installments.map((installment: any) => ({
          numeroTranche: installment.numeroTranche,
          dateEcheance: installment.dateEcheance,
          primeBrute: installment.primeBrute,
          commissionCedante: installment.commissionCedante,
          commissionCourtage: installment.commissionArs,
          primeNette: installment.primeNette,
        })),
        ordre: ++order,
      }];
    });
    if (lines.length === 0) {
      throw new BadRequestException('Aucune ligne non proportionnelle placée pour le réassureur sélectionné');
    }
    const sum = (field: 'prime100' | 'primeBrute' | 'commissionCedante' | 'commissionCourtage' | 'primeNette') =>
      millimesToString(sumMillimes(lines.map((line) => toMillimes(line[field] ?? 0))));
    lines.push({
      libelle: `TOTAL GLOBAL — ${lines.length} couche(s)`,
      isGlobal: true,
      prime100: sum('prime100'),
      primeBrute: sum('primeBrute'),
      commissionCedante: sum('commissionCedante'),
      commissionCourtage: sum('commissionCourtage'),
      primeNette: sum('primeNette'),
      periodeDebut: affaire.facultativeData?.dateEffet ?? affaire.traiteData?.dateEffet,
      periodeFin: affaire.facultativeData?.dateEcheance ?? affaire.traiteData?.dateEcheance,
      ordre: ++order,
    });
    return lines;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // workflow
  // ───────────────────────────────────────────────────────────────────────────

  async submitForValidation(id: string, userId?: string) {
    const b = await this.prisma.bordereau.findUnique({ where: { id }, include: { lines: true } });
    if (!b) this.notFound();
    if (b.statut !== BordereauStatut.BROUILLON) {
      throw new BadRequestException(`Action impossible depuis le statut ${b.statut} (attendu: BROUILLON)`);
    }
    if (b.lines.length === 0) throw new BadRequestException('Impossible de soumettre un bordereau sans lignes');
    this.assertConsistent(b);

    await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, id, [BordereauStatut.BROUILLON], { statut: BordereauStatut.EN_VALIDATION });
      await this.logAudit(userId, id, 'SUBMIT_VALIDATION', 'Soumis pour validation', tx, true);
    });
    return this.prisma.bordereau.findUniqueOrThrow({ where: { id } });
  }

  async validate(id: string, userId?: string) {
    const current = await this.prisma.bordereau.findUnique({ where: { id }, select: { createdByUserId: true } });
    if (!current) this.notFound();
    // Optional maker-checker (BORDEREAU_FOUR_EYES=true): the validator must not be the author.
    if (process.env.BORDEREAU_FOUR_EYES === 'true' && userId && current.createdByUserId === userId) {
      throw new ForbiddenException("Le validateur doit être différent de l'auteur du bordereau");
    }
    await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, id, [BordereauStatut.EN_VALIDATION], {
        statut: BordereauStatut.VALIDE,
        dateValidation: new Date(),
        validatedByUserId: userId,
        rejectionReason: null,
      });
      await this.logAudit(userId, id, 'VALIDATE', 'Bordereau validé', tx, true);
    });
    return this.prisma.bordereau.findUniqueOrThrow({ where: { id } });
  }

  async reject(id: string, dto: RejectBordereauDto, userId?: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, id, [BordereauStatut.EN_VALIDATION], {
        statut: BordereauStatut.BROUILLON,
        rejectionReason: dto.reason,
      });
      await this.logAudit(userId, id, 'REJECT', dto.reason, tx, true);
    });
    return this.prisma.bordereau.findUniqueOrThrow({ where: { id } });
  }

  /**
   * VALIDE → EMIS. The PDF is rendered ONCE here with the fixed emission date and stored as the
   * immutable "issued" snapshot (Document BORDEREAU_EMIS); every later download serves that file.
   */
  async send(id: string, dto: SendBordereauDto, userId?: string) {
    const b = await this.findOne(id);
    if (b.statut !== BordereauStatut.VALIDE) {
      throw new BadRequestException(`Action impossible depuis le statut ${b.statut} (attendu: VALIDE)`);
    }
    this.assertConsistent(b);

    const now = new Date();
    const dateLimitePaiement = b.dateLimitePaiement ?? new Date(now.getTime() + DEFAULT_PAYMENT_TERM_DAYS * DAY_MS);
    const pdf = await this.renderPdf({ ...b, statut: BordereauStatut.EMIS, dateEnvoi: now, dateLimitePaiement }, now);
    const stored = await this.storage.saveFile(pdf, `${b.numero}.pdf`, DOCUMENTS_DIR);

    let updated: any;
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        await this.transition(tx, id, [BordereauStatut.VALIDE], {
          statut: BordereauStatut.EMIS,
          dateEnvoi: now,
          dateLimitePaiement,
          recipients: dto.recipients,
        });
        await tx.document.create({
          data: {
            nom: `${b.numero}.pdf`,
            originalName: `${b.numero}.pdf`,
            mimeType: 'application/pdf',
            sizeBytes: pdf.length,
            filePath: stored.filePath,
            documentType: ISSUED_DOCUMENT_TYPE,
            statut: DocumentStatut.RECU,
            uploadedById: userId,
            links: { create: { entityType: 'BORDEREAU', bordereauId: id } },
          },
        });
        await this.logAudit(userId, id, 'SEND', `Émis et envoyé à ${dto.recipients.join(', ')}`, tx, true);
        return tx.bordereau.findUniqueOrThrow({ where: { id } });
      });
    } catch (err) {
      await this.storage.deleteFile(stored.filePath).catch(() => undefined);
      throw err;
    }

    // The status flip is committed; an SMTP failure must not look like "not issued".
    let emailSent = true;
    try {
      emailSent = await this.email.send(
        dto.recipients,
        `ARS Tunisie — Bordereau ${updated.numero}`,
        `<p>Veuillez trouver ci-joint le bordereau ${escapeHtml(updated.numero)}.</p>`,
        [{ filename: `${updated.numero}.pdf`, content: pdf, contentType: 'application/pdf' }],
      );
      if (!emailSent) await this.logAudit(userId, id, 'SEND_EMAIL_FAILED', "Le serveur SMTP n'a pas accepté l'email");
    } catch (err: any) {
      emailSent = false;
      this.logger.error(`Email for bordereau ${updated.numero} failed: ${err.message}`);
      await this.logAudit(userId, id, 'SEND_EMAIL_FAILED', `Échec d'envoi de l'email : ${err.message}`);
    }
    return { ...this.withDerived(updated), emailSent };
  }

  async sendReminder(id: string, userId?: string) {
    const b = await this.prisma.bordereau.findUnique({ where: { id } });
    if (!b) this.notFound();
    if (b.statut !== BordereauStatut.EMIS) {
      throw new BadRequestException(`Action impossible depuis le statut ${b.statut} (attendu: EMIS)`);
    }
    if (!b.recipients?.length) throw new BadRequestException('Aucun destinataire enregistré pour ce bordereau');

    const recent = await this.prisma.auditLog.findFirst({
      where: {
        entityType: 'Bordereau',
        entityId: id,
        action: 'SEND_REMINDER',
        createdAt: { gte: new Date(Date.now() - REMINDER_COOLDOWN_MS) },
      },
      select: { id: true },
    });
    if (recent) throw new BadRequestException('Un rappel vient déjà d’être envoyé — réessayez dans quelques minutes');

    const sent = await this.email.send(
      b.recipients,
      `RAPPEL — ARS Tunisie — Bordereau ${b.numero}`,
      `<p>Rappel : le paiement du bordereau ${escapeHtml(b.numero)} est en attente.</p>`,
    );
    if (!sent) throw new ServiceUnavailableException("L'email de rappel n'a pas pu être envoyé");
    await this.logAudit(userId, id, 'SEND_REMINDER', `Rappel envoyé à ${b.recipients.join(', ')}`);
    return { sent: true };
  }

  /**
   * Records a payment. Exact arithmetic; the balance update is a compare-and-swap on `montantRegle`
   * (two simultaneous payments can no longer both read the same balance and overwrite each other).
   * A payment larger than the outstanding balance is refused.
   */
  async pay(id: string, dto: PayBordereauDto, userId?: string) {
    const paidAt = new Date(dto.datePaiement);
    if (paidAt.getTime() > Date.now() + DAY_MS) throw new BadRequestException('La date de paiement ne peut pas être dans le futur');

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const result = await this.prisma.$transaction(async (tx) => {
          const b = await tx.bordereau.findUnique({ where: { id } });
          if (!b) this.notFound();
          if (b.statut !== BordereauStatut.EMIS) {
            throw new BadRequestException(`Action impossible depuis le statut ${b.statut} (attendu: EMIS)`);
          }
          const total = toMillimes(b.montantTotal ?? 0);
          const settled = toMillimes(b.montantRegle ?? 0);
          const amount = toMillimes(dto.montant);
          if (amount <= 0n) throw new BadRequestException('Le montant doit être positif');
          const outstanding = total - settled;
          if (amount > outstanding) {
            throw new BadRequestException(`Le paiement (${millimesToString(amount)}) dépasse le solde restant (${millimesToString(outstanding)})`);
          }
          const newSettled = settled + amount;
          const closes = newSettled === total;

          const cas = await tx.bordereau.updateMany({
            where: { id, statut: BordereauStatut.EMIS, montantRegle: b.montantRegle },
            data: { montantRegle: millimesToString(newSettled), ...(closes && { statut: BordereauStatut.ACQUITTE }) },
          });
          if (cas.count !== 1) throw new ConflictException('Bordereau modifié simultanément — réessayez');

          const payment = await tx.bordereauPayment.create({
            data: {
              bordereauId: id,
              montant: millimesToString(amount),
              modePaiement: dto.modePaiement,
              datePaiement: paidAt,
              referenceBancaire: dto.referenceBancaire,
              notes: dto.notes,
              recordedByUserId: userId,
            },
          });
          await this.logAudit(
            userId, id, 'PAYMENT',
            `Paiement de ${millimesToString(amount)} ${b.currency} enregistré${closes ? ' — bordereau acquitté' : ''}`,
            tx, true,
          );
          const bordereau = await tx.bordereau.findUniqueOrThrow({ where: { id } });
          return { payment, bordereau: this.withDerived(bordereau) };
        });
        return result;
      } catch (err) {
        if (err instanceof ConflictException && attempt < 2) continue; // lost the race: re-read and retry
        throw err;
      }
    }
    throw new ConflictException('Bordereau modifié simultanément — réessayez');
  }

  async archive(id: string, userId?: string) {
    await this.prisma.$transaction(async (tx) => {
      const signedCount = await tx.documentLink.count({
        where: {
          bordereauId: id,
          document: { documentType: 'bordereau_signe', statut: { not: DocumentStatut.REJETE } },
        },
      });
      if (signedCount === 0) {
        throw new BadRequestException('Ajoutez le bordereau contresigné dans les documents GED avant archivage');
      }
      await this.transition(tx, id, [BordereauStatut.ACQUITTE], { statut: BordereauStatut.ARCHIVE });
      await this.logAudit(userId, id, 'ARCHIVE', 'Bordereau archivé', tx, true);
    });
    return this.prisma.bordereau.findUniqueOrThrow({ where: { id } });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // bulk
  // ───────────────────────────────────────────────────────────────────────────

  private async bulk<T>(ids: string[], fn: (id: string) => Promise<T>) {
    const success: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];
    for (const id of [...new Set(ids)]) {
      try {
        await fn(id);
        success.push(id);
      } catch (err: any) {
        failed.push({ id, error: err?.message ?? 'Erreur inconnue' });
      }
    }
    return { success, failed };
  }

  bulkValidate(ids: string[], userId?: string) {
    return this.bulk(ids, (id) => this.validate(id, userId));
  }

  bulkArchive(ids: string[], userId?: string) {
    return this.bulk(ids, (id) => this.archive(id, userId));
  }

  bulkSend(ids: string[], recipients: string[], userId?: string) {
    return this.bulk(ids, (id) => this.send(id, { recipients }, userId));
  }

  async bulkGeneratePdf(ids: string[]) {
    const success: Array<{ id: string; fileName: string }> = [];
    const failed: Array<{ id: string; error: string }> = [];
    for (const id of [...new Set(ids)]) {
      try {
        const { buffer, fileName } = await this.getPdf(id);
        const stored = await this.storage.saveFile(buffer, fileName, 'bordereaux-pdf');
        success.push({ id, fileName: stored.fileName });
      } catch (err: any) {
        failed.push({ id, error: err?.message ?? 'Erreur inconnue' });
      }
    }
    return { success, failed };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // PDF
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Quality-form reference printed on the document (F/PR24/xxx). Fixed per bordereau type (client
   * confirmed) but the values are in none of the source documents we have: configure them with
   * BORDEREAU_FORM_REFS='{"CESSION_REASSUREUR":"F/PR24/0xx — V2", ...}'. Unset → nothing printed.
   */
  private formReference(type: string): string | null {
    try {
      const map = JSON.parse(process.env.BORDEREAU_FORM_REFS ?? '{}');
      const v = map?.[type];
      return typeof v === 'string' && v.length <= 60 ? v : null;
    } catch {
      return null;
    }
  }

  private async renderPdf(b: any, now: Date): Promise<Buffer> {
    const scale = resolveAmountScale();
    const company = await this.prisma.companyProfile.findFirst();
    const template = resolveTemplate(b.type as BordereauType);
    const bordereau = { ...buildBordereauViewModel(b, { scale, now }), formRef: this.formReference(b.type) };
    // The client's cession scan is a landscape layout (text rotated on a portrait sheet) → landscape.
    const landscape = template === 'bordereau-traite' || template === 'bordereau-cession';
    return this.pdfGenerator.generate(
      template,
      { bordereau, company, title: TYPE_TITLES[b.type as BordereauType], generatedAt: bordereau.generatedAt },
      { landscape },
    );
  }

  /** Issued documents are served from their stored snapshot; drafts/validated/cancelled are rendered live. */
  async getPdf(id: string): Promise<{ buffer: Buffer; fileName: string }> {
    const b = await this.findOne(id);
    const fileName = `${b.numero}.pdf`;

    if (ISSUED_STATUSES.includes(b.statut)) {
      const link = await this.prisma.documentLink.findFirst({
        where: { bordereauId: id, document: { documentType: ISSUED_DOCUMENT_TYPE } },
        include: { document: true },
        orderBy: { createdAt: 'asc' },
      });
      if (link && this.storage.fileExists(link.document.filePath)) {
        return { buffer: await this.storage.getFileBuffer(link.document.filePath), fileName };
      }
      this.logger.warn(`Issued snapshot missing for bordereau ${b.numero}; re-rendering from current data`);
    }
    return { buffer: await this.renderPdf(b, new Date()), fileName };
  }

  async generatePdf(id: string): Promise<Buffer> {
    return (await this.getPdf(id)).buffer;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // documents
  // ───────────────────────────────────────────────────────────────────────────

  private async assertExists(id: string) {
    const r = await this.prisma.bordereau.findUnique({ where: { id }, select: { id: true, statut: true } });
    if (!r) this.notFound();
    return r;
  }

  async getDocuments(bordereauId: string) {
    await this.assertExists(bordereauId);
    return this.prisma.documentLink.findMany({
      where: { bordereauId, document: { statut: { not: DocumentStatut.REJETE } } },
      include: { document: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Detects the real type from the first bytes; the client-declared mimetype/extension is ignored. */
  private sniff(buf: Buffer): { mime: string; ext: string } | null {
    if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ext: '.pdf' };
    if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: '.png' };
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: '.jpg' };
    return null;
  }

  /** multer decodes names as latin1; restore UTF-8 and strip anything path-like or control. */
  private cleanFileName(name: string): string {
    let n = name ?? 'document';
    try {
      const fixed = Buffer.from(n, 'latin1').toString('utf8');
      if (!fixed.includes('�')) n = fixed;
    } catch { /* keep as is */ }
    n = n.replace(/[\\/]/g, '_').replace(/[\u0000-\u001f\u007f]/g, '').trim();
    return (n || 'document').slice(0, 200);
  }

  async uploadDocument(bordereauId: string, file: UploadedFile | undefined, dto: AttachDocumentDto, userId?: string) {
    if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) throw new BadRequestException('Fichier requis');
    if (file.buffer.length > MAX_UPLOAD_BYTES) throw new BadRequestException('Fichier trop volumineux (10 Mo maximum)');
    if (RESERVED_DOCUMENT_TYPES.includes(dto.documentType.toUpperCase())) {
      throw new BadRequestException('Ce type de document est réservé au système');
    }
    const kind = this.sniff(file.buffer);
    if (!kind) throw new BadRequestException('Format non supporté (PDF, PNG ou JPEG uniquement)');
    const b = await this.assertExists(bordereauId);
    if (b.statut === BordereauStatut.ARCHIVE) throw new BadRequestException('Bordereau archivé : documents verrouillés');

    const originalName = this.cleanFileName(file.originalname);
    const stored = await this.storage.saveFile(
      file.buffer,
      `${originalName.replace(/\.[^.]*$/, '')}${kind.ext}`,
      DOCUMENTS_DIR,
    );
    try {
      const document = await this.prisma.document.create({
        data: {
          nom: originalName,
          originalName,
          mimeType: kind.mime,
          sizeBytes: file.buffer.length,
          filePath: stored.filePath,
          documentType: dto.documentType,
          statut: DocumentStatut.RECU,
          uploadedById: userId,
          links: { create: { entityType: 'BORDEREAU', bordereauId } },
        },
        include: { links: true },
      });
      await this.logAudit(userId, bordereauId, 'DOCUMENT_UPLOAD', `Document "${originalName}" ajouté`);
      return document;
    } catch (err) {
      await this.storage.deleteFile(stored.filePath).catch(() => undefined);
      throw err;
    }
  }

  /** Removes a link and, if it was the last one, the document rows. Returns file paths to unlink AFTER commit. */
  private async dropLink(tx: Prisma.TransactionClient, linkId: string): Promise<string[]> {
    const deleted = await tx.documentLink.delete({ where: { id: linkId } });
    const remaining = await tx.documentLink.count({ where: { documentId: deleted.documentId } });
    if (remaining > 0) return [];
    const document = await tx.document.findUnique({ where: { id: deleted.documentId } });
    if (!document) return [];
    await tx.documentAccessLog.deleteMany({ where: { documentId: document.id } });
    await tx.documentVersion.deleteMany({ where: { documentId: document.id } });
    await tx.documentShare.deleteMany({ where: { documentId: document.id } });
    await tx.document.delete({ where: { id: document.id } });
    return [document.filePath];
  }

  async deleteDocument(bordereauId: string, documentLinkId: string, userId?: string) {
    const link = await this.prisma.documentLink.findUnique({
      where: { id: documentLinkId },
      include: { document: { select: { documentType: true } } },
    });
    if (!link || link.bordereauId !== bordereauId) throw new NotFoundException('Document introuvable pour ce bordereau');
    if (link.document.documentType === ISSUED_DOCUMENT_TYPE) {
      throw new ForbiddenException("Le PDF émis est un document légal et ne peut pas être supprimé");
    }
    const b = await this.assertExists(bordereauId);
    if (b.statut === BordereauStatut.ARCHIVE) throw new ForbiddenException('Bordereau archivé : documents verrouillés');

    let orphans: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      orphans = await this.dropLink(tx, documentLinkId);
    });
    await Promise.all(orphans.map((f) => this.storage.deleteFile(f).catch((e) => this.logger.warn(`orphan cleanup: ${e.message}`))));

    await this.logAudit(userId, bordereauId, 'DOCUMENT_DELETE', 'Document retiré');
    return { deleted: true };
  }

  async validateDocuments(bordereauId: string) {
    await this.assertExists(bordereauId);
    const signedCount = await this.prisma.documentLink.count({
      where: {
        bordereauId,
        document: { documentType: 'bordereau_signe', statut: { not: DocumentStatut.REJETE } },
      },
    });
    const complete = signedCount > 0;
    return { complete, missing: complete ? [] : ['Bordereau contresigné manquant'] };
  }

  // ───────────────────────────────────────────────────────────────────────────
  // history
  // ───────────────────────────────────────────────────────────────────────────

  async getHistory(bordereauId: string) {
    await this.assertExists(bordereauId);
    const logs = await this.prisma.auditLog.findMany({
      where: { entityType: 'Bordereau', entityId: bordereauId },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    const userIds = [...new Set(logs.map((l) => l.userId).filter(Boolean))] as string[];
    const users = userIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, nom: true, prenom: true } })
      : [];
    const userMap = new Map(users.map((u) => [u.id, `${u.prenom} ${u.nom}`]));
    return logs.map((l) => ({
      date: l.createdAt,
      action: l.action,
      user: l.userId ? userMap.get(l.userId) ?? 'Utilisateur inconnu' : 'Système',
      details: (l.after as any)?.message ?? undefined,
    }));
  }

  // ───────────────────────────────────────────────────────────────────────────
  // statistics / reports (exact sums; per currency; cancelled/draft excluded from money)
  // ───────────────────────────────────────────────────────────────────────────

  async getStatistics(filters: { cedanteId?: string; reassureurCode?: string; startDate?: string; endDate?: string }) {
    const where: Prisma.BordereauWhereInput = {};
    if (filters.cedanteId) where.cedanteId = filters.cedanteId;
    if (filters.reassureurCode) where.reassureurCode = filters.reassureurCode;
    if (filters.startDate || filters.endDate) {
      where.createdAt = {
        ...(filters.startDate && { gte: new Date(filters.startDate) }),
        ...(filters.endDate && { lte: endOfDay(filters.endDate) }),
      };
    }
    const moneyWhere: Prisma.BordereauWhereInput = { ...where, statut: { in: FINANCIAL_STATUSES } };

    const [total, byType, byStatut, byCurrency, overdueCount] = await Promise.all([
      this.prisma.bordereau.count({ where }),
      this.prisma.bordereau.groupBy({ by: ['type'], where, _count: true }),
      this.prisma.bordereau.groupBy({ by: ['statut'], where, _count: true }),
      this.prisma.bordereau.groupBy({ by: ['currency'], where: moneyWhere, _sum: { montantTotal: true, montantRegle: true } }),
      this.prisma.bordereau.count({ where: { ...where, statut: BordereauStatut.EMIS, dateLimitePaiement: { lt: new Date() } } }),
    ]);

    const currencies = byCurrency.map((c) => {
      const t = toMillimes(c._sum.montantTotal ?? 0);
      const r = toMillimes(c._sum.montantRegle ?? 0);
      return { currency: c.currency, totalMontant: millimesToString(t), totalRegle: millimesToString(r), totalSolde: millimesToString(t - r) };
    });
    // Amounts in different currencies are never added together; the flat fields report TND.
    const tnd = currencies.find((c) => c.currency === 'TND');

    return {
      total,
      byType: Object.fromEntries(byType.map((t) => [t.type, t._count])),
      byStatus: Object.fromEntries(byStatut.map((s) => [s.statut, s._count])),
      totalMontant: Number(tnd?.totalMontant ?? 0),
      totalRegle: Number(tnd?.totalRegle ?? 0),
      totalSolde: Number(tnd?.totalSolde ?? 0),
      byCurrency: currencies,
      overdue: overdueCount,
    };
  }

  async getAgingReport() {
    const emis = await this.prisma.bordereau.findMany({
      where: { statut: BordereauStatut.EMIS },
      select: { montantTotal: true, montantRegle: true, dateLimitePaiement: true, currency: true },
    });
    const now = Date.now();
    const emptyBuckets = () => ({
      current: { count: 0, amount: 0n },
      days_1_30: { count: 0, amount: 0n },
      days_31_60: { count: 0, amount: 0n },
      days_61_90: { count: 0, amount: 0n },
      over_90: { count: 0, amount: 0n },
    });
    const perCurrency = new Map<string, ReturnType<typeof emptyBuckets>>();
    for (const b of emis) {
      const solde = toMillimes(b.montantTotal ?? 0) - toMillimes(b.montantRegle ?? 0);
      if (solde <= 0n) continue;
      const daysLate = b.dateLimitePaiement ? Math.floor((now - b.dateLimitePaiement.getTime()) / DAY_MS) : -1;
      let bucket: keyof ReturnType<typeof emptyBuckets> = 'current';
      if (daysLate > 90) bucket = 'over_90';
      else if (daysLate > 60) bucket = 'days_61_90';
      else if (daysLate > 30) bucket = 'days_31_60';
      else if (daysLate > 0) bucket = 'days_1_30';
      const buckets = perCurrency.get(b.currency) ?? emptyBuckets();
      buckets[bucket].count += 1;
      buckets[bucket].amount += solde;
      perCurrency.set(b.currency, buckets);
    }
    const serialise = (bs: ReturnType<typeof emptyBuckets>) =>
      Object.fromEntries(Object.entries(bs).map(([k, v]) => [k, { count: v.count, amount: Number(millimesToString(v.amount)) }]));
    return {
      ...serialise(perCurrency.get('TND') ?? emptyBuckets()), // flat shape kept for the current frontend (TND)
      byCurrency: Object.fromEntries([...perCurrency].map(([cur, bs]) => [cur, serialise(bs)])),
    };
  }

  async getVolumeMetrics(startDate: string, endDate: string) {
    const where: Prisma.BordereauWhereInput = { createdAt: { gte: new Date(startDate), lte: endOfDay(endDate) } };
    const [total, byType, byStatut, byCurrency, sent] = await Promise.all([
      this.prisma.bordereau.count({ where }),
      this.prisma.bordereau.groupBy({ by: ['type'], where, _count: true }),
      this.prisma.bordereau.groupBy({ by: ['statut'], where, _count: true }),
      this.prisma.bordereau.groupBy({
        by: ['currency'],
        where: { ...where, statut: { in: FINANCIAL_STATUSES } },
        _sum: { montantTotal: true },
      }),
      this.prisma.bordereau.findMany({ where: { ...where, dateEnvoi: { not: null } }, select: { createdAt: true, dateEnvoi: true } }),
    ]);
    const avgDays = sent.length
      ? sent.reduce((s, b) => s + (b.dateEnvoi!.getTime() - b.createdAt.getTime()), 0) / sent.length / DAY_MS
      : 0;
    const tnd = byCurrency.find((c) => c.currency === 'TND');
    return {
      total_generated: total,
      by_type: Object.fromEntries(byType.map((t) => [t.type, t._count])),
      by_status: Object.fromEntries(byStatut.map((s) => [s.statut, s._count])),
      avg_processing_time: Math.round(avgDays * 10) / 10,
      total_amount: Number(millimesToString(toMillimes(tnd?._sum.montantTotal ?? 0))),
      by_currency: byCurrency.map((c) => ({ currency: c.currency, total_amount: millimesToString(toMillimes(c._sum.montantTotal ?? 0)) })),
    };
  }

  async getOverdue() {
    const list = await this.prisma.bordereau.findMany({
      where: { statut: BordereauStatut.EMIS, dateLimitePaiement: { lt: new Date() } },
      include: { cedante: { select: { raisonSociale: true } } },
      orderBy: { dateLimitePaiement: 'asc' },
      take: 1000,
    });
    return list.map((b) => this.withDerived(b)).filter((b) => b.solde > 0);
  }

  async getDueSoon(days = 7) {
    const horizonDays = Math.min(Math.max(Math.trunc(Number(days)) || 7, 1), 365);
    const now = new Date();
    const list = await this.prisma.bordereau.findMany({
      where: {
        statut: BordereauStatut.EMIS,
        dateLimitePaiement: { gte: now, lte: new Date(now.getTime() + horizonDays * DAY_MS) },
      },
      include: { cedante: { select: { raisonSociale: true } } },
      orderBy: { dateLimitePaiement: 'asc' },
      take: 1000,
    });
    return list.map((b) => this.withDerived(b)).filter((b) => b.solde > 0);
  }
}
