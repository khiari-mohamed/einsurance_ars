// Exact money helpers for the Bordereaux module (BigInt millimes — never floats).
//
// The server serialises Prisma Decimals as STRINGS ("11446.620"), so every helper here accepts
// string | number. The calculation functions mirror server/src/modules/bordereaux/bordereau-calc.ts
// (same rules, same rounding) so the totals shown while typing are the totals the server will store.
// The server stays the source of truth: it re-derives everything and rejects inconsistent input.

export type MoneyValue = string | number | null | undefined;

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const THOUSAND = BigInt(1000);
const MILLION = BigInt(1000000);

const pow10 = (n: number) => BigInt(`1${'0'.repeat(n)}`);

/** Parses "1 234,5", "1234.5", 12.345 … to an integer scaled by 10^scale (half away from zero). undefined if blank/invalid. */
export function parseScaled(value: MoneyValue, scale: number): bigint | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  let text: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined;
    text = value.toFixed(scale + 3);
  } else {
    text = String(value).trim().replace(/[\s  ]/g, '').replace(',', '.');
  }
  const m = /^(-?)(\d+)(?:\.(\d*))?$/.exec(text);
  if (!m) return undefined;
  const frac = (m[3] ?? '').padEnd(scale + 1, '0');
  let scaled = BigInt(m[2]) * pow10(scale) + BigInt(frac.slice(0, scale) || '0');
  if (frac.charCodeAt(scale) >= 53) scaled += ONE; // 4th digit >= '5' → round half away from zero
  return m[1] ? -scaled : scaled;
}

/** Amount → integer millimes (1 DT = 1000). */
export const toMillimes = (value: MoneyValue): bigint | undefined => parseScaled(value, 3);

/** 12345678 → "12 345,678" (non-breaking space groups, comma decimal, always 3 decimals). */
export function formatMillimes(m: bigint): string {
  const negative = m < ZERO;
  const abs = negative ? -m : m;
  const int = (abs / THOUSAND).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const frac = (abs % THOUSAND).toString().padStart(3, '0');
  return `${negative ? '-' : ''}${int},${frac}`;
}

/** 12345678 → "12345.678" (what the API expects / stores). */
export function millimesToDecimalString(m: bigint): string {
  const negative = m < ZERO;
  const abs = negative ? -m : m;
  return `${negative ? '-' : ''}${(abs / THOUSAND).toString()}.${(abs % THOUSAND).toString().padStart(3, '0')}`;
}

/** Display amount, e.g. "11 446,620 TND". Blank/invalid → fallback. */
export function formatAmount(value: MoneyValue, currency?: string, fallback = '—'): string {
  const m = toMillimes(value);
  if (m === undefined) return fallback;
  return currency ? `${formatMillimes(m)} ${currency}` : formatMillimes(m);
}

