import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

async function loadTypeScriptModule(relativePath) {
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    reportDiagnostics: true,
  });
  const errors = (output.diagnostics ?? []).filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
  assert.equal(errors.length, 0, ts.formatDiagnosticsWithColorAndContext(errors, {
    getCurrentDirectory: () => process.cwd(),
    getCanonicalFileName: (fileName) => fileName,
    getNewLine: () => '\n',
  }));
  const module = { exports: {} };
  new Function('module', 'exports', output.outputText)(module, module.exports);
  return module.exports;
}

const money = await loadTypeScriptModule('../src/features/comptabilite/money.ts');
const csv = await loadTypeScriptModule('../src/features/comptabilite/csv.ts');

function parseCsvRow(row, delimiter) {
  const fields = [];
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

test('money arithmetic preserves exact millimes and large decimal strings', () => {
  assert.equal(money.fromMillimes(money.toMillimes('123456789012345.678')), '123456789012345.678');
  assert.equal(money.addAmounts('1000.001', '2000.002'), '3000.003');
  assert.equal(money.subtractAmounts('3000.003', '1000.001'), '2000.002');
  assert.equal(money.sumAmounts(['1000.001', '2000.002', null]), '3000.003');
  assert.equal(money.compareAmounts('-0.001', '0.000'), -1);
});

test('money formatting keeps the sign and exactly three TND decimal places', () => {
  const integerPart = new Intl.NumberFormat('fr-TN', { maximumFractionDigits: 0 }).format(123456789012345n);
  const decimalSeparator = new Intl.NumberFormat('fr-TN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    .formatToParts(1.1).find((part) => part.type === 'decimal').value;
  assert.equal(money.formatExactCurrency('123456789012345.678'), `${integerPart}${decimalSeparator}678 DT`);
  assert.match(money.formatExactCurrency('-0.005'), /^-0[,.]005 DT$/);
});

test('missing API amounts have explicit arithmetic and display behavior', () => {
  assert.equal(money.toMillimes(null), 0n);
  assert.equal(money.toMillimes(undefined), 0n);
  assert.equal(money.formatExactCurrency(null), '—');
  assert.throws(() => money.toMillimes(''), /Montant invalide/);
});

test('CSV rows round-trip escaped French text and exact positive/negative amounts', () => {
  const values = ['Cédante, Tunis; ARS', 'un "libellé"', 'ligne 1\r\nligne 2', null, '123456789012345.678', '-0.001'];
  assert.deepEqual(parseCsvRow(csv.serializeCsvRow(values, ';'), ';'), [
    'Cédante, Tunis; ARS', 'un "libellé"', 'ligne 1\r\nligne 2', '', '123456789012345.678', '-0.001',
  ]);
  assert.equal(csv.serializeCsvRow(['a,b', undefined, 'simple'], ','), '"a,b",,simple');
});
