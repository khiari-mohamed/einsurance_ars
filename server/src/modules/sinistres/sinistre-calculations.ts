import { MoneyInput, millimesToString, sumMillimes, toMillimes } from '../../utils/money.util';

export function calculateIncrementalXolRecovery(
  paidBefore: number,
  paymentAmount: number,
  priority: number,
  limit: number,
): number {
  const recoverableAt = (paid: number) => Math.min(Math.max(paid - priority, 0), limit);
  return recoverableAt(paidBefore + paymentAmount) - recoverableAt(paidBefore);
}

export function calculateProportionalClaimShare(amount: number, partPct: number): number {
  return Math.round((amount * partPct / 100) * 1000) / 1000;
}

export function calculatePaymentExerciseSummary(
  payments: Array<{ exercice: number; montant100: MoneyInput }>,
  referenceYear: number,
): { reglementExerciceN: number; cumulReglementAnterieurs: number } {
  const amountFor = (predicate: (year: number) => boolean) =>
    Number(millimesToString(sumMillimes(
      payments.filter((payment) => predicate(payment.exercice)).map((payment) => toMillimes(payment.montant100)),
    )));

  return {
    reglementExerciceN: amountFor((year) => year === referenceYear),
    cumulReglementAnterieurs: amountFor((year) => year !== referenceYear),
  };
}
