
export interface ClaimHeaderIdentity {
  reinsurerId: string;
  occurrenceYear: number;
  currency: string;
  underwritingYear: number | null;
  reference: string;
  inception: string;
  business: string;
  claimClass: string;
}

export function claimOccurrenceYear(date: Date | string): number {
  if (typeof date === 'string') {
    const match = /^(\d{4})-\d{2}-\d{2}/.exec(date);
    if (match) return Number(match[1]);
  }
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) {
    throw new Error('Date de survenance invalide');
  }
  return value.getUTCFullYear();
}

export function buildClaimHeaderKey(identity: ClaimHeaderIdentity): string {
  return JSON.stringify([
    identity.reinsurerId,
    identity.occurrenceYear,
    identity.currency,
    identity.underwritingYear ?? 'UNKNOWN',
    identity.reference,
    identity.inception,
    identity.business,
    identity.claimClass,
  ]);
}
