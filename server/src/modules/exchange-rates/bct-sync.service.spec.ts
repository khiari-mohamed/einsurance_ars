import { extractBctRates } from './bct-sync.service';

describe('extractBctRates', () => {
  it('uses the interbank average table and normalizes quoted units to one currency unit', () => {
    const html = `
      <h2>Cours Moyens des Devises Cotées en dinar tunisien sur le Marché des Changes interbancaire</h2>
      <table>
        <tr><th>Monnaie</th><th>Sigle</th><th>Unité</th><th>Valeur</th></tr>
        <tr><td>EURO</td><td>EUR</td><td>1</td><td>3,3772</td></tr>
        <tr><td>YEN JAPONAIS</td><td>JPY</td><td>1000</td><td>18,9170</td></tr>
        <tr><td>DIRHAM MAROCAIN</td><td>MAD</td><td>10</td><td>3,0345</td></tr>
      </table>
      <h2>Cours Moyens en dinar tunisien pour le Change Manuel</h2>
      <table>
        <tr><th>Monnaie</th><th>Sigle</th><th>Unité</th><th>Valeur</th></tr>
        <tr><td>EURO</td><td>EUR</td><td>1</td><td>3,316</td></tr>
      </table>
    `;

    expect(extractBctRates(html)).toEqual([
      { currencyCode: 'EUR', taux: 3.3772, uniteCotation: 1 },
      { currencyCode: 'JPY', taux: 0.018917, uniteCotation: 1000 },
      { currencyCode: 'MAD', taux: 0.30345, uniteCotation: 10 },
    ]);
  });

  it('normalizes JSON rates when the source includes a quote unit', () => {
    expect(extractBctRates(JSON.stringify([
      { code: 'JPY', value: 18.917, unit: 1000 },
    ]))).toEqual([
      { currencyCode: 'JPY', taux: 0.018917, uniteCotation: 1000 },
    ]);
  });

  it('parses the official page when its accented heading is misdecoded', () => {
    const html = `
      <h3>Cours Moyens des Devises Cot\uFFFDes en dinar tunisien</h3>
      <table>
        <tr><td>Monnaie</td><td>Sigle</td><td>Unit\uFFFD</td><td>Valeur</td></tr>
        <tr><td>YEN JAPONAIS</td><td>JPY</td><td><div>1000</div></td><td><div>18,9170</div></td></tr>
      </table>
      <h3>Cours Moyens en dinar tunisien pour le Change Manuel</h3>
      <table><tr><td>EUR</td><td>1</td><td>3,316</td></tr></table>
    `;

    expect(extractBctRates(html)).toEqual([
      { currencyCode: 'JPY', taux: 0.018917, uniteCotation: 1000 },
    ]);
  });
});
