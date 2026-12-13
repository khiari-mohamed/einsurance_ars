import { CommissionMode } from '../types/affaire.types';
import type { NonProportionalLineInput } from '../types/affaire.types';

export const round3 = (n: number): number => Math.round(n * 1000) / 1000;

export interface RubriqueLineInput {
  key: string;
  partPct: number;
  tauxCommissionCedante?: number;
  commissionMode?: CommissionMode;
  tauxCommissionArs?: number;
  commissionForfait?: number;
}

export interface RubriqueLine {
  key: string;
  partPct: number;
  primeCedee: number;
  commissionCedante: number;
  commissionArs: number;
  primeNetteCedante: number;
  primeNetteReassureur: number;
}

export interface RubriqueTotals {
  partPct: number;
  primeCedee: number;
  commissionCedante: number;
  commissionArs: number;
  primeNetteCedante: number;
  primeNetteReassureur: number;
}

export interface NonProportionalPlacementSummaryInput {
  reassureurId: string;
  partPct: number;
  isLeader?: boolean;
  tauxCommissionCedante?: number | null;
  tauxCommissionArs?: number | null;
  commissionMode?: CommissionMode | null;
  commissionForfait?: number | null;
  reassureur?: { id?: string; raisonSociale?: string; code?: string };
}

export interface NonProportionalLayerSummaryInput {
  ordre?: number;
  priorite: number;
  pmd: number;
  portee: number;
  epi?: number | null;
  tauxPrime?: number | null;
  primeAnnuelle?: number | null;
  tauxCommissionCedante?: number | null;
  tauxCommissionArs?: number | null;
  placements?: NonProportionalPlacementSummaryInput[];
}

export interface NonProportionalPlacementResult {
  key: string;
  reassureurId: string;
  partPct: number;
  isLeader: boolean;
  commissionMode: CommissionMode;
  tauxCommissionCedante: number;
  tauxCommissionArs?: number;
  primePourOrdre: number;
  commissionCedante: number;
  commissionArs: number;
  primeNetteCedante: number;
  primeNetteReassureur: number;
}

export interface NonProportionalLayerResult {
  key: string;
  ordre: number;
  priorite: number;
  pmd: number;
  portee: number;
  epi?: number | null;
  tauxPrime?: number | null;
  primeAnnuelle: number;
  placements: NonProportionalPlacementResult[];
  totals: {
    partPct: number;
    primePourOrdre: number;
    commissionCedante: number;
    commissionArs: number;
    primeNetteCedante: number;
    primeNetteReassureur: number;
  };
}

export function nonProportionalPremiumBase(
  line: Pick<NonProportionalLineInput, 'epi' | 'tauxPrime' | 'primeAnnuelle'>,
): number {
  if (line.epi != null && line.tauxPrime != null) {
    return round3(Number(line.epi) * Number(line.tauxPrime) / 100);
  }
  return round3(Number(line.primeAnnuelle) || 0);
}

