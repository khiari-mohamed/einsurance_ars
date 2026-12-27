import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AffaireType, BordereauStatut, BordereauType, DocumentStatut, DocumentTypeCode, Prisma, ReassuranceType, SinistreEventType,
} from '@prisma/client';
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
import {
  buildBordereauViewModel,
  deriveXolGlobalLine,
  isXolInvoiceType,
} from './bordereau-output.utils';
import { assertFacXolReinsurerCessionAllowed } from './fac-xol-cession.guard';
import { acquireContractMutationLock, lockAffaireForMutation } from '../affaires/affaire-mutation-lock';
import {
  BordereauCalcError, BordereauTypeName, MONEY_FIELDS, RATE_FIELDS, SituationCoteName, STATEMENT_TYPES, computeTotals, normaliseLine, resolveAmountScale,
} from './bordereau-calc';
import {
  MoneyError, MoneyInput, millimesToString, percentOf, sumMillimes, toMillimes, toScaled,
} from '../../utils/money.util';

// ─────────────────────────────────────────────────────────────────────────────
// constants
// ─────────────────────────────────────────────────────────────────────────────

type TemplateName = 'bordereau-cession' | 'bordereau-traite' | 'bordereau-releve' | 'bordereau-claim-payment';

export function resolveTemplate(type: BordereauType): TemplateName {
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
      throw new BadRequestException(
        `Le type de bordereau ${type} n’a pas de modèle PDF approuvé dans l’application`,
      );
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
  NOTE_DE_DEBIT: 'Note de Débit',
  DECOMPTE: 'Décompte',
  ETAT_CA_TRIMESTRIEL: "État du chiffre d'affaires trimestriel",
  ETAT_SINISTRES_PERIODIQUE_TRAITE: 'État périodique des sinistres — Traité',
  ETAT_SAP_ANNUEL_TRAITE: 'État annuel SAP — Traité',
};

const DEFAULT_PAYMENT_TERM_DAYS = 30;
const DAY_MS = 86_400_000;
const ISSUED_DOCUMENT_TYPE = DocumentTypeCode.BORDEREAU_EMIS;
const DOCUMENTS_DIR = 'bordereaux';
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const REMINDER_COOLDOWN_MS = 10 * 60 * 1000;
const CLAIM_STATUSES = ['VALIDE', 'DECLARE_REASSUREURS', 'EN_RECUPERATION', 'RECUPERE', 'CLOS'] as const;

const LINE_TEXT = ['numeroSinistre', 'assure', 'branche', 'couverture', 'capitauxLibelle'] as const;
const LINE_DATES = ['dateSinistre', 'periodeDebut', 'periodeFin'] as const;
const LINE_IDS = ['sinistreId', 'sinistrePaymentId', 'sectionId', 'layerId', 'reassureurId'] as const;

/** Statuses of a document that has been released to the partner (immutable content). */
const ISSUED_STATUSES: BordereauStatut[] = [
  BordereauStatut.EMIS, BordereauStatut.ACQUITTE, BordereauStatut.ARCHIVE, BordereauStatut.ANNULE,
];
const FINANCIAL_STATUSES: BordereauStatut[] = [
  BordereauStatut.VALIDE, BordereauStatut.EMIS, BordereauStatut.ACQUITTE, BordereauStatut.ARCHIVE,
];