/** 8 | "8.0000" → "8 %" ; 7.5 → "7,5 %". */
export function formatRate(value: MoneyValue, fallback = '—'): string {
  const scaled = parseScaled(value, 4);
  if (scaled === undefined) return fallback;
  const negative = scaled < ZERO;
  const abs = negative ? -scaled : scaled;
  const int = (abs / BigInt(10000)).toString();
  const frac = (abs % BigInt(10000)).toString().padStart(4, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${int}${frac ? `,${frac}` : ''} %`;
}

/** true when a typed number carries more than `scale` decimals (it would be silently rounded by the server). */
export function hasTooManyDecimals(value: number | null | undefined, scale = 3): boolean {
  if (value === null || value === undefined || !Number.isFinite(value)) return false;
  const factor = 10 ** scale;
  return Math.abs(value * factor - Math.round(value * factor)) > 1e-6;
}

/** Number to send over the wire: exactly the millimes the user typed (no float drift). */
export function toWireNumber(value: number | null | undefined): number | undefined {
  if (value === null || value === undefined) return undefined;
  const m = toMillimes(value);
  return m === undefined ? undefined : Number(millimesToDecimalString(m));
}

function roundDiv(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < ZERO;
  const abs = negative ? -numerator : numerator;
  const q = (abs * TWO + denominator) / (denominator * TWO);
  return negative ? -q : q;
}

/** percentOf(1 695,294 ; 8) = 135,624 — rate has up to 4 decimals, rounded half away from zero. */
export function percentOf(amount: bigint, rate: MoneyValue): bigint | undefined {
  const r = parseScaled(rate, 4);
  if (r === undefined) return undefined;
  return roundDiv(amount * r, MILLION);
}

// ───────────────────────────────────────────────────────────────────────────────
// Calculation rules (mirror of bordereau-calc.ts)
// ───────────────────────────────────────────────────────────────────────────────

export type BordereauFamily = 'cession' | 'claim' | 'invoice' | 'statement';

const STATEMENT_TYPES = new Set(['SITUATION_TRAITE', 'ETAT_DE_TRANSFERT', 'SITUATION_FINANCIERE']);

export function familyOf(type: string): BordereauFamily {
  if (type === 'CESSION_CEDANTE' || type === 'CESSION_REASSUREUR') return 'cession';
  if (type === 'SINISTRE_FACULTATIVE') return 'claim';
  if (STATEMENT_TYPES.has(type)) return 'statement';
  return 'invoice'; // FACTURE_DEPOT_PRIME, FACTURE_PRIME_REASSURANCE_*, NOTE_DE_CREDIT
}

export const CREDIT_COLUMNS = ['primesCedees', 'recLiberes', 'sapLiberes', 'interets'] as const;
export const DEBIT_COLUMNS = [
  'commissionCedante', 'sinistresPayes', 'recConstitues', 'sapConstitues',
  'participationsBenef', 'taxes', 'brokerage',
] as const;

export type CalcLine = Partial<Record<string, MoneyValue>>;

const m = (line: CalcLine, field: string): bigint | undefined => toMillimes(line[field]);
const mz = (line: CalcLine, field: string): bigint => m(line, field) ?? ZERO;

/** A statement line is one that uses a DEBIT/CREDIT column other than the commission. */
export function isStatementLine(line: CalcLine): boolean {
  return [...CREDIT_COLUMNS, ...DEBIT_COLUMNS.filter((c) => c !== 'commissionCedante')]
    .some((c) => (m(line, c) ?? ZERO) !== ZERO);
}

export interface LineFigure {
  /** the figure that feeds the document total (net premium, reinsurer share, or signed credit−debit) */
  net?: bigint;
  error?: string;
}

/** Net / share of one line, using the same rules as the server (ARS brokerage is only deducted for non-cédante documents). */
export function computeLineFigure(type: string, line: CalcLine): LineFigure {
  switch (familyOf(type)) {
    case 'claim': {
      let part = m(line, 'montantPart') ?? m(line, 'sinistresPayes');
      if (part === undefined) {
        const base = m(line, 'montantPaye100');
        if (base !== undefined) part = percentOf(base, line.partPct);
      }
      return part === undefined ? { error: 'Montant payé à 100 % + part (%) ou montant de la part requis' } : { net: part };
    }
    case 'statement': {
      if (isStatementLine(line)) {
        const credit = CREDIT_COLUMNS.reduce((s, c) => s + mz(line, c), ZERO);
        const debit = DEBIT_COLUMNS.reduce((s, c) => s + mz(line, c), ZERO);
        return { net: credit - debit };
      }
      const brute = m(line, 'primeBrute');
      if (brute !== undefined) return { net: brute - mz(line, 'commissionCedante') - mz(line, 'commissionCourtage') };
      return { net: m(line, 'primeNette') ?? ZERO };
    }
    default: {
      const deductCourtage = type !== 'CESSION_CEDANTE';
      const brute = m(line, 'primeBrute');
      if (brute !== undefined) {
        return { net: brute - mz(line, 'commissionCedante') - (deductCourtage ? mz(line, 'commissionCourtage') : ZERO) };
      }
      const net = m(line, 'primeNette');
      return net === undefined ? { error: 'Prime brute ou prime nette requise' } : { net };
    }
  }
}

export type SoldeDirection = 'CEDANTE_DOIT' | 'ARS_DOIT' | 'EQUILIBRE';

export interface DocumentTotals {
  /** always ≥ 0; direction is carried separately */
  total: bigint;
  direction: SoldeDirection | null;
  credit?: bigint;
  debit?: bigint;
  error?: string;
}

export function computeDocumentTotals(type: string, lines: CalcLine[]): DocumentTotals {
  const family = familyOf(type);
  if (family === 'statement') {
    const flags = lines.map(isStatementLine);
    if (flags.some(Boolean)) {
      if (!flags.every(Boolean)) {
        return {
          total: ZERO, direction: null,
          error: 'Toutes les lignes doivent utiliser les colonnes DÉBIT/CRÉDIT (ou aucune) — mélange interdit',
        };
      }
      const credit = lines.reduce((s, l) => s + CREDIT_COLUMNS.reduce((t, c) => t + mz(l, c), ZERO), ZERO);
      const debit = lines.reduce((s, l) => s + DEBIT_COLUMNS.reduce((t, c) => t + mz(l, c), ZERO), ZERO);
      const solde = credit - debit;
      return {
        total: solde < ZERO ? -solde : solde,
        direction: solde > ZERO ? 'CEDANTE_DOIT' : solde < ZERO ? 'ARS_DOIT' : 'EQUILIBRE',
        credit, debit,
      };
    }
  }
  let total = ZERO;
  for (const line of lines) {
    const figure = computeLineFigure(type, line);
    if (figure.error) return { total: ZERO, direction: null, error: figure.error };
    total += figure.net ?? ZERO;
  }
  return { total, direction: null };
}
