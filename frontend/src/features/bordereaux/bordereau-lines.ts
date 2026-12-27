// Form-state model, validation and wire mapping for bordereau lines (no JSX — unit-testable).
import type { BordereauLine, BordereauLineInput, BordereauInstallment } from '../../types/bordereau.types';
import {
  CalcLine, computeDocumentTotals, computeLineFigure, familyOf, hasTooManyDecimals, millimesToDecimalString, parseScaled, toMillimes, toWireNumber,
  BordereauFamily,
} from '../../lib/bordereau-money';

export const MAX_LINES = 500;
export const MAX_INSTALLMENTS = 100;

export const MONEY_KEYS = [
  'priorite', 'portee', 'capitaux100', 'prime100', 'primeBrute', 'commissionCedante', 'commissionCourtage', 'primeNette',
  'montantPaye100', 'montantPart', 'sinistresPayes', 'recConstitues', 'sapConstitues', 'participationsBenef', 'taxes',
  'brokerage', 'primesCedees', 'recLiberes', 'sapLiberes', 'interets',
] as const;
export const RATE_KEYS = ['tauxCession', 'partPct'] as const;
export type MoneyKey = (typeof MONEY_KEYS)[number];
export type RateKey = (typeof RATE_KEYS)[number];
export type NumKey = MoneyKey | RateKey;

/** Which numeric columns are meaningful for each document family (everything else is dropped from the payload). */
export const FAMILY_NUM_KEYS: Record<BordereauFamily, readonly NumKey[]> = {
  cession: ['capitaux100', 'prime100', 'tauxCession', 'primeBrute', 'commissionCedante', 'commissionCourtage', 'primeNette'],
  claim: ['montantPaye100', 'partPct', 'montantPart'],
  invoice: ['priorite', 'portee', 'prime100', 'partPct', 'primeBrute', 'commissionCedante', 'commissionCourtage', 'primeNette'],
  statement: [
    'commissionCedante', 'sinistresPayes', 'recConstitues', 'sapConstitues', 'participationsBenef', 'taxes', 'brokerage',
    'primesCedees', 'recLiberes', 'sapLiberes', 'interets',
  ],
};

export interface InstallmentForm {
  key: string;
  dateEcheance: string;
  primeBrute?: number | string;
  commissionCedante?: number | string;
  commissionCourtage?: number | string;
}

export interface LineForm {
  key: string;
  libelle: string;
  numeroSinistre: string;
  assure: string;
  branche: string;
  dateSinistre: string;
  couverture: string;
  periodeDebut: string;
  periodeFin: string;
  num: Partial<Record<NumKey, number | string>>;
  installments: InstallmentForm[];
}

let seq = 0;
export const nextKey = (prefix = 'k') => `${prefix}${++seq}`;

export const emptyLineForm = (): LineForm => ({
  key: nextKey('l'), libelle: '', numeroSinistre: '', assure: '', branche: '', dateSinistre: '',
  couverture: '', periodeDebut: '', periodeFin: '', num: {}, installments: [],
});

export const emptyInstallment = (): InstallmentForm => ({ key: nextKey('i'), dateEcheance: '' });

const day = (v?: string | null) => (v ? String(v).slice(0, 10) : '');
const numOf = (v: unknown): number | string | undefined => {
  if (v === null || v === undefined || v === '') return undefined;
  const millimes = toMillimes(v as number | string);
  if (millimes === undefined) return undefined;
  return millimesToDecimalString(millimes);
};

/** Server line (money as numeric strings) → editable form state. */
export function lineFormFromServer(line: BordereauLine): LineForm {
  const num: Partial<Record<NumKey, number | string>> = {};
  for (const k of [...MONEY_KEYS, ...RATE_KEYS]) {
    const n = numOf((line as unknown as Record<string, unknown>)[k]);
    if (n !== undefined) num[k] = n;
  }
  return {
    key: nextKey('l'),
    libelle: line.libelle ?? '',
    numeroSinistre: line.numeroSinistre ?? '',
    assure: line.assure ?? '',
    branche: line.branche ?? '',
    dateSinistre: day(line.dateSinistre),
    couverture: line.couverture ?? '',
    periodeDebut: day(line.periodeDebut),
    periodeFin: day(line.periodeFin),
    num,
    installments: (Array.isArray(line.installments) ? line.installments : []).map((i: BordereauInstallment) => ({
      key: nextKey('i'),
      dateEcheance: day(i.dateEcheance),
      primeBrute: numOf(i.primeBrute),
      commissionCedante: numOf(i.commissionCedante),
      commissionCourtage: numOf(i.commissionCourtage),
    })),
  };
}

