import {
  MoneyInput,
  millimesToString,
  percentOf,
  sumMillimes,
  toScaled,
  toMillimes,
} from "../../utils/money.util";

export interface XolLayerAllocationInput {
  layerId: string;
  priority: MoneyInput;
  limit: MoneyInput;
  placements: Array<{ reassureurId: string; partPct: MoneyInput }>;
}

export interface XolPaymentAllocationInput {
  paymentId: string;
  montant100: MoneyInput;
}

export interface XolPaymentAllocation {
  paymentId: string;
  layerId: string;
  reassureurId: string;
  partPct: string;
  montantPart: string;
}

function percentageToString(value: MoneyInput): string {
  const scaled = toScaled(value, 4);
  const negative = scaled < 0n;
  const absolute = negative ? -scaled : scaled;
  const whole = absolute / 10_000n;
  const fractional = (absolute % 10_000n).toString().padStart(4, "0");
  return `${negative ? "-" : ""}${whole}.${fractional}`;
}

function recoverableAt(paid: bigint, priority: bigint, limit: bigint): bigint {
  const amountAbovePriority = paid - priority;
  if (amountAbovePriority <= 0n) return 0n;
  return amountAbovePriority < limit ? amountAbovePriority : limit;
}

export function calculateIncrementalXolRecovery(
  paidBefore: number,
  paymentAmount: number,
  priority: number,
  limit: number,
): number {
  const priorityMillimes = toMillimes(priority);
  const limitMillimes = toMillimes(limit);
  const paidBeforeMillimes = toMillimes(paidBefore);
  const paidAfterMillimes = paidBeforeMillimes + toMillimes(paymentAmount);
  const incremental =
    recoverableAt(paidAfterMillimes, priorityMillimes, limitMillimes) -
    recoverableAt(paidBeforeMillimes, priorityMillimes, limitMillimes);
  return Number(millimesToString(incremental));
}

export function calculateXolRecoverable(
  paid: MoneyInput,
  priority: MoneyInput,
  limit: MoneyInput,
): string {
  return millimesToString(
    recoverableAt(toMillimes(paid), toMillimes(priority), toMillimes(limit)),
  );
}

export function calculateProportionalClaimShare(
  amount: number,
  partPct: number,
): number {
  return Number(millimesToString(percentOf(toMillimes(amount), partPct)));
}

export function calculateXolPaymentAllocations(
  payments: XolPaymentAllocationInput[],
  layers: XolLayerAllocationInput[],
  openingCumulativeLosses: MoneyInput = 0,
): XolPaymentAllocation[] {
  const cumulativeLayerLosses = new Map<string, bigint>();
  const allocations: XolPaymentAllocation[] = [];
  const openingLosses = toMillimes(openingCumulativeLosses);

  for (const payment of payments) {
    const paymentAmount = toMillimes(payment.montant100);
    for (const layer of layers) {
      if (layer.placements.length === 0) continue;

      const priority = toMillimes(layer.priority);
      const limit = toMillimes(layer.limit);
      const paidBefore =
        cumulativeLayerLosses.get(layer.layerId) ?? openingLosses;
      const paidAfter = paidBefore + paymentAmount;
      const incrementalRecoverable =
        recoverableAt(paidAfter, priority, limit) -
        recoverableAt(paidBefore, priority, limit);
      cumulativeLayerLosses.set(layer.layerId, paidAfter);

      for (const placement of layer.placements) {
        allocations.push({
          paymentId: payment.paymentId,
          layerId: layer.layerId,
          reassureurId: placement.reassureurId,
          partPct: percentageToString(placement.partPct),
          montantPart: millimesToString(
            percentOf(incrementalRecoverable, placement.partPct),
          ),
        });
      }
    }
  }

  return allocations;
}

export function calculatePaymentExerciseSummary(
  payments: Array<{ exercice: number; montant100: MoneyInput }>,
  referenceYear: number,
  openingBalance: { montant: MoneyInput; jusquaExercice: number | null } = {
    montant: 0,
    jusquaExercice: null,
  },
): { reglementExerciceN: number; cumulReglementAnterieurs: number | null } {
  const amountForMillimes = (predicate: (year: number) => boolean) =>
    sumMillimes(
      payments
        .filter((payment) => predicate(payment.exercice))
        .map((payment) => toMillimes(payment.montant100)),
    );
  const openingAmount = toMillimes(openingBalance.montant);
  const openingApplies =
    openingBalance.jusquaExercice !== null &&
    referenceYear > openingBalance.jusquaExercice;
  const openingHistoryIsKnown = openingAmount === 0n || openingApplies;
  const current = amountForMillimes((year) => year === referenceYear);
  const prior =
    amountForMillimes((year) => year !== referenceYear) +
    (openingApplies ? openingAmount : 0n);

  return {
    reglementExerciceN: Number(millimesToString(current)),
    cumulReglementAnterieurs: openingHistoryIsKnown
      ? Number(millimesToString(prior))
      : null,
  };
}
