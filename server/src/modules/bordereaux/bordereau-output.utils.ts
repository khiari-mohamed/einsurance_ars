export const PLACEMENT_DETAILS_FALLBACK = 'AS PLACEMENT DETAILS';

export function formatCapitaux(lines: Array<{ capitaux100?: unknown }>): string {
  const amounts = lines
    .filter((line) => line.capitaux100 !== null && line.capitaux100 !== undefined)
    .map((line) => Number(line.capitaux100))
    .filter((amount) => Number.isFinite(amount));
  return amounts.length
    ? amounts.reduce((sum, amount) => sum + amount, 0).toFixed(3)
    : PLACEMENT_DETAILS_FALLBACK;
}
