// Everything the PDF templates need, computed ONCE on the server with exact arithmetic,
// so templates only print strings (no maths, no number formatting in Handlebars).
//
// Existing numeric fields (commissionTotal, primeNetteTotal, …) keep their type and meaning so
// the current templates keep working; the new `*Fmt` strings are what templates should print.

import {
  MoneyInput, formatAmountFr, formatPercentFr, millimesToString, quantize, roundDiv, sumMillimes, toMillimes, toScaled,
} from '../../utils/money.util';

export const PLACEMENT_DETAILS_FALLBACK = 'AS PLACEMENT DETAILS';

const has = (v: unknown) => v !== null && v !== undefined && v !== '';

export type BordereauTemplateName = 'bordereau-cession' | 'bordereau-traite' | 'bordereau-releve' | 'bordereau-claim-payment';

export function isApprovedBordereauTemplateType(type: string): boolean {
  return [
    'CESSION_CEDANTE',
    'CESSION_REASSUREUR',
    'SITUATION_TRAITE',
    'FACTURE_DEPOT_PRIME',
    'FACTURE_PRIME_REASSURANCE_DEPOT',
    'FACTURE_PRIME_REASSURANCE_AJUSTEMENT',
    'ETAT_DE_TRANSFERT',
    'SINISTRE_FACULTATIVE',
    'NOTE_DE_CREDIT',
    'SITUATION_FINANCIERE',
  ].includes(type);
}

/**
 * Total insured capital at 100%, formatted for print ("150 000,000"), or the client's literal
 * "AS PLACEMENT DETAILS" when no capital is recorded (as on the 2024 scan).
 * Exact (BigInt) sum — was a float sum + toFixed(3), printed without thousands separators.
 */
export function formatCapitaux(lines: Array<{ capitaux100?: unknown }>, decimals: 2 | 3 = 3): string {
  const amounts = lines.filter((l) => has(l.capitaux100)).map((l) => toMillimes(l.capitaux100 as MoneyInput));
  return amounts.length ? formatAmountFr(millimesToString(sumMillimes(amounts)), decimals) : PLACEMENT_DETAILS_FALLBACK;
}

/** dd/mm/yyyy in Tunisian time ("Tunis, le 08/10/2024"). Locale-independent of the server's TZ. */
export function formatDateFr(value: Date | string | null | undefined): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Tunis', day: '2-digit', month: '2-digit', year: 'numeric',
  }).format(d);
}

const uniqueValues = (values: Array<string | null | undefined>) =>
  [...new Set(values.filter((v): v is string => Boolean(v)))];

const DRAFT_STATUSES = new Set(['BROUILLON', 'EN_VALIDATION']);
const CESSION_TYPES = new Set(['CESSION_CEDANTE', 'CESSION_REASSUREUR']);
const INVOICE_TYPES = new Set([
  'FACTURE_DEPOT_PRIME',
  'FACTURE_PRIME_REASSURANCE_DEPOT',
  'FACTURE_PRIME_REASSURANCE_AJUSTEMENT',
]);
const CREDIT_FIELDS = ['primesCedees', 'recLiberes', 'sapLiberes', 'interets'] as const;
const DEBIT_FIELDS = [
  'commissionCedante', 'sinistresPayes', 'recConstitues', 'sapConstitues',
  'participationsBenef', 'taxes', 'brokerage',
] as const;
const TOTAL_FIELDS = [
  'primeBrute', 'commissionCedante', 'commissionCourtage', 'primeNette',
  'sinistresPayes', 'recConstitues', 'sapConstitues', 'participationsBenef',
  'taxes', 'brokerage', 'primesCedees', 'recLiberes', 'sapLiberes', 'interets',
] as const;

export interface ViewModelOptions {
  scale: 2 | 3;
  now?: Date;
}

