// Pure (framework-free) bordereau arithmetic. No Nest, no Prisma — so it is
// unit-testable and shared by create / update / generate / replace, which
// previously each re-implemented (and diverged on) the same maths with floats.
//
// Business rules encoded here (all traceable to the client PDFs / CDC):
//   CESSION_CEDANTE     net = prime cédée (A) − commission cédante (©)          [CDC §VI a, entry 1: 41130000 debit (A)−©]
//   CESSION_REASSUREUR  net = A − © − commission ARS (Z)                         [reinsurer net, matches the client scan: 18 314,59 − 6 867,97 = 11 446,62]
//   SINISTRE_FACULTATIVE total = Σ reinsurer share of claims paid
//   Statement types     solde = Σ CREDIT − Σ DEBIT  (CDC "Soldes Cédante = CREDIT − DEBIT")
//                       CREDIT: primesCedees, recLiberes, sapLiberes, interets
//                       DEBIT : commissionCedante("Comm"), sinistresPayes, recConstitues,
//                               sapConstitues, participationsBenef, taxes, brokerage
//                       CEDANTE side: credit > debit → ARS_DOIT; debit > credit → CEDANTE_DOIT
//                       REASSUREUR side: credit > debit → ARS_DOIT_REASSUREUR; debit > credit → REASSUREUR_DOIT
//   Invoice-like types  total = Σ net (net = brute − commissions)

import {
  MoneyInput, absMillimes, millimesToString, percentOf, quantize, sumMillimes, toMillimes, toScaled,
} from '../../utils/money.util';

export type BordereauTypeName =
  | 'CESSION_CEDANTE'
  | 'CESSION_REASSUREUR'
  | 'SINISTRE_FACULTATIVE'
  | 'SITUATION_TRAITE'
  | 'FACTURE_DEPOT_PRIME'
  | 'NOTE_DE_CREDIT'
  | 'ETAT_DE_TRANSFERT'
  | 'SITUATION_FINANCIERE'
  | 'FACTURE_PRIME_REASSURANCE_DEPOT'
  | 'FACTURE_PRIME_REASSURANCE_AJUSTEMENT';

export type SituationCoteName = 'CEDANTE' | 'REASSUREUR';
export type SoldeDirectionName =
  | 'CEDANTE_DOIT'
  | 'ARS_DOIT'
  | 'ARS_DOIT_REASSUREUR'
  | 'REASSUREUR_DOIT'
  | 'EQUILIBRE';

export class BordereauCalcError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BordereauCalcError';
  }
}

/** Types that may be a DEBIT/CREDIT statement (netting). */
export const STATEMENT_TYPES: ReadonlySet<BordereauTypeName> = new Set<BordereauTypeName>([
  'SITUATION_TRAITE',
  'ETAT_DE_TRANSFERT',
  'SITUATION_FINANCIERE',
]);

/** Types whose total is Σ net premium (invoice / credit note). */
export const INVOICE_TYPES: ReadonlySet<BordereauTypeName> = new Set<BordereauTypeName>([
  'FACTURE_DEPOT_PRIME',
  'FACTURE_PRIME_REASSURANCE_DEPOT',
  'FACTURE_PRIME_REASSURANCE_AJUSTEMENT',
  'NOTE_DE_CREDIT',
]);

export const CREDIT_COLUMNS = ['primesCedees', 'recLiberes', 'sapLiberes', 'interets'] as const;
export const DEBIT_COLUMNS = [
  'commissionCedante', 'sinistresPayes', 'recConstitues', 'sapConstitues',
  'participationsBenef', 'taxes', 'brokerage',
] as const;

export const MONEY_FIELDS = [
  'priorite', 'portee', 'capitaux100', 'prime100', 'primePourOrdre', 'primeBrute',
  'commissionCedante', 'commissionCourtage', 'primeNette',
  'montantPaye100', 'montantPart', 'sinistresPayes', 'recConstitues', 'sapConstitues',
  'participationsBenef', 'taxes', 'brokerage', 'primesCedees', 'recLiberes', 'sapLiberes', 'interets', 'recours',
] as const;
export const RATE_FIELDS = ['tauxCession', 'partPct'] as const;

export type RawLine = Partial<Record<(typeof MONEY_FIELDS)[number] | (typeof RATE_FIELDS)[number], MoneyInput>>
  & Record<string, unknown>;

/** Bordereau documents use the client-required three-decimal display scale. */
export function resolveAmountScale(): 3 {
  return 3;
}

const has = (v: unknown) => v !== null && v !== undefined && v !== '';

function isStatementLine(l: RawLine): boolean {
  return [...CREDIT_COLUMNS, ...DEBIT_COLUMNS.filter((c) => c !== 'commissionCedante')]
    .some((c) => has(l[c]) && toMillimes(l[c] as MoneyInput) !== 0n);
}

export interface NormalisedLine {
  /** every money field as a 3-decimal string (or undefined), rates as 4-decimal strings */
  [field: string]: unknown;
}

/**
 * Quantises every monetary field to the document scale, derives missing
 * figures and enforces the footing identity. Returns a copy; the input is not mutated.
 */
