export type CsvValue = string | number | bigint | null | undefined;

export function serializeCsvRow(values: readonly CsvValue[], delimiter: ',' | ';'): string {
  return values.map((value) => {
    const field = value === null || value === undefined ? '' : String(value);
    const needsQuotes =
      field.includes(delimiter) ||
      field.includes('"') ||
      field.includes('\r') ||
      field.includes('\n') ||
      /^\s|\s$/.test(field);
    return needsQuotes ? `"${field.replace(/"/g, '""')}"` : field;
  }).join(delimiter);
}