export const isXolInvoiceType = (type: string) =>
  type === 'FACTURE_DEPOT_PRIME' ||
  type === 'FACTURE_PRIME_REASSURANCE_DEPOT';

export function deriveXolGlobalLine(lines: any[]): any[] {
  const layerLines = lines.filter((line) => line.isGlobal !== true);
  if (layerLines.length === 0) return [];

  const sum = (field: 'prime100' | 'primeBrute' | 'commissionCedante' | 'commissionCourtage' | 'primeNette') =>
    millimesToString(sumMillimes(layerLines.map((line) => toMillimes(line[field] ?? 0))));
  const lastOrder = Math.max(0, ...layerLines.map((line) => Number(line.ordre ?? 0)));
  const period = layerLines.find((line) => line.periodeDebut || line.periodeFin);

  return [
    ...layerLines,
    {
      libelle: `TOTAL GLOBAL — ${layerLines.length} couche(s)`,
      isGlobal: true,
      prime100: sum('prime100'),
      primeBrute: sum('primeBrute'),
      commissionCedante: sum('commissionCedante'),
      commissionCourtage: sum('commissionCourtage'),
      primeNette: sum('primeNette'),
      periodeDebut: period?.periodeDebut,
      periodeFin: period?.periodeFin,
      ordre: lastOrder + 1,
    },
  ];
}

