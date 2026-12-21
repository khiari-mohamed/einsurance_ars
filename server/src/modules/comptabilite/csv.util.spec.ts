import { serializeCsvRow } from './csv.util';

function parseCsvRow(row: string, delimiter: ',' | ';'): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < row.length; index += 1) {
    const char = row[index];
    if (quoted && char === '"' && row[index + 1] === '"') {
      field += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      fields.push(field);
      field = '';
    } else {
      field += char;
    }
  }

  fields.push(field);
  return fields;
}

describe('serializeCsvRow', () => {
  it('round-trips delimiters, quotes, line breaks, Unicode and exact decimal strings', () => {
    const values = [
      'Comptabilité, Tunis; ARS',
      'un "libellé"',
      'ligne 1\r\nligne 2',
      null,
      '123456789012345.678',
      '-0.001',
    ];

    expect(parseCsvRow(serializeCsvRow(values, ';'), ';')).toEqual([
      'Comptabilité, Tunis; ARS',
      'un "libellé"',
      'ligne 1\r\nligne 2',
      '',
      '123456789012345.678',
      '-0.001',
    ]);
  });

  it('quotes comma-delimited fields and serializes empty optional values', () => {
    expect(serializeCsvRow(['a,b', undefined, 'simple'], ',')).toBe('"a,b",,simple');
  });
});