export function normaliseLine(
  type: BordereauTypeName,
  line: RawLine,
  scale: 2 | 3,
  index = 0,
): NormalisedLine {
  const where = `Ligne ${index + 1}`;
  const out: NormalisedLine = { ...line };
  const m: Record<string, bigint | undefined> = {};

  try {
    for (const f of MONEY_FIELDS) {
      m[f] = has(line[f]) ? quantize(toMillimes(line[f] as MoneyInput), scale) : undefined;
    }
    for (const f of RATE_FIELDS) {
      if (has(line[f])) {
        const r = toScaled(line[f] as MoneyInput, 4);
        if (r < 0n || r > 1_000_000n) throw new BordereauCalcError(`${where}: ${f} doit être compris entre 0 et 100`);
        out[f] = `${r / 10_000n}.${(r % 10_000n).toString().padStart(4, '0')}`;
      }
    }
  } catch (e) {
    if (e instanceof BordereauCalcError) throw e;
    throw new BordereauCalcError(`${where}: ${(e as Error).message}`);
  }

  const tol = scale === 2 ? 10n : 1n; // 1 unit of the last printed decimal

  switch (type) {
    case 'CESSION_CEDANTE':
    case 'CESSION_REASSUREUR':
    case 'FACTURE_DEPOT_PRIME':
    case 'FACTURE_PRIME_REASSURANCE_DEPOT':
    case 'FACTURE_PRIME_REASSURANCE_AJUSTEMENT':
    case 'NOTE_DE_CREDIT': {
      // ARS brokerage is deducted from the *reinsurer's* net only; the cédante pays A − ©.
      const deductCourtage = type !== 'CESSION_CEDANTE';
      if (m.primeBrute !== undefined) {
        const expected =
          m.primeBrute - (m.commissionCedante ?? 0n) - (deductCourtage ? (m.commissionCourtage ?? 0n) : 0n);
        if (m.primeNette === undefined) {
          m.primeNette = expected;
        } else if (absMillimes(m.primeNette - expected) > tol) {
          throw new BordereauCalcError(
            `${where}: prime nette (${millimesToString(m.primeNette)}) incohérente — attendu ` +
            `${millimesToString(expected)} (= prime brute − commission cédante` +
            `${deductCourtage ? ' − commission de courtage' : ''})`,
          );
        }
      } else if (m.primeNette === undefined) {
        throw new BordereauCalcError(`${where}: prime brute ou prime nette requise`);
      }
      break;
    }
    case 'SINISTRE_FACULTATIVE': {
      if (m.montantPart === undefined && m.sinistresPayes !== undefined) m.montantPart = m.sinistresPayes;
      if (m.montantPart === undefined && m.montantPaye100 !== undefined && has(line.partPct)) {
        m.montantPart = quantize(percentOf(m.montantPaye100, line.partPct as MoneyInput), scale);
      }
      if (m.montantPart === undefined) {
        throw new BordereauCalcError(`${where}: montant de la part du réassureur requis`);
      }
      if (m.sinistresPayes === undefined) m.sinistresPayes = m.montantPart;
      else if (absMillimes(m.sinistresPayes - m.montantPart) > tol) {
        throw new BordereauCalcError(`${where}: sinistres payés et part du réassureur doivent être égaux`);
      }
      break;
    }
    default: {
      // Statement types: either DEBIT/CREDIT columns, or (invoice-shaped) prime nette.
      if (m.primeNette === undefined && m.primeBrute !== undefined) {
        m.primeNette = m.primeBrute - (m.commissionCedante ?? 0n) - (m.commissionCourtage ?? 0n);
      }
    }
  }

  for (const f of MONEY_FIELDS) {
    const v = m[f];
    if (v !== undefined) out[f] = millimesToString(v);
  }
  return out;
}

export interface Totals {
  /** 3-decimal string, ALWAYS ≥ 0 (direction is carried by soldeDirection) */
  montantTotal: string;
  soldeDirection: SoldeDirectionName | null;
  /** credit − debit for statements (signed, 3-decimal string), else null */
  soldeSigned: string | null;
}

export function computeTotals(
  type: BordereauTypeName,
  lines: NormalisedLine[],
  cote: SituationCoteName = 'CEDANTE',
): Totals {
  const getM = (l: NormalisedLine, f: string): bigint => (has(l[f]) ? toMillimes(l[f] as MoneyInput) : 0n);
  const financialLines = lines.filter((line) => line.isGlobal !== true);

  if (type === 'SINISTRE_FACULTATIVE') {
    return {
      montantTotal: millimesToString(sumMillimes(financialLines.map((l) => getM(l, 'montantPart')))),
      soldeDirection: null,
      soldeSigned: null,
    };
  }

  if (STATEMENT_TYPES.has(type)) {
    const statementFlags = financialLines.map((l) => isStatementLine(l as RawLine));
    const anyStatement = statementFlags.some(Boolean);
    if (anyStatement) {
      if (!statementFlags.every(Boolean)) {
        throw new BordereauCalcError(
          'Toutes les lignes doivent utiliser les colonnes DÉBIT/CRÉDIT (ou aucune) — mélange interdit',
        );
      }
      const credit = sumMillimes(financialLines.flatMap((l) => CREDIT_COLUMNS.map((c) => getM(l, c))));
      const debit = sumMillimes(financialLines.flatMap((l) => DEBIT_COLUMNS.map((c) => getM(l, c))));
      const solde = credit - debit;
      const direction: SoldeDirectionName = solde > 0n
        ? (cote === 'REASSUREUR' ? 'ARS_DOIT_REASSUREUR' : 'ARS_DOIT')
        : solde < 0n
          ? (cote === 'REASSUREUR' ? 'REASSUREUR_DOIT' : 'CEDANTE_DOIT')
          : 'EQUILIBRE';
      return {
        montantTotal: millimesToString(absMillimes(solde)),
        soldeDirection: direction,
        soldeSigned: millimesToString(solde),
      };
    }
  }

  // Cessions, invoices, credit notes and statement-types entered invoice-style.
  return {
    montantTotal: millimesToString(sumMillimes(financialLines.map((l) => getM(l, 'primeNette')))),
    soldeDirection: null,
    soldeSigned: null,
  };
}