/** `b` is the object returned by BordereauxService.findOne(). */
export function buildBordereauViewModel(b: any, { scale, now = new Date() }: ViewModelOptions) {
  const lines: any[] = b.lines ?? [];
  const financialLines = lines.filter((line) => line.isGlobal !== true);
  const isCession = CESSION_TYPES.has(b.type);
  const isCedante = b.type === 'CESSION_CEDANTE';
  const q = (v: unknown) => quantize(toMillimes(has(v) ? (v as MoneyInput) : 0), scale);
  const fmt = (v: unknown) => (has(v) ? formatAmountFr(v as MoneyInput, scale) : '');
  const periodeDebut = b.datePeriodeDebut ?? lines.find((l) => l.periodeDebut)?.periodeDebut;
  const periodeFin = b.datePeriodeFin ?? lines.find((l) => l.periodeFin)?.periodeFin;

  // The cédante pays A − ©; ARS brokerage is deducted from the reinsurer's side only.
  const deductionOf = (l: any) => q(l.commissionCedante) + (isCedante ? 0n : q(l.commissionCourtage));

  const lineModels = lines.map((l) => ({
    ...l,
    capitauxLineDisplay: formatCapitaux([l], scale),
    capitaux100Fmt: fmt(l.capitaux100),
    primePourOrdreFmt: fmt(l.primePourOrdre),
    prime100Fmt: fmt(l.prime100),
    primeBruteFmt: fmt(l.primeBrute),
    prioriteFmt: fmt(l.priorite),
    porteeFmt: fmt(l.portee),
    commissionCedanteFmt: fmt(l.commissionCedante),
    commissionCourtageFmt: fmt(l.commissionCourtage),
    deductionFmt: isCession ? formatAmountFr(millimesToString(deductionOf(l)), scale) : '',
    primeNetteFmt: fmt(l.primeNette),
    montantPaye100Fmt: fmt(l.montantPaye100),
    montantPartFmt: fmt(l.montantPart),
    sinistresPayesFmt: fmt(l.sinistresPayes),
    recoursFmt: fmt(l.recours),
    partPctFmt: has(l.partPct) ? formatPercentFr(l.partPct) : '',
    tauxCessionFmt: has(l.tauxCession) ? formatPercentFr(l.tauxCession) : '',
    periodeLineDisplay: [l.periodeDebut ?? periodeDebut, l.periodeFin ?? periodeFin]
      .filter(has)
      .map((value) => formatDateFr(value))
      .join(' — '),
    installmentCount: Array.isArray(l.installments) ? l.installments.length : 0,
    installments: Array.isArray(l.installments)
      ? l.installments.map((installment: Record<string, unknown>) => ({
          ...installment,
          dateEcheanceFmt: formatDateFr(installment.dateEcheance as string | undefined),
          primeBruteFmt: fmt(installment.primeBrute),
          commissionCedanteFmt: fmt(installment.commissionCedante),
          commissionCourtageFmt: fmt(installment.commissionCourtage),
          primeNetteFmt: fmt(installment.primeNette),
        }))
      : [],
    soldeLineFmt: formatAmountFr(
      millimesToString(
        sumMillimes(CREDIT_FIELDS.map((field) => q(l[field]))) -
        sumMillimes(DEBIT_FIELDS.map((field) => q(l[field]))),
      ),
      scale,
    ),
  }));

  // Printed totals are derived from the ROUNDED printed lines so a reader can re-add the page.
  const primeDue = sumMillimes(financialLines.map((l) => q(l.primeBrute)));
  const deductions = sumMillimes(financialLines.map(deductionOf));
  const derivedNet = primeDue - deductions;
  const sumOfLineNets = sumMillimes(financialLines.map((l) => q(l.primeNette)));
  const courtage = sumMillimes(financialLines.map((l) => q(l.commissionCourtage)));
  // ARS brokerage rate = Z / A × 100, 4 decimals (exact integer maths).
  const rate1e4 = primeDue > 0n ? roundDiv(courtage * 1_000_000n, primeDue) : 0n;
  const courtageRate =
    primeDue > 0n ? formatPercentFr(`${rate1e4 / 10_000n}.${(rate1e4 % 10_000n).toString().padStart(4, '0')}`) : '';

  const orderShares = [...new Set(financialLines.map((l) => {
    if (!has(l.partPct)) return null;
    const scaled = toScaled(l.partPct as MoneyInput, 4);
    const whole = scaled / 10_000n;
    const fraction = (scaled % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
    return `${whole}${fraction ? '.' + fraction : ''}`;
  }).filter(Boolean))] as string[];

  const isDraft = DRAFT_STATUSES.has(b.statut);
  // A draft prints today's date; an issued document prints its FIXED emission date, so a
  // reprint next year still says "Tunis, le 08/10/2024" (the old code printed `new Date()`).
  const printDate = isDraft ? now : (b.dateEnvoi ?? b.dateEmission) ?? now;
  const sumField = (field: string) => sumMillimes(financialLines.map((line) => q(line[field])));
  const totals: Record<string, string> = {};
  for (const field of TOTAL_FIELDS) {
    totals[field] = formatAmountFr(millimesToString(sumField(field)), scale);
  }
  const statementBalance =
    sumMillimes(CREDIT_FIELDS.map((field) => sumField(field))) -
    sumMillimes(DEBIT_FIELDS.map((field) => sumField(field)));
  const periodStart = periodeDebut ? formatDateFr(periodeDebut) : '';
  const periodEnd = periodeFin ? formatDateFr(periodeFin) : '';

  return {
    ...b,
    lines: lineModels,
    referenceDossierDisplay: b.referenceDossier ?? null,
    numeroCompteExterneDisplay: b.numeroCompteExterne ?? null,
    dateInceptionDisplay: b.dateInception ? formatDateFr(b.dateInception) : '',
    dateSurvenanceDisplay: b.dateSurvenance ? formatDateFr(b.dateSurvenance) : '',
    anneeSouscriptionDisplay: b.anneeSouscription ?? b.exercice ?? null,
    businessLibelleDisplay: b.businessLibelle ?? '',
    classeLibelleDisplay: b.classeLibelle ?? '',

    // ── backward-compatible display fields ──────────────────────────────
    assureDisplay:
      lines.find((l) => l.assure)?.assure ?? b.affaire?.facultativeData?.assure?.raisonSociale ?? '—',
    cedanteDisplay: b.cedante?.raisonSociale ?? b.affaire?.cedante?.raisonSociale ?? '—',
    reassureurDisplay: b.reassureur?.raisonSociale ?? b.reassureurCode ?? '—',
    orderDisplay: orderShares.length ? orderShares.map((v) => formatPercentFr(v)).join(' / ') : '—',
    couvertureDisplay:
      uniqueValues([
        ...lines.map((l) => l.couverture),
        b.affaire?.facultativeData?.garantie,
        b.affaire?.traiteData?.garantie,
      ]).join(' / ') || '—',
    capitauxDisplay: formatCapitaux(lines, scale),
    commissionTotal: Number(millimesToString(deductions)),
    primeNetteTotal: Number(millimesToString(sumOfLineNets)),
    periodeDebutDisplay: periodeDebut,
    periodeFinDisplay: periodeFin,
    periodeDisplay: [periodStart, periodEnd].filter(Boolean).join(' — '),
    totals,
    soldeStatementFmt: formatAmountFr(millimesToString(statementBalance), scale),
    soldeDirectionLabel: (() => {
      switch (b.soldeDirection) {
        case 'CEDANTE_DOIT': return 'CÉDANTE DOIT';
        case 'ARS_DOIT': return 'ARS DOIT';
        case 'ARS_DOIT_REASSUREUR': return 'ARS DOIT AU RÉASSUREUR';
        case 'REASSUREUR_DOIT': return 'RÉASSUREUR DOIT';
        case 'EQUILIBRE': return 'ÉQUILIBRÉ';
        default: return statementBalance === 0n ? 'ÉQUILIBRÉ' : '';
      }
    })(),
    isInvoice: INVOICE_TYPES.has(b.type),
    isAjustement: b.type === 'FACTURE_PRIME_REASSURANCE_AJUSTEMENT',
    isCedante,
    hasInstallments: financialLines.some((line) => Array.isArray(line.installments) && line.installments.length > 0),
    montantEnLettresUpper: String(b.montantEnLettres ?? '').toLocaleUpperCase('fr-FR'),

    // ── new print-ready fields ──────────────────────────────────────────
    amountScale: scale,
    primeDueFmt: formatAmountFr(millimesToString(primeDue), scale),
    deductionTotalFmt: formatAmountFr(millimesToString(deductions), scale),
    commissionTotalFmt: formatAmountFr(millimesToString(deductions), scale),
    commissionCourtageTotalFmt: formatAmountFr(millimesToString(courtage), scale),
    commissionCourtageRateFmt: courtageRate, // PR 24: ARS rate + amount must appear on the reinsurer bordereau
    primeNetteDisplayFmt: formatAmountFr(millimesToString(isCession ? derivedNet : sumOfLineNets), scale),
    montantTotalFmt: has(b.montantTotal) ? formatAmountFr(b.montantTotal, scale) : '',
    montantRegleFmt: has(b.montantRegle) ? formatAmountFr(b.montantRegle, scale) : '',
    soldeFmt: has(b.montantTotal)
      ? formatAmountFr(millimesToString(toMillimes(b.montantTotal) - toMillimes(b.montantRegle ?? 0)), scale)
      : '',
    /** false ⇒ the printed lines do not foot; the caller should refuse to issue. */
    footingOk: !isCession || derivedNet === sumOfLineNets,

    // ── lifecycle marks ─────────────────────────────────────────────────
    isDraft,
    isAnnule: b.statut === 'ANNULE',
    dateEmissionDisplay: formatDateFr(printDate),
    generatedAt: formatDateFr(printDate), // existing templates print {{generatedAt}} after "Tunis, le"
    // "ANNULE ET REMPLACE" box on the client scan: printed on the replacement, naming what it replaces.
    annuleEtRemplaceNumero: b.supersedes?.numero ?? null,
    replacedByNumero: (b.replacements ?? []).find((r: any) => r.statut !== 'ANNULE')?.numero ?? null,
  };
}