/** Mirrors the backend's XOL premium and per-placement commission calculation. */
export function computeNonProportionalRubriques(
  lines: NonProportionalLayerSummaryInput[],
): NonProportionalLayerResult[] {
  return lines.map((line, lineIndex) => {
    const primeAnnuelle = nonProportionalPremiumBase(line);
    const placements = (line.placements ?? []).map((placement, placementIndex) => {
      const commissionMode = placement.commissionMode ?? CommissionMode.CALCULABLE;
      const partPct = Number(placement.partPct) || 0;
      const primePourOrdre = primeAnnuelle * partPct / 100;
      const tauxCommissionCedante =
        Number(placement.tauxCommissionCedante ?? line.tauxCommissionCedante) || 0;
      const tauxCommissionArs = commissionMode === CommissionMode.FORFAITAIRE
        ? undefined
        : Number(placement.tauxCommissionArs ?? line.tauxCommissionArs) || 0;
      const commissionCedante = primePourOrdre * tauxCommissionCedante / 100;
      const commissionArs = commissionMode === CommissionMode.FORFAITAIRE
        ? Number(placement.commissionForfait) || 0
        : primePourOrdre * (tauxCommissionArs ?? 0) / 100;

      return {
        key: `${lineIndex}-${placementIndex}`,
        reassureurId: placement.reassureurId,
        partPct,
        isLeader: placement.isLeader ?? false,
        commissionMode,
        tauxCommissionCedante,
        tauxCommissionArs,
        primePourOrdre: round3(primePourOrdre),
        commissionCedante: round3(commissionCedante),
        commissionArs: round3(commissionArs),
        primeNetteCedante: round3(primePourOrdre - commissionCedante),
        primeNetteReassureur: round3(primePourOrdre - commissionCedante - commissionArs),
      };
    });

    return {
      key: `${lineIndex}`,
      ordre: line.ordre ?? lineIndex + 1,
      priorite: Number(line.priorite) || 0,
      pmd: Number(line.pmd) || 0,
      portee: Number(line.portee) || 0,
      epi: line.epi,
      tauxPrime: line.tauxPrime,
      primeAnnuelle,
      placements,
      totals: {
        partPct: placements.reduce((sum, placement) => sum + placement.partPct, 0),
        primePourOrdre: round3(placements.reduce((sum, placement) => sum + placement.primePourOrdre, 0)),
        commissionCedante: round3(placements.reduce((sum, placement) => sum + placement.commissionCedante, 0)),
        commissionArs: round3(placements.reduce((sum, placement) => sum + placement.commissionArs, 0)),
        primeNetteCedante: round3(placements.reduce((sum, placement) => sum + placement.primeNetteCedante, 0)),
        primeNetteReassureur: round3(placements.reduce((sum, placement) => sum + placement.primeNetteReassureur, 0)),
      },
    };
  });
}

/** Same formulas as CommissionCalculatorService (unrounded intermediates, round once). */
export function computeFacRubriques(
  prime100Pct: number,
  tauxCommissionCedante: number,
  lines: RubriqueLineInput[],
): { lines: RubriqueLine[]; totals: RubriqueTotals } {
  const p100 = Number(prime100Pct) || 0;
  const tCed = Number(tauxCommissionCedante) || 0;
  let sPart = 0, sPc = 0, sCc = 0, sCa = 0;

  const out = lines.map((l) => {
    const part = Number(l.partPct) || 0;
    const lineTauxCedante = Number(l.tauxCommissionCedante ?? tCed) || 0;
    const pc = p100 * (part / 100);
    const cc = pc * (lineTauxCedante / 100);
    const ca =
      l.commissionMode === CommissionMode.FORFAITAIRE
        ? Number(l.commissionForfait) || 0
        : pc * ((Number(l.tauxCommissionArs) || 0) / 100);
    sPart += part; sPc += pc; sCc += cc; sCa += ca;
    return {
      key: l.key,
      partPct: part,
      primeCedee: round3(pc),
      commissionCedante: round3(cc),
      commissionArs: round3(ca),
      primeNetteCedante: round3(pc - cc),
      primeNetteReassureur: round3(pc - cc - ca),
    };
  });

  return {
    lines: out,
    totals: {
      partPct: sPart,
      primeCedee: round3(sPc),
      commissionCedante: round3(sCc),
      commissionArs: round3(sCa),
      primeNetteCedante: round3(sPc - sCc),
      primeNetteReassureur: round3(sPc - sCc - sCa),
    },
  };
}

/** ROE: TND → 1; foreign currency → stored ROE or undefined if missing. */
export function effectiveRoe(currency: string, roe?: number | null): number | undefined {
  if (currency === 'TND') return 1;
  const r = Number(roe);
  return r > 0 ? r : undefined;
}

export function toTnd(amount: number, roe: number | undefined): number | undefined {
  return roe === undefined ? undefined : round3(amount * roe);
}