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