type Db = Prisma.TransactionClient;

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
  anneeSouscription?: number | null;
  exercice?: number | null;
  periodeLibelle?: string | null;
  ordrePct?: number | string | null;
  referenceDossier?: string | null;
  numeroCompteExterne?: string | null;
  dateInception?: string | Date | null;
  dateSurvenance?: string | Date | null;
  businessLibelle?: string | null;
  classeLibelle?: string | null;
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

  private async assertCurrencyExists(currency: string, db: Db = this.prisma): Promise<void> {
    const found = await db.currency.findUnique({ where: { code: currency }, select: { code: true } });
    if (!found) throw new BadRequestException(`Devise inconnue: ${currency}`);
  }

  /** Normalises every line and computes totals; calculation errors become 400s. */
  private prepare(
    type: BordereauType,
    rawLines: any[],
    currency: string,
    cote: SituationCoteName = 'CEDANTE',
  ) {
    const scale = resolveAmountScale();
    try {
      const lines = rawLines.map((line, i) =>
        normaliseLine(type as BordereauTypeName, this.prepareInstallments(line, i), scale, i),
      );
      const globalLines = lines.filter((line) => line.isGlobal === true);
      if (globalLines.length > 1) {
        throw new BordereauCalcError('Un seul total global est autorisé par bordereau');
      }
      if (globalLines.length) {
        if (!isXolInvoiceType(type)) {
          throw new BordereauCalcError('Une ligne globale est autorisée uniquement sur une facture XOL');
        }
        const global = globalLines[0] as any;
        if (global.layerId || global.sinistreId || global.sinistrePaymentId || global.sectionId || global.reassureurId) {
          throw new BordereauCalcError('La ligne globale ne peut pas être rattachée à un risque, une couche ou un tiers');
        }
        const expectedLines = deriveXolGlobalLine(lines.filter((line) => line.isGlobal !== true) as any[]);
        const expected = expectedLines[expectedLines.length - 1];
        if (!expected) throw new BordereauCalcError('Une ligne globale nécessite au moins une ligne de couche');
        for (const field of ['prime100', 'primeBrute', 'commissionCedante', 'commissionCourtage', 'primeNette']) {
          if (toMillimes(global[field] ?? 0) !== toMillimes(expected[field] ?? 0)) {
            throw new BordereauCalcError(`La ligne globale n'est pas égale au total des couches (${field})`);
          }
        }
      }
      const totals = computeTotals(type as BordereauTypeName, lines, cote);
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
  private lineScalarData(
    l: any,
    i: number,
    currency: string,
  ): Omit<Prisma.BordereauLineCreateManyInput, 'bordereauId'> {
    const out: Record<string, unknown> = { libelle: String(l.libelle ?? ''), currency };
    for (const f of LINE_TEXT) if (has(l[f])) out[f] = String(l[f]);
    for (const f of LINE_IDS) if (has(l[f])) out[f] = String(l[f]);
    for (const f of LINE_DATES) if (has(l[f])) out[f] = new Date(l[f]);
    if (has(l.anneeSouscription)) out.anneeSouscription = Number(l.anneeSouscription);
    for (const f of [...MONEY_FIELDS, ...RATE_FIELDS]) if (has(l[f])) out[f] = String(l[f]);
    if (Array.isArray(l.installments)) out.installments = l.installments as Prisma.InputJsonValue;
    if (l.isGlobal === true) out.isGlobal = true;
    out.ordre = Number.isInteger(l.ordre) && l.ordre > 0 ? l.ordre : i + 1;
    return out as Omit<Prisma.BordereauLineCreateManyInput, 'bordereauId'>;
  }

  private lineData(
    l: any,
    i: number,
    lineCurrency: string,
  ): Prisma.BordereauLineCreateWithoutBordereauInput {
    const scalar = this.lineScalarData(l, i, lineCurrency);
    const {
      sinistreId,
      sinistrePaymentId,
      sectionId,
      layerId,
      reassureurId,
      currency: _currency,
      ...fields
    } = scalar;
    const out: Record<string, unknown> = { ...fields };
    out.currencyRef = { connect: { code: lineCurrency } };
    if (sinistreId) out.sinistre = { connect: { id: sinistreId } };
    if (sinistrePaymentId) out.sinistrePayment = { connect: { id: sinistrePaymentId } };
    if (sectionId) out.section = { connect: { id: sectionId } };
    if (layerId) out.layer = { connect: { id: layerId } };
    if (reassureurId) out.reassureur = { connect: { id: reassureurId } };
    return out as Prisma.BordereauLineCreateWithoutBordereauInput;
  }

  private assertPeriod(debut?: string | Date | null, fin?: string | Date | null) {
    if (debut && fin && new Date(debut).getTime() > new Date(fin).getTime()) {
      throw new BadRequestException('La date de début de période doit précéder la date de fin');
    }
  }

  /** Foreign keys are checked up front so the caller gets a 400, not a Prisma P2003 500. */
  private async assertReferences(input: CreateInput, db: Db = this.prisma): Promise<SituationCoteName | null> {
    const checks: Array<Promise<void>> = [];
    let situationScope: {
      affaireId: string | null;
      cedanteId: string | null;
      reassureurId: string | null;
      cote: SituationCoteName;
    } | null = null;
    let headerReassureurId: string | null = null;
    if (input.affaireId) {
      checks.push(db.affaire.findUnique({ where: { id: input.affaireId }, select: { id: true } })
        .then((r) => { if (!r) throw new BadRequestException('Affaire introuvable'); }));
    }
    if (input.cedanteId) {
      checks.push(db.cedante.findUnique({ where: { id: input.cedanteId }, select: { id: true } })
        .then((r) => { if (!r) throw new BadRequestException('Cédante introuvable'); }));
    }
    if (input.situationId) {
      checks.push(db.situation.findUnique({
        where: { id: input.situationId },
        select: {
          id: true,
          cedanteId: true,
          reassureurId: true,
          cote: true,
          traite: { select: { affaireId: true } },
        },
      }).then((situation) => {
        if (!situation) throw new BadRequestException('Situation introuvable');
        situationScope = {
          affaireId: situation.traite?.affaireId ?? null,
          cedanteId: situation.cedanteId,
          reassureurId: situation.reassureurId,
          cote: situation.cote,
        };
      }));
    }
    if (input.reassureurCode) {
      checks.push(db.reassureur.findFirst({ where: { code: input.reassureurCode }, select: { id: true } })
        .then((r) => {
          if (!r) throw new BadRequestException(`Réassureur introuvable: ${input.reassureurCode}`);
          headerReassureurId = r.id;
        }));
    }
    await Promise.all(checks);
    if (situationScope) {
      if (input.affaireId && situationScope.affaireId && input.affaireId !== situationScope.affaireId) {
        throw new BadRequestException('La situation ne correspond pas à cette affaire');
      }
      if (input.cedanteId && situationScope.cedanteId && input.cedanteId !== situationScope.cedanteId) {
        throw new BadRequestException('La situation ne correspond pas à cette cédante');
      }
      if (
        headerReassureurId
        && situationScope.reassureurId
        && headerReassureurId !== situationScope.reassureurId
      ) {
        throw new BadRequestException('Le réassureur ne correspond pas à la situation');
      }
    }
    if (input.type === BordereauType.CESSION_REASSUREUR && !input.reassureurCode) {
      throw new BadRequestException('reassureurCode est requis pour un bordereau de cession réassureur');
    }

    const lines = input.lines ?? [];
    const idsFor = (field: (typeof LINE_IDS)[number]) =>
      [...new Set(lines.map((line) => line[field]).filter((id) => typeof id === 'string'))] as string[];
    const sinistreIds = idsFor('sinistreId');
    const sectionIds = idsFor('sectionId');
    const layerIds = idsFor('layerId');
    const reassureurIds = idsFor('reassureurId');
    const paymentIds = idsFor('sinistrePaymentId');

    const [sinistres, sections, layers, reassureurs, payments] = await Promise.all([
      sinistreIds.length
        ? db.sinistre.findMany({
            where: { id: { in: sinistreIds } },
            select: {
              id: true,
              affaireId: true,
              sectionId: true,
              anneeSouscription: true,
              affaire: { select: { cedanteId: true } },
              participations: { select: { reassureurId: true, layerId: true, partPct: true, montantPart: true } },
            },
          })
        : [],
      sectionIds.length
        ? db.traiteSection.findMany({
            where: { id: { in: sectionIds } },
            select: {
              id: true,
              traite: { select: { affaireId: true } },
              placements: { select: { reassureurId: true } },
            },
          })
        : [],
      layerIds.length
        ? db.nonProportionalLine.findMany({
            where: { id: { in: layerIds } },
            select: {
              id: true,
              facultative: { select: { affaireId: true } },
              traite: { select: { affaireId: true } },
              placements: { select: { reassureurId: true } },
            },
          })
        : [],
      reassureurIds.length
        ? db.reassureur.findMany({
            where: { id: { in: reassureurIds } },
            select: { id: true, code: true },
          })
        : [],
      paymentIds.length
        ? db.sinistrePayment.findMany({
            where: { id: { in: paymentIds } },
            select: {
              id: true,
              sinistreId: true,
              montant100: true,
              sinistre: {
                select: {
                  affaireId: true,
                  affaire: { select: { cedanteId: true } },
                  participations: { select: { reassureurId: true, layerId: true, partPct: true, montantPart: true } },
                },
              },
              participations: { select: { reassureurId: true, layerId: true, partPct: true, montantPart: true } },
            },
          })
        : [],
    ]);

    const sinistreById = new Map(sinistres.map((sinistre) => [sinistre.id, sinistre] as const));
    const sectionById = new Map(sections.map((section) => [section.id, section] as const));
    const layerById = new Map(layers.map((layer) => [layer.id, layer] as const));
    const reassureurById = new Map(reassureurs.map((reassureur) => [reassureur.id, reassureur] as const));
    const paymentById = new Map(payments.map((payment) => [payment.id, payment] as const));

    for (const [index, line] of lines.entries()) {
      if (line.sinistreId) {
        const sinistre = sinistreById.get(line.sinistreId);
        if (!sinistre) throw new BadRequestException(`Ligne ${index + 1}: sinistre introuvable`);
        const ownerAffaireId = input.affaireId ?? situationScope?.affaireId;
        if (ownerAffaireId && sinistre.affaireId !== ownerAffaireId) {
          throw new BadRequestException(`Ligne ${index + 1}: le sinistre n'appartient pas à cette affaire`);
        }
        if (input.cedanteId && sinistre.affaire.cedanteId !== input.cedanteId) {
          throw new BadRequestException(`Ligne ${index + 1}: le sinistre n'appartient pas à cette cédante`);
        }
        if (
          line.anneeSouscription != null
          && sinistre.anneeSouscription != null
          && Number(line.anneeSouscription) !== sinistre.anneeSouscription
        ) {
          throw new BadRequestException(`Ligne ${index + 1}: l'année de souscription ne correspond pas au sinistre`);
        }
      }
      if (line.sectionId) {
        const section = sectionById.get(line.sectionId);
        if (!section) throw new BadRequestException(`Ligne ${index + 1}: section de traité introuvable`);
        const ownerAffaireId = input.affaireId ?? situationScope?.affaireId;
        if (ownerAffaireId && section.traite.affaireId !== ownerAffaireId) {
          throw new BadRequestException(`Ligne ${index + 1}: la section n'appartient pas à cette affaire`);
        }
        if (line.sinistreId && sinistreById.get(line.sinistreId)?.sectionId !== line.sectionId) {
          throw new BadRequestException(`Ligne ${index + 1}: la section ne correspond pas au sinistre`);
        }
        if (
          line.reassureurId
          && !section.placements.some((placement) => placement.reassureurId === line.reassureurId)
        ) {
          throw new BadRequestException(`Ligne ${index + 1}: le réassureur n'est pas placé dans cette section`);
        }
      }
      if (line.layerId) {
        const layer = layerById.get(line.layerId);
        if (!layer) throw new BadRequestException(`Ligne ${index + 1}: couche non proportionnelle introuvable`);
        const layerAffaireId = layer.facultative?.affaireId ?? layer.traite?.affaireId;
        const ownerAffaireId =
          input.affaireId ??
          situationScope?.affaireId ??
          (line.sinistreId ? sinistreById.get(line.sinistreId)?.affaireId : undefined) ??
          (line.sinistrePaymentId ? paymentById.get(line.sinistrePaymentId)?.sinistre.affaireId : undefined);
        if (ownerAffaireId && layerAffaireId !== ownerAffaireId) {
          throw new BadRequestException(`Ligne ${index + 1}: la couche n'appartient pas à cette affaire`);
        }
        if (line.reassureurId && !layer.placements.some((placement) => placement.reassureurId === line.reassureurId)) {
          throw new BadRequestException(`Ligne ${index + 1}: le réassureur n'est pas placé dans cette couche`);
        }
      }
      if (line.reassureurId) {
        const reassureur = reassureurById.get(line.reassureurId);
        if (!reassureur) throw new BadRequestException(`Ligne ${index + 1}: réassureur introuvable`);
        if (input.reassureurCode && reassureur.code !== input.reassureurCode) {
          throw new BadRequestException(`Ligne ${index + 1}: le réassureur ne correspond pas à l'en-tête`);
        }
        if (situationScope?.reassureurId && reassureur.id !== situationScope.reassureurId) {
          throw new BadRequestException(`Ligne ${index + 1}: le réassureur ne correspond pas à la situation`);
        }
        if (
          line.sinistreId
          && !sinistreById.get(line.sinistreId)?.participations.some(
            (participation) => participation.reassureurId === line.reassureurId,
          )
        ) {
          throw new BadRequestException(`Ligne ${index + 1}: le réassureur ne participe pas à ce sinistre`);
        }
        if (line.sinistreId && line.layerId) {
          const matchingLayerParticipation = sinistreById
            .get(line.sinistreId)
            ?.participations.some(
              (participation) =>
                participation.reassureurId === line.reassureurId &&
                participation.layerId === line.layerId,
            );
          if (!matchingLayerParticipation) {
            throw new BadRequestException(`Ligne ${index + 1}: la couche ne correspond pas à la participation au sinistre`);
          }
        }
      }
      if (line.sinistrePaymentId) {
        if (input.type !== BordereauType.SINISTRE_FACULTATIVE) {
          throw new BadRequestException(`Ligne ${index + 1}: un paiement ne peut être rattaché qu'à un bordereau de sinistre facultatif`);
        }
        const payment = paymentById.get(line.sinistrePaymentId);
        if (!payment) throw new BadRequestException(`Ligne ${index + 1}: paiement de sinistre introuvable`);
        if (!line.sinistreId || !line.reassureurId || payment.sinistreId !== line.sinistreId) {
          throw new BadRequestException(
            `Ligne ${index + 1}: le paiement doit correspondre au sinistre et au réassureur de la ligne`,
          );
        }
        const allowedParticipations = payment.participations.length
          ? payment.participations
          : payment.sinistre.participations;
        const matchingParticipation = allowedParticipations.find(
          (part) => part.reassureurId === line.reassureurId && part.layerId === (line.layerId ?? null),
        );
        if (!matchingParticipation) {
          throw new BadRequestException(`Ligne ${index + 1}: aucune participation correspondante au paiement, réassureur et couche`);
        }
        if (
          line.montantPaye100 == null ||
          toMillimes(line.montantPaye100 as MoneyInput) !== toMillimes(payment.montant100)
        ) {
          throw new BadRequestException(`Ligne ${index + 1}: le montant payé doit correspondre au paiement source`);
        }
        if (
          line.partPct == null ||
          toScaled(line.partPct as MoneyInput, 4) !== toScaled(matchingParticipation.partPct, 4)
        ) {
          throw new BadRequestException(`Ligne ${index + 1}: la part doit correspondre à la participation au paiement`);
        }
        const expectedPart =
          matchingParticipation.montantPart != null
            ? toMillimes(matchingParticipation.montantPart)
            : percentOf(payment.montant100, matchingParticipation.partPct as MoneyInput);
        if (
          line.montantPart == null ||
          toMillimes(line.montantPart as MoneyInput) !== expectedPart
        ) {
          throw new BadRequestException(`Ligne ${index + 1}: le montant de part doit correspondre à la participation au paiement`);
        }
        const ownerAffaireId = input.affaireId ?? situationScope?.affaireId;
        if (ownerAffaireId && payment.sinistre.affaireId !== ownerAffaireId) {
          throw new BadRequestException(`Ligne ${index + 1}: le paiement n'appartient pas à cette affaire`);
        }
        if (input.cedanteId && payment.sinistre.affaire.cedanteId !== input.cedanteId) {
          throw new BadRequestException(`Ligne ${index + 1}: le paiement n'appartient pas à cette cédante`);
        }
      }
    }
    return situationScope?.cote ?? null;
  }

  private translateClaimPaymentConflict(error: unknown): void {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const target = Array.isArray(error.meta?.target)
        ? error.meta.target.join(',')
        : String(error.meta?.target ?? '');
      if (target.includes('sinistrePaymentId')) {
        throw new ConflictException(
          'Un paiement de sinistre est déjà inclus pour ce réassureur dans un autre bordereau actif.',
        );
      }
      if (target.includes('Bordereau_active_cession') || (target.includes('affaireId') && target.includes('type'))) {
        throw new ConflictException(
          'Un bordereau de cession actif existe déjà pour cette affaire et ce réassureur.',
        );
      }
    }
  }

  /** Re-derives the totals from the STORED lines and refuses to issue a document that does not foot. */
  private assertConsistent(b: any) {
    const scale = resolveAmountScale();
    try {
      const lines = (b.lines ?? []).map((l: any, i: number) => normaliseLine(b.type, l, scale, i));
      const totals = computeTotals(b.type, lines, b.situation?.cote ?? 'CEDANTE');
      if (toMillimes(totals.montantTotal) !== toMillimes(b.montantTotal ?? 0) || (totals.soldeDirection ?? null) !== (b.soldeDirection ?? null)) {
        throw new BadRequestException(
          `Total enregistré (${millimesToString(toMillimes(b.montantTotal ?? 0))}) différent du total recalculé (${totals.montantTotal}) — modifiez et enregistrez le bordereau`,
        );
      }
      if (
        b.type === BordereauType.CESSION_CEDANTE
        || b.type === BordereauType.CESSION_REASSUREUR
      ) {
        const snapshots = this.cessionHeaderTotals(b.type, lines);
        for (const field of ['montantCommissionCedante', 'montantCommissionArs', 'montantNet'] as const) {
          if (toMillimes(b[field] ?? 0) !== toMillimes(snapshots[field] ?? 0)) {
            throw new BadRequestException(
              `Le total d'en-tête ${field} ne correspond pas à la somme des lignes — modifiez et enregistrez le bordereau`,
            );
          }
        }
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
    if (reassureurCode) where.reassureur = { is: { code: reassureurCode } };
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
        { reassureur: { is: { code: { contains: search, mode: 'insensitive' } } } },
        { cedante: { raisonSociale: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.bordereau.findMany({
        where,
        include: {
          affaire: { select: { numero: true, type: true } },
          cedante: { select: { raisonSociale: true } },
          reassureur: { select: { code: true, raisonSociale: true } },
          _count: { select: { lines: true, payments: true, documents: true } },
        },
        skip,
        take,
        orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }],
      }),
      this.prisma.bordereau.count({ where }),
    ]);

    return {
      data: data.map((b) =>
        this.withDerived({
          ...b,
          reassureur: b.reassureur,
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
        reassureur: true,
        situation: { include: { cedante: true } },
        lines: { orderBy: { ordre: 'asc' } },
        payments: { orderBy: { datePaiement: 'desc' } },
        journalEntries: true,
      },
    });
    if (!b) this.notFound();

    const userIds = [b.createdByUserId, b.validatedByUserId].filter(Boolean) as string[];
    const [users, supersedes, replacements] = await Promise.all([
      userIds.length
        ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, nom: true, prenom: true, email: true } })
        : Promise.resolve([]),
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
    const approvedPdfTypes = new Set<BordereauType>([
      BordereauType.CESSION_CEDANTE,
      BordereauType.CESSION_REASSUREUR,
      BordereauType.SINISTRE_FACULTATIVE,
      BordereauType.SITUATION_TRAITE,
      BordereauType.FACTURE_DEPOT_PRIME,
      BordereauType.NOTE_DE_CREDIT,
      BordereauType.ETAT_DE_TRANSFERT,
      BordereauType.SITUATION_FINANCIERE,
      BordereauType.FACTURE_PRIME_REASSURANCE_DEPOT,
      BordereauType.FACTURE_PRIME_REASSURANCE_AJUSTEMENT,
    ]);
    if (!approvedPdfTypes.has(input.type)) {
      throw new BadRequestException(
        `Le type ${input.type} n'a pas de modèle PDF approuvé; aucune création ne doit masquer cette lacune`,
      );
    }
    this.assertPeriod(input.datePeriodeDebut, input.datePeriodeFin);
    await assertFacXolReinsurerCessionAllowed(input.type, input.affaireId, input.situationId, tx);
    const cote = await this.assertReferences(input, tx);

    const currency = input.currency ?? 'TND';
    await this.assertCurrencyExists(currency, tx);
    const prepared = this.prepare(input.type, input.lines ?? [], currency, cote ?? 'CEDANTE');
    // Numbering restarts every year: BCC-2026-0001 (client decision). Year = year of creation in Tunis time.
    const year = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Tunis', year: 'numeric' }).format(new Date()));
    const numero = await this.sequence.nextYearly(this.sequenceKeyFor(input.type), year, tx);

    const reassureur = input.reassureurCode
      ? await tx.reassureur.findUnique({
          where: { code: input.reassureurCode },
          select: { id: true },
        })
      : null;

    try {
      return await tx.bordereau.create({
        data: {
          numero,
          type: input.type,
          statut: BordereauStatut.BROUILLON,
          versionNumber: input.versionNumber,
          supersedesId: input.supersedesId,
          affaireId: input.affaireId ?? undefined,
          situationId: input.situationId ?? undefined,
          cedanteId: input.cedanteId ?? undefined,
          reassureurId: reassureur?.id,
          anneeSurvenance: input.anneeSurvenance ?? undefined,
          anneeSouscription: input.anneeSouscription ?? undefined,
          exercice: input.exercice ?? undefined,
          periodeLibelle: input.periodeLibelle ?? undefined,
          ordrePct: input.ordrePct == null ? undefined : String(input.ordrePct),
          referenceDossier: input.referenceDossier ?? undefined,
          numeroCompteExterne: input.numeroCompteExterne ?? undefined,
          dateInception: input.dateInception ? new Date(input.dateInception) : undefined,
          dateSurvenance: input.dateSurvenance ? new Date(input.dateSurvenance) : undefined,
          businessLibelle: input.businessLibelle ?? undefined,
          classeLibelle: input.classeLibelle ?? undefined,
          datePeriodeDebut: input.datePeriodeDebut ? new Date(input.datePeriodeDebut) : undefined,
          datePeriodeFin: input.datePeriodeFin ? new Date(input.datePeriodeFin) : undefined,
          dateLimitePaiement: input.dateLimitePaiement ? new Date(input.dateLimitePaiement) : undefined,
          currency,
          notes: input.notes ?? undefined,
          montantTotal: prepared.montantTotal,
          montantEnLettres: prepared.montantEnLettres,
          soldeDirection: prepared.soldeDirection as any,
          ...this.cessionHeaderTotals(input.type, prepared.lines),
          createdByUserId: userId,
          lines: { create: prepared.lines.map((l, i) => this.lineData(l, i, currency)) },
        },
        include: { lines: true },
      });
    } catch (error) {
      this.translateClaimPaymentConflict(error);
      throw error;
    }
  }

  async create(dto: CreateBordereauDto, userId?: string) {
    const b = await this.prisma.$transaction((tx) => this.createInternal(dto, userId, tx));
    await this.logAudit(userId, b.id, 'CREATE', `Bordereau ${b.numero} créé (${b.type})`);
    return b;
  }

  async update(id: string, dto: UpdateBordereauDto, userId?: string) {
    const existing = await this.prisma.bordereau.findUnique({
      where: { id },
      include: { lines: true, reassureur: { select: { code: true } } },
    });
    if (!existing) this.notFound();
    if (existing.statut !== BordereauStatut.BROUILLON) {
      throw new BadRequestException('Seul un bordereau BROUILLON peut être modifié');
    }

    const merged: CreateInput = {
      type: existing.type,
      affaireId: dto.affaireId ?? existing.affaireId,
      situationId: dto.situationId ?? existing.situationId,
      cedanteId: dto.cedanteId ?? existing.cedanteId,
      reassureurCode: dto.reassureurCode ?? existing.reassureur?.code,
      anneeSurvenance: dto.anneeSurvenance ?? existing.anneeSurvenance,
      anneeSouscription: dto.anneeSouscription ?? existing.anneeSouscription,
      exercice: dto.exercice ?? existing.exercice,
      periodeLibelle: dto.periodeLibelle ?? existing.periodeLibelle,
      ordrePct: dto.ordrePct ?? existing.ordrePct?.toString(),
      referenceDossier: dto.referenceDossier ?? existing.referenceDossier,
      numeroCompteExterne: dto.numeroCompteExterne ?? existing.numeroCompteExterne,
      dateInception: dto.dateInception ?? existing.dateInception,
      dateSurvenance: dto.dateSurvenance ?? existing.dateSurvenance,
      businessLibelle: dto.businessLibelle ?? existing.businessLibelle,
      classeLibelle: dto.classeLibelle ?? existing.classeLibelle,
      datePeriodeDebut: dto.datePeriodeDebut ?? existing.datePeriodeDebut,
      datePeriodeFin: dto.datePeriodeFin ?? existing.datePeriodeFin,
    };
    this.assertPeriod(merged.datePeriodeDebut, merged.datePeriodeFin);
    const cote = await this.assertReferences({
      ...merged,
      lines: dto.lines ?? existing.lines,
    });
    const reassureur = merged.reassureurCode
      ? await this.prisma.reassureur.findUnique({
          where: { code: merged.reassureurCode },
          select: { id: true },
        })
      : null;

    const currency = dto.currency ?? existing.currency;
    await this.assertCurrencyExists(currency);
    // Changing the currency (or the lines) re-derives totals and words from the lines that will be stored.
    const cessionType =
      existing.type === BordereauType.CESSION_CEDANTE
      || existing.type === BordereauType.CESSION_REASSUREUR;
    const missingCessionSnapshot = cessionType && (
      existing.montantCommissionCedante == null
      || existing.montantCommissionArs == null
      || existing.montantNet == null
    );
    const linesChanged = dto.lines !== undefined || (dto.currency !== undefined && dto.currency !== existing.currency);
    const prepareLines =
      linesChanged ||
      missingCessionSnapshot ||
      STATEMENT_TYPES.has(existing.type as BordereauTypeName);
    const prepared = prepareLines
      ? this.prepare(existing.type, dto.lines ?? existing.lines, currency, cote ?? 'CEDANTE')
      : null;

    const b = await this.prisma.$transaction(async (tx) => {
      const current = await tx.bordereau.findUniqueOrThrow({
        where: { id },
        select: { type: true, affaireId: true, situationId: true, statut: true },
      });
      if (current.statut !== BordereauStatut.BROUILLON) {
        throw new ConflictException('Le bordereau a changé de statut pendant la modification');
      }
      const effectiveAffaireId = dto.affaireId !== undefined ? dto.affaireId : current.affaireId;
      const effectiveSituationId = dto.situationId !== undefined ? dto.situationId : current.situationId;
      await assertFacXolReinsurerCessionAllowed(
        current.type,
        effectiveAffaireId,
        effectiveSituationId,
        tx,
      );
      // Guard INSIDE the transaction: a concurrent submit between the read above and here must win.
      const guard = await tx.bordereau.updateMany({
        where: {
          id,
          type: current.type,
          affaireId: current.affaireId,
          situationId: current.situationId,
          statut: BordereauStatut.BROUILLON,
        },
        data: {
          affaireId: dto.affaireId,
          situationId: dto.situationId,
          cedanteId: dto.cedanteId,
          reassureurId: reassureur?.id,
          anneeSurvenance: dto.anneeSurvenance,
          anneeSouscription: dto.anneeSouscription,
          exercice: dto.exercice,
          periodeLibelle: dto.periodeLibelle,
          ordrePct: dto.ordrePct == null ? undefined : String(dto.ordrePct),
          referenceDossier: dto.referenceDossier,
          numeroCompteExterne: dto.numeroCompteExterne,
          dateInception: dto.dateInception ? new Date(dto.dateInception) : undefined,
          dateSurvenance: dto.dateSurvenance ? new Date(dto.dateSurvenance) : undefined,
          businessLibelle: dto.businessLibelle,
          classeLibelle: dto.classeLibelle,
          datePeriodeDebut: dto.datePeriodeDebut ? new Date(dto.datePeriodeDebut) : undefined,
          datePeriodeFin: dto.datePeriodeFin ? new Date(dto.datePeriodeFin) : undefined,
          dateLimitePaiement: dto.dateLimitePaiement ? new Date(dto.dateLimitePaiement) : undefined,
          currency: dto.currency,
          notes: dto.notes,
          ...(prepared && {
            montantTotal: prepared.montantTotal,
            montantEnLettres: prepared.montantEnLettres,
            soldeDirection: prepared.soldeDirection as any,
            ...this.cessionHeaderTotals(existing.type, prepared.lines),
          }),
        },
      });
      if (guard.count !== 1) throw new ConflictException('Le bordereau a changé de statut pendant la modification');
      if (prepared) {
        await tx.bordereauLine.deleteMany({ where: { bordereauId: id } });
        await tx.bordereauLine.createMany({
            data: prepared.lines.map((l, i) => ({
            ...this.lineScalarData(l, i, currency),
            bordereauId: id,
          })),
        });
      }
      return tx.bordereau.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { ordre: 'asc' } } } });
    }).catch((error: unknown) => {
      this.translateClaimPaymentConflict(error);
      throw error;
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
      include: {
        lines: { orderBy: { ordre: 'asc' } },
        reassureur: { select: { code: true } },
      },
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
      await tx.bordereauLine.updateMany({
        where: { bordereauId: id, sinistrePaymentId: { not: null } },
        data: { sinistrePaymentId: null },
      });
      const created = await this.createInternal(
        {
          type: original.type,
          affaireId: original.affaireId,
          situationId: original.situationId,
          cedanteId: original.cedanteId,
          reassureurCode: original.reassureur?.code,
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
      await tx.bordereauLine.updateMany({
        where: { bordereauId: id, sinistrePaymentId: { not: null } },
        data: { sinistrePaymentId: null },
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
            sections: {
              orderBy: { ordre: 'asc' },
              include: { placements: { include: { reassureur: true } } },
            },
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
    if (
      affaire.traiteData?.reassuranceType === ReassuranceType.PROPORTIONNEL &&
      affaire.reassureurs.length > 0 &&
      affaire.traiteData.sections.some((section: any) => section.placements.length > 0)
    ) {
      throw new BadRequestException(
        'Un traité proportionnel ne peut pas mélanger les placements en en-tête et les placements par section',
      );
    }

    if (dto.type === BordereauType.SINISTRE_FACULTATIVE) {
      return this.generateClaims(dto, userId, { affaireId: affaire.id });
    }
    if (
      dto.type === BordereauType.CESSION_REASSUREUR &&
      affaire.type === AffaireType.FACULTATIVE &&
      affaire.facultativeData?.reassuranceType === ReassuranceType.NON_PROPORTIONNEL
    ) {
      throw new BadRequestException(
        'Le bordereau de cession réassureur FAC XOL est suspendu dans l’attente de la confirmation ARS; utilisez la facture de dépôt de prime autorisée.',
      );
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
      const sectionPlacements = (affaire.traiteData?.sections ?? []).flatMap((section: any) =>
        section.placements.map((placement: any) => ({ ...placement, section })),
      );
      if (sectionPlacements.length > 0) {
        const byReassureur = new Map<string, any[]>();
        for (const placement of sectionPlacements) {
          const group = byReassureur.get(placement.reassureurId) ?? [];
          group.push(placement);
          byReassureur.set(placement.reassureurId, group);
        }
        const selected = [...byReassureur.entries()]
          .filter(([reassureurId]) => !dto.reassureurId || reassureurId === dto.reassureurId);
        if (selected.length === 0) throw new BadRequestException('Aucun réassureur placé correspondant');
        inputs = selected.map(([, placements]) => ({
          ...base,
          type: dto.type,
          reassureurCode: placements[0].reassureur.code,
          lines: this.buildReassureurLines(affaire, placements),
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
    }

    // Lock the affair and recheck in the transaction; partial unique indexes provide the final guard.
    const results = await this.prisma.$transaction(
      async (tx) => {
        await lockAffaireForMutation(tx, affaire.id);
        for (const input of inputs) {
          const dup = await tx.bordereau.findFirst({
            where: {
              affaireId: affaire.id,
              type: input.type,
              reassureur: input.reassureurCode
                ? { is: { code: input.reassureurCode } }
                : { is: null },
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
        const created = [];
        for (const input of inputs) created.push(await this.createInternal(input, userId, tx));
        return created;
      },
      { timeout: 30_000 },
    );
    for (const b of results) await this.logAudit(userId, b.id, 'CREATE', `Bordereau ${b.numero} généré (${b.type})`);

    if (dto.type === BordereauType.CESSION_CEDANTE && affaire.type === AffaireType.FACULTATIVE) {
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
      const affaire = await this.prisma.affaire.findUnique({
        where: { id: scope.affaireId },
        select: { id: true, type: true, statut: true },
      });
      if (!affaire) throw new NotFoundException('Affaire introuvable');
      if (affaire.type !== AffaireType.FACULTATIVE) {
        throw new BadRequestException('Un bordereau de sinistre facultatif ne peut être généré que pour une affaire facultative');
      }
      if (affaire.statut !== 'PLACEMENT_REALISE') {
        throw new BadRequestException("L'affaire doit être placée pour générer un bordereau de sinistre");
      }
      affaireIds = [affaire.id];
    }
    this.assertPeriod(dto.datePeriodeDebut, dto.datePeriodeFin);

    const sinistres = await this.prisma.sinistre.findMany({
      where: { affaireId: { in: affaireIds }, statut: { in: [...CLAIM_STATUSES] as any } },
      include: {
        affaire: { include: { facultativeData: { include: { assure: true } } } },
        participations: { include: { reassureur: { select: { code: true } } } },
        payments: {
          include: {
            participations: { include: { reassureur: { select: { code: true } } } },
          },
        },
      },
    });

    const from = dto.datePeriodeDebut ? new Date(dto.datePeriodeDebut) : undefined;
    const to = dto.datePeriodeFin ? endOfDay(dto.datePeriodeFin) : undefined;
    const groups = new Map<string, {
      reassureurId: string;
      reassureurCode: string;
      year: number;
      currency: string;
      affaireId: string | null;
      anneeSouscription: number | null;
      referenceDossier: string;
      dateInception: Date | null;
      dateSurvenance: Date;
      businessLibelle: string | null;
      classeLibelle: string | null;
      ordrePct: number | string | null;
      lines: any[];
    }>();

    for (const sinistre of sinistres) {
      for (const payment of sinistre.payments) {
        if (from && payment.datePaiement < from) continue;
        if (to && payment.datePaiement > to) continue;
        const parts: Array<{
          reassureurId: string;
          reassureurCode: string;
          layerId: string | null;
          partPct: unknown;
          montantPart: unknown;
        }> = payment.participations.length
          ? payment.participations.map((p) => ({
              reassureurId: p.reassureurId,
              reassureurCode: p.reassureur.code,
              layerId: p.layerId,
              partPct: p.partPct,
              montantPart: p.montantPart,
            }))
          : sinistre.participations.map((p) => ({
              reassureurId: p.reassureurId,
              reassureurCode: p.reassureur.code,
              layerId: p.layerId,
              partPct: p.partPct,
              // exact: montant100 × part% (4-dec rate), half-away rounding
              montantPart: millimesToString(percentOf(toMillimes(payment.montant100), p.partPct as MoneyInput)),
            }));
        const year = sinistre.dateSurvenance.getFullYear();
        const currency = sinistre.affaire.currency;
        const ref = sinistre.numeroSinistreCedante ?? sinistre.numero;
        for (const part of parts) {
          const key = `${part.reassureurId}:${year}:${currency}`;
          const group = groups.get(key) ?? {
            reassureurId: part.reassureurId,
            reassureurCode: part.reassureurCode,
            year,
            currency,
            affaireId: 'affaireId' in scope ? scope.affaireId : null,
            anneeSouscription: sinistre.anneeSouscription ?? null,
            referenceDossier: ref,
            dateInception: sinistre.affaire.facultativeData?.dateEffet ?? null,
            dateSurvenance: sinistre.dateSurvenance,
            businessLibelle: sinistre.affaire.facultativeData?.assure?.raisonSociale ?? null,
            classeLibelle: sinistre.affaire.facultativeData?.branche ?? sinistre.affaire.facultativeData?.garantie ?? null,
            ordrePct: part.partPct == null ? null : String(part.partPct),
            lines: [],
          };
          group.lines.push({
            libelle: `Sinistre ${ref}`,
            sinistreId: sinistre.id,
            sinistrePaymentId: payment.id,
            sectionId: sinistre.sectionId,
            layerId: part.layerId ?? undefined,
            reassureurId: part.reassureurId,
            anneeSouscription: sinistre.anneeSouscription,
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

    // Keep the period-overlap check as an early, readable conflict. The line-level payment/reinsurer
    // unique constraint is the durable guard, including concurrent requests and unbounded periods.
    if (from && to) {
      for (const g of groups.values()) {
        const overlap = await this.prisma.bordereau.findFirst({
          where: {
            type: BordereauType.SINISTRE_FACULTATIVE,
            statut: { not: BordereauStatut.ANNULE },
            reassureurId: g.reassureurId,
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
                anneeSouscription: g.anneeSouscription,
                referenceDossier: g.referenceDossier,
                dateInception: g.dateInception,
                dateSurvenance: g.dateSurvenance,
                businessLibelle: g.businessLibelle,
                classeLibelle: g.classeLibelle,
                ordrePct: g.ordrePct,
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

  private cessionHeaderTotals(
    type: BordereauType,
    lines: any[],
  ): Pick<Prisma.BordereauUncheckedCreateInput, 'montantCommissionCedante' | 'montantCommissionArs' | 'montantNet'> {
    if (type !== BordereauType.CESSION_CEDANTE && type !== BordereauType.CESSION_REASSUREUR) {
      return {};
    }
    const financialLines = lines.filter((line) => line.isGlobal !== true);
    return {
      montantCommissionCedante: millimesToString(this.sumField(financialLines, 'commissionCedante')),
      montantCommissionArs: millimesToString(this.sumField(financialLines, 'commissionCourtage')),
      montantNet: millimesToString(this.sumField(financialLines, 'primeNette')),
    };
  }

  private buildCedanteLines(affaire: any): any[] {
    if (affaire.facultativeData) {
      const fac = affaire.facultativeData;
      if (fac.reassuranceType === ReassuranceType.NON_PROPORTIONNEL) {
        const primeBrute = toMillimes(fac.primeCedee ?? 0);
        const commissionCedante = toMillimes(fac.commissionCedante ?? 0);
        return [{
          libelle: `${affaire.numero} — ${fac.garantie ?? 'Toutes garanties'}`,
          partPct: fac.tauxCession,
          prime100: fac.prime100Pct,
          tauxCession: fac.tauxCession,
          primeBrute: millimesToString(primeBrute),
          commissionCedante: millimesToString(commissionCedante),
          commissionCourtage: '0.000',
          couverture: fac.garantie ?? undefined,
          periodeDebut: fac.dateEffet,
          periodeFin: fac.dateEcheance,
          ordre: 1,
        }];
      }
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
      const pmd = toMillimes(affaire.traiteData.pmd ?? 0);
      if (pmd <= 0n) throw new BadRequestException('Le PMD du traité doit être positif pour générer le bordereau cédante');
      if (affaire.traiteData.tauxCommissionCedante == null) {
        throw new BadRequestException('Le taux de commission cédante doit être renseigné pour générer le bordereau du traité');
      }
      const commissionCedante = percentOf(pmd, affaire.traiteData.tauxCommissionCedante as MoneyInput);
      return [{
        libelle: `${affaire.numero} — ${affaire.traiteData.referenceTraite}`,
        primeBrute: millimesToString(pmd),
        commissionCedante: millimesToString(commissionCedante),
        commissionCourtage: '0.000',
        ordre: 1,
      }];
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
          reassureurId: rp.reassureurId,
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
    if (Array.isArray(rp)) {
      return rp.map((placement: any, index: number) => {
        const section = placement.section;
        if (section.primePrevisionnelle == null) {
          throw new BadRequestException(
            `La prime prévisionnelle à 100% manque pour la section « ${section.libelle} »`,
          );
        }
        const prime100 = toMillimes(section.primePrevisionnelle);
        const primeBrute = percentOf(prime100, placement.partPct as MoneyInput);
        const tauxCommissionCedante =
          placement.tauxCommissionCedante ?? affaire.traiteData.tauxCommissionCedante;
        if (tauxCommissionCedante == null) {
          throw new BadRequestException(
            `Le taux de commission cédante manque pour la section « ${section.libelle} »`,
          );
        }
        const commissionCedante = percentOf(primeBrute, tauxCommissionCedante as MoneyInput);
        const commissionCourtage = percentOf(
          primeBrute,
          (placement.tauxCommissionArs ?? 0) as MoneyInput,
        );
        return {
          libelle: `${section.libelle} — ${placement.reassureur.code} (${placement.partPct}%)`,
          sectionId: section.id,
          reassureurId: placement.reassureurId,
          anneeSouscription: section.anneeSouscription,
          partPct: placement.partPct,
          prime100: millimesToString(prime100),
          primeBrute: millimesToString(primeBrute),
          commissionCedante: millimesToString(commissionCedante),
          commissionCourtage: millimesToString(commissionCourtage),
          primeNette: millimesToString(primeBrute - commissionCedante - commissionCourtage),
          couverture: section.libelle,
          branche: section.branche ?? undefined,
          ordre: index + 1,
        };
      });
    }
    const part = percentOf(toMillimes(affaire.traiteData?.pmd ?? 0), rp.partPct ?? 0);
    return [
      {
        libelle: `Part traité ${rp.reassureur.code} (${rp.partPct}%)`,
        reassureurId: rp.reassureurId,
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
        reassureurId: placement.reassureurId,
        priorite: line.priorite,
        portee: line.portee,
        prime100: line.primeAnnuelle,
        partPct: placement.partPct,
        primePourOrdre: placement.primePourOrdre,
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
    return lines;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // workflow
  // ───────────────────────────────────────────────────────────────────────────

  async submitForValidation(id: string, userId?: string) {
    const b = await this.prisma.bordereau.findUnique({
      where: { id },
      include: { lines: true, situation: { select: { cote: true } } },
    });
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
          await acquireContractMutationLock(tx);
          await tx.$queryRaw`SELECT "id" FROM "Bordereau" WHERE "id" = ${id} FOR UPDATE`;
          const b = await tx.bordereau.findUnique({
            where: { id },
            include: {
              cedante: { select: { id: true } },
              reassureur: { select: { id: true } },
              situation: { select: { cote: true } },
            },
          });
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

          let encaissementId: string | undefined;
          let decaissementId: string | undefined;
          let lettrageItemId: string | undefined;
          let lettrageId: string | undefined;

          if (dto.lettrageItemId) {
            if (dto.modePaiement !== 'COMPENSATION' || dto.encaissementId || dto.decaissementId) {
              throw new BadRequestException('Une compensation doit référencer uniquement un LettrageItem');
            }
            await tx.$queryRaw`SELECT "id" FROM "LettrageItem" WHERE "id" = ${dto.lettrageItemId} FOR UPDATE`;
            const item = await tx.lettrageItem.findUnique({
              where: { id: dto.lettrageItemId },
              include: {
                lettrage: { select: { id: true } },
                encaissement: { include: { bankMovement: true } },
                decaissement: { include: { bankMovement: true } },
                bordereauPayments: { select: { id: true, montant: true } },
              },
            });
            if (!item || item.bordereauId !== id) {
              throw new BadRequestException('LettrageItem incompatible avec ce bordereau');
            }
            if (item.bordereauPayments.length > 0) {
              throw new ConflictException('Ce LettrageItem est déjà affecté à un paiement');
            }
            if (item.montant.toString() !== millimesToString(amount)) {
              throw new BadRequestException('Le montant doit égaler le montant du LettrageItem');
            }
            const movement = item.encaissement ?? item.decaissement;
            if (!movement) throw new BadRequestException('LettrageItem sans mouvement financier');
            if (item.encaissement) {
              const enc = item.encaissement;
              if (!enc.isValidated || !enc.validatedAt || !enc.validatedByUserId
                || !enc.bankMovementId || !enc.bankMovement?.isReconciled) {
                throw new BadRequestException("L'encaissement du LettrageItem n'est pas confirmé bancaireement");
              }
              encaissementId = enc.id;
            } else {
              const dec = item.decaissement!;
              if (dec.statut !== 'EXECUTE' || !dec.bankMovementId || !dec.bankMovement?.isReconciled) {
                throw new BadRequestException("Le décaissement du LettrageItem n'est pas confirmé bancaireement");
              }
              decaissementId = dec.id;
            }
            if (movement.currency !== b.currency) throw new BadRequestException('Devise du mouvement incompatible avec le bordereau');
            lettrageItemId = item.id;
            lettrageId = item.lettrage.id;
          } else if (dto.modePaiement === 'COMPENSATION') {
            throw new BadRequestException('Une compensation exige lettrageItemId');
          } else if (dto.encaissementId) {
            if (dto.decaissementId) throw new BadRequestException('Un paiement ne peut référencer qu’un encaissement ou décaissement');
            if (b.type === BordereauType.CESSION_REASSUREUR
              || b.situation?.cote === 'REASSUREUR') {
              throw new BadRequestException('Un Encaissement ne peut pas payer un bordereau réassureur');
            }
            await tx.$queryRaw`SELECT "id" FROM "Encaissement" WHERE "id" = ${dto.encaissementId} FOR UPDATE`;
            const enc = await tx.encaissement.findUnique({
              where: { id: dto.encaissementId },
              include: { bankMovement: true, bordereauPayments: { select: { montant: true, bordereauId: true } } },
            });
            if (!enc) throw new NotFoundException('Encaissement introuvable');
            if (!enc.isValidated || !enc.validatedAt || !enc.validatedByUserId
              || !enc.bankMovementId || !enc.bankMovement?.isReconciled) {
              throw new BadRequestException("L'encaissement n'est pas confirmé bancaireement");
            }
            if (enc.partyType !== 'CEDANTE' || !enc.cedanteId) {
              throw new BadRequestException('Encaissement incompatible: seul un encaissement de cédante peut payer ce bordereau');
            }
            const compensationAllocation = await tx.lettrageItem.findFirst({
              where: { bordereauId: id, encaissementId: enc.id },
              select: { id: true },
            });
            if (compensationAllocation) {
              throw new BadRequestException('Ce mouvement est déjà affecté à ce bordereau via LettrageItem');
            }
            if (enc.currency !== b.currency) throw new BadRequestException('Devise incompatible avec le bordereau');
            if (enc.cedanteId !== b.cedante?.id) throw new BadRequestException('Encaissement incompatible avec la cédante du bordereau');
            const allocated = enc.bordereauPayments.reduce((sum, payment) => sum + toMillimes(payment.montant), 0n);
            const itemAllocations = await tx.lettrageItem.findMany({
              where: { encaissementId: enc.id, bordereauPayments: { some: {} } },
              select: { montant: true },
            });
            const allocatedItems = sumMillimes(itemAllocations.map((item) => toMillimes(item.montant)));
            if (allocated + allocatedItems + amount > toMillimes(enc.montant)) {
              throw new BadRequestException('Allocation dépasse le montant disponible de l’encaissement');
            }
            encaissementId = enc.id;
          } else if (dto.decaissementId) {
            if (b.type === BordereauType.CESSION_CEDANTE
              || b.situation?.cote === 'CEDANTE') {
              throw new BadRequestException('Un Décaissement ne peut pas payer un bordereau cédante');
            }
            await tx.$queryRaw`SELECT "id" FROM "Decaissement" WHERE "id" = ${dto.decaissementId} FOR UPDATE`;
            const dec = await tx.decaissement.findUnique({
              where: { id: dto.decaissementId },
              include: { bankMovement: true, bordereauPayments: { select: { montant: true } } },
            });
            if (!dec) throw new NotFoundException('Décaissement introuvable');
            if (dec.statut !== 'EXECUTE' || !dec.bankMovementId || !dec.bankMovement?.isReconciled) {
              throw new BadRequestException("Le décaissement n'est pas confirmé bancaireement");
            }
            if (dec.partyType !== 'REASSUREUR' || !dec.reassureurId) {
              throw new BadRequestException('Décaissement incompatible: seul un décaissement réassureur peut payer ce bordereau');
            }
            const compensationAllocation = await tx.lettrageItem.findFirst({
              where: { bordereauId: id, decaissementId: dec.id },
              select: { id: true },
            });
            if (compensationAllocation) {
              throw new BadRequestException('Ce mouvement est déjà affecté à ce bordereau via LettrageItem');
            }
            if (dec.currency !== b.currency) throw new BadRequestException('Devise incompatible avec le bordereau');
            if (dec.reassureurId !== b.reassureur?.id) throw new BadRequestException('Décaissement incompatible avec le réassureur du bordereau');
            const allocated = dec.bordereauPayments.reduce((sum, payment) => sum + toMillimes(payment.montant), 0n);
            const itemAllocations = await tx.lettrageItem.findMany({
              where: { decaissementId: dec.id, bordereauPayments: { some: {} } },
              select: { montant: true },
            });
            const allocatedItems = sumMillimes(itemAllocations.map((item) => toMillimes(item.montant)));
            if (allocated + allocatedItems + amount > toMillimes(dec.montant)) {
              throw new BadRequestException('Allocation dépasse le montant disponible du décaissement');
            }
            decaissementId = dec.id;
          } else {
            throw new BadRequestException('encaissementId ou decaissementId est requis');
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
              encaissementId,
              decaissementId,
              lettrageItemId,
              lettrageId,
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

  private requiredSignedDocumentType(type: BordereauType): DocumentTypeCode | null {
    switch (type) {
      case BordereauType.CESSION_CEDANTE:
        return DocumentTypeCode.BORDEREAU_CESSION_CEDANTE;
      case BordereauType.CESSION_REASSUREUR:
        return DocumentTypeCode.BORDEREAU_CESSION_REASSUREUR;
      case BordereauType.SINISTRE_FACULTATIVE:
        return DocumentTypeCode.BORDEREAU_SINISTRE_SIGNE;
      default:
        // CDC/PR24 does not define a signed-document type for other statement/invoice records.
        return null;
    }
  }

  async archive(id: string, userId?: string) {
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.bordereau.findUnique({
        where: { id },
        select: { type: true },
      });
      if (!current) this.notFound();
      const requiredDocumentType = this.requiredSignedDocumentType(current.type);
      if (requiredDocumentType) {
        const signedCount = await tx.documentLink.count({
          where: {
            bordereauId: id,
            document: { documentType: requiredDocumentType, statut: { not: DocumentStatut.REJETE } },
          },
        });
        if (signedCount === 0) {
          throw new BadRequestException('Ajoutez le bordereau contresigné dans les documents GED avant archivage');
        }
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
    const lines = isXolInvoiceType(b.type) ? deriveXolGlobalLine(b.lines ?? []) : b.lines;
    const bordereau = {
      ...buildBordereauViewModel({ ...b, lines }, { scale, now }),
      formRef: this.formReference(b.type),
    };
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
        where: {
          bordereauId: id,
          document: { documentType: ISSUED_DOCUMENT_TYPE, originalName: `${b.numero}.pdf` },
        },
        include: { document: true },
        orderBy: { createdAt: 'asc' },
      });
      if (link && this.storage.fileExists(link.document.filePath)) {
        return { buffer: await this.storage.getFileBuffer(link.document.filePath), fileName };
      }
      this.logger.error(`Issued snapshot missing for bordereau ${b.numero}`);
      throw new ServiceUnavailableException(
        `Le PDF émis de ${b.numero} est introuvable; la réimpression depuis les données courantes est interdite.`,
      );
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
    const r = await this.prisma.bordereau.findUnique({ where: { id }, select: { id: true, statut: true, numero: true } });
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
    if (RESERVED_DOCUMENT_TYPES.includes(dto.documentType)) {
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
      include: { document: { select: { documentType: true, originalName: true } } },
    });
    if (!link || link.bordereauId !== bordereauId) throw new NotFoundException('Document introuvable pour ce bordereau');
    const b = await this.assertExists(bordereauId);
    if (
      link.document.documentType === ISSUED_DOCUMENT_TYPE &&
      link.document.originalName === `${b.numero}.pdf`
    ) {
      throw new ForbiddenException("Le PDF émis est un document légal et ne peut pas être supprimé");
    }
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
    const bordereau = await this.prisma.bordereau.findUnique({
      where: { id: bordereauId },
      select: { type: true },
    });
    if (!bordereau) this.notFound();
    const requiredDocumentType = this.requiredSignedDocumentType(bordereau.type);
    if (!requiredDocumentType) return { complete: true, missing: [] };
    const signedCount = await this.prisma.documentLink.count({
      where: {
        bordereauId,
        document: { documentType: requiredDocumentType, statut: { not: DocumentStatut.REJETE } },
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
    if (filters.reassureurCode) where.reassureur = { is: { code: filters.reassureurCode } };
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