/** Values the calc helpers understand (numbers → exact millimes). Drops columns foreign to the family. */
export function calcLineOf(type: string, line: LineForm): CalcLine {
  const allowed = new Set<string>(FAMILY_NUM_KEYS[familyOf(type)]);
  const out: CalcLine = {};
  for (const [k, v] of Object.entries(line.num)) if (allowed.has(k) && v !== undefined) out[k] = v;
  // net is derived whenever a gross premium is present
  if (out.primeBrute !== undefined && familyOf(type) !== 'statement') delete out.primeNette;
  return out;
}

const deductsCourtage = (type: string) => type !== 'CESSION_CEDANTE';

/** Net of one instalment (same rule as the line). */
export function installmentNet(type: string, i: InstallmentForm): bigint | undefined {
  const brute = toMillimes(i.primeBrute);
  if (brute === undefined) return undefined;
  const zero = BigInt(0);
  return brute - (toMillimes(i.commissionCedante) ?? zero) - (deductsCourtage(type) ? toMillimes(i.commissionCourtage) ?? zero : zero);
}

/** Libellé actually sent: claims may be labelled by claim number / insured. */
export function effectiveLibelle(type: string, line: LineForm): string {
  const own = line.libelle.trim();
  if (own) return own;
  if (familyOf(type) === 'claim') return [line.numeroSinistre.trim(), line.assure.trim()].filter(Boolean).join(' — ');
  return '';
}

export const isBlankLine = (type: string, line: LineForm) =>
  effectiveLibelle(type, line) === '' && Object.values(line.num).every((v) => v === undefined) && line.installments.length === 0;

/** Lines that will be submitted (completely empty rows are ignored). */
export const submittableLines = (type: string, lines: LineForm[]) => lines.filter((l) => !isBlankLine(type, l));

// ───────────────────────────────────────────────────────────────────────────────
// validation
// ───────────────────────────────────────────────────────────────────────────────

const LABELS: Partial<Record<NumKey, string>> = {
  priorite: 'Priorité', portee: 'Portée', capitaux100: 'Capitaux 100 %', prime100: 'Prime 100 %', primeBrute: 'Prime brute',
  commissionCedante: 'Commission cédante', commissionCourtage: 'Commission de courtage', primeNette: 'Prime nette',
  montantPaye100: 'Montant payé 100 %', montantPart: 'Part du réassureur', sinistresPayes: 'Sinistres payés',
  recConstitues: 'REC constituées', sapConstitues: 'SAP constitués', participationsBenef: 'Part. bénéficiaires', taxes: 'Taxes',
  brokerage: 'Courtage', primesCedees: 'Primes cédées', recLiberes: 'REC libérés', sapLiberes: 'SAP libérés', interets: 'Intérêts',
  tauxCession: 'Taux de cession', partPct: 'Part (%)',
};
export const numLabel = (k: NumKey) => LABELS[k] ?? k;

export function validateLines(type: string, lines: LineForm[]): string[] {
  const errors: string[] = [];
  const rows = submittableLines(type, lines);
  if (rows.length === 0) return ['Ajoutez au moins une ligne.'];
  if (rows.length > MAX_LINES) errors.push(`Maximum ${MAX_LINES} lignes par bordereau.`);

  const family = familyOf(type);
  const allowed = FAMILY_NUM_KEYS[family];

  rows.forEach((line, index) => {
    const where = `Ligne ${index + 1}`;
    if (effectiveLibelle(type, line) === '') errors.push(`${where} : libellé requis.`);
    if (line.libelle.length > 500) errors.push(`${where} : libellé trop long (500 caractères maximum).`);

    for (const k of allowed) {
      const v = line.num[k];
      if (v === undefined) continue;
      if ((RATE_KEYS as readonly string[]).includes(k)) {
        const rate = parseScaled(v, 4);
        if (rate === undefined || rate < 0n || rate > 1_000_000n) errors.push(`${where} : ${numLabel(k)} doit être compris entre 0 et 100.`);
        if (hasTooManyDecimals(v, 4)) errors.push(`${where} : ${numLabel(k)} — 4 décimales maximum.`);
      } else if (hasTooManyDecimals(v, 3)) {
        errors.push(`${where} : ${numLabel(k)} — 3 décimales maximum.`);
      }
    }
    if (line.periodeDebut && line.periodeFin && line.periodeDebut > line.periodeFin) {
      errors.push(`${where} : la période de début doit précéder la période de fin.`);
    }

    const figure = computeLineFigure(type, calcLineOf(type, line));
    if (figure.error && family !== 'statement') errors.push(`${where} : ${figure.error}.`);

    // instalment schedule (XOL invoices)
    if (line.installments.length > 0) {
      if (family !== 'invoice') errors.push(`${where} : un calendrier de tranches n'est possible que sur une facture.`);
      if (line.installments.length > MAX_INSTALLMENTS) errors.push(`${where} : ${MAX_INSTALLMENTS} tranches maximum.`);
      let previous = '';
      line.installments.forEach((inst, n) => {
        const t = `${where}, tranche ${n + 1}`;
        if (!inst.dateEcheance) errors.push(`${t} : date d'échéance requise.`);
        else if (previous && inst.dateEcheance <= previous) errors.push(`${t} : les échéances doivent être strictement croissantes.`);
        previous = inst.dateEcheance || previous;
        if (inst.primeBrute === undefined) errors.push(`${t} : prime brute requise.`);
        for (const f of ['primeBrute', 'commissionCedante', 'commissionCourtage'] as const) {
          if (hasTooManyDecimals(inst[f], 3)) errors.push(`${t} : ${numLabel(f)} — 3 décimales maximum.`);
        }
      });
      const zero = BigInt(0);
      const sum = (pick: (i: InstallmentForm) => bigint) => line.installments.reduce((s, i) => s + pick(i), zero);
      const checks: Array<[string, bigint, bigint | undefined]> = [
        ['prime brute', sum((i) => toMillimes(i.primeBrute) ?? zero), toMillimes(line.num.primeBrute)],
        ['commission cédante', sum((i) => toMillimes(i.commissionCedante) ?? zero), toMillimes(line.num.commissionCedante) ?? zero],
        ['commission de courtage', sum((i) => toMillimes(i.commissionCourtage) ?? zero), toMillimes(line.num.commissionCourtage) ?? zero],
        ['prime nette', sum((i) => installmentNet(type, i) ?? zero), figure.net],
      ];
      for (const [label, installmentTotal, lineTotal] of checks) {
        if (lineTotal === undefined) errors.push(`${where} : renseignez la ${label} de la ligne (elle doit égaler la somme des tranches).`);
        else if (installmentTotal !== lineTotal) errors.push(`${where} : la somme des tranches (${label}) ne correspond pas au total de la ligne.`);
      }
    }
  });

  const totals = computeDocumentTotals(type, rows.map((l) => calcLineOf(type, l)));
  if (totals.error && family === 'statement') errors.push(totals.error + '.');
  return errors;
}

// ───────────────────────────────────────────────────────────────────────────────
// wire mapping (whitelist: the API rejects unknown properties)
// ───────────────────────────────────────────────────────────────────────────────

export function toLinePayloads(type: string, lines: LineForm[]): BordereauLineInput[] {
  const family = familyOf(type);
  const allowed = new Set<string>(FAMILY_NUM_KEYS[family]);

  return submittableLines(type, lines).map((line, index) => {
    const out: Record<string, unknown> = { libelle: effectiveLibelle(type, line), ordre: index + 1 };
    const text = (key: string, value: string) => { if (value.trim()) out[key] = value.trim(); };

    if (family === 'claim') {
      text('numeroSinistre', line.numeroSinistre); text('assure', line.assure); text('branche', line.branche);
      if (line.dateSinistre) out.dateSinistre = line.dateSinistre;
    } else {
      text('couverture', line.couverture);
      if (line.periodeDebut) out.periodeDebut = line.periodeDebut;
      if (line.periodeFin) out.periodeFin = line.periodeFin;
    }

    const calc = calcLineOf(type, line);
    for (const [k, v] of Object.entries(line.num)) {
      if (!allowed.has(k) || v === undefined) continue;
      // net is derived by the server whenever a gross premium is present
      if (k === 'primeNette' && calc.primeBrute !== undefined && family !== 'statement') continue;
      out[k] = toWireNumber(v);
    }

    if (line.installments.length > 0 && family === 'invoice') {
      const zero = 0;
      if (out.commissionCedante === undefined) out.commissionCedante = zero;
      if (out.commissionCourtage === undefined) out.commissionCourtage = zero;
      out.installments = line.installments.map((inst, n) => {
        const net = installmentNet(type, inst);
        return {
          numeroTranche: n + 1,
          dateEcheance: inst.dateEcheance,
          primeBrute: toWireNumber(inst.primeBrute) ?? 0,
          commissionCedante: toWireNumber(inst.commissionCedante) ?? 0,
          commissionCourtage: toWireNumber(inst.commissionCourtage) ?? 0,
          primeNette: net === undefined ? '0.000' : millimesToDecimalString(net),
        };
      });
    }
    return out as unknown as BordereauLineInput;
  });
}
