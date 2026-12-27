import {
  BordereauCalcError, computeTotals, normaliseLine, resolveAmountScale,
} from './bordereau-calc';

describe('bordereau-calc', () => {
  describe('client sample (GED scan 08/10/2024 — Landor / Lloyd → Aveni Re, order 10%)', () => {
    // Values are EXAMPLES from the scan, used here as fixtures only.
    const line = {
      libelle: 'LANDOR — TDS',
      prime100: 183145.92,
      tauxCession: 10,
      primeBrute: '18314.592',
      commissionCedante: '5494.378',
      commissionCourtage: '1373.594',
    };

    it('reinsurer bordereau: net = A − © − Z (scale 3)', () => {
      const n = normaliseLine('CESSION_REASSUREUR', line, 3);
      expect(n.primeNette).toBe('11446.620');
      expect(computeTotals('CESSION_REASSUREUR', [n]).montantTotal).toBe('11446.620');
    });

    it('reinsurer bordereau at scale 2 prints exactly 18 314,59 / 6 867,97 / 11 446,62', () => {
      const n = normaliseLine('CESSION_REASSUREUR', line, 2);
      expect(n.primeBrute).toBe('18314.590');
      expect(n.commissionCedante).toBe('5494.380');
      expect(n.commissionCourtage).toBe('1373.590');
      // 18314.59 − 5494.38 − 1373.59 = 11446.62 ; the three rounded lines foot
      expect(n.primeNette).toBe('11446.620');
    });

    it('cédante bordereau: net = A − © (ARS courtage is NOT deducted from the cédante)', () => {
      const n = normaliseLine('CESSION_CEDANTE', line, 3);
      expect(n.primeNette).toBe('12820.214');
      expect(computeTotals('CESSION_CEDANTE', [n]).montantTotal).toBe('12820.214');
    });

    it('rejects a net that does not foot', () => {
      expect(() => normaliseLine('CESSION_REASSUREUR', { ...line, primeNette: '11446.700' }, 3)).toThrow(
        BordereauCalcError,
      );
    });

    it('accepts a net that differs only by display rounding', () => {
      expect(() => normaliseLine('CESSION_REASSUREUR', { ...line, primeNette: '11446.62' }, 2)).not.toThrow();
    });
  });

  describe('input validation', () => {
    it('requires prime brute or prime nette on cession lines', () => {
      expect(() => normaliseLine('CESSION_CEDANTE', { libelle: 'x' }, 3)).toThrow(BordereauCalcError);
    });
    it('rejects rates outside 0..100', () => {
      expect(() => normaliseLine('CESSION_CEDANTE', { primeBrute: 1, tauxCession: 120 }, 3)).toThrow(
        BordereauCalcError,
      );
      expect(() => normaliseLine('CESSION_CEDANTE', { primeBrute: 1, partPct: -1 }, 3)).toThrow(
        BordereauCalcError,
      );
    });
    it('rejects NaN / garbage amounts with the line number', () => {
      expect(() => normaliseLine('CESSION_CEDANTE', { primeBrute: NaN }, 3, 4)).toThrow(/Ligne 5/);
    });
  });

  describe('claims', () => {
    it('derives the reinsurer share from the 100% payment and the order %', () => {
      const n = normaliseLine('SINISTRE_FACULTATIVE', { montantPaye100: '1695.300', partPct: 8 }, 3);
      expect(n.montantPart).toBe('135.624');
      expect(n.sinistresPayes).toBe('135.624');
      expect(computeTotals('SINISTRE_FACULTATIVE', [n]).montantTotal).toBe('135.624');
    });
    it('requires a share', () => {
      expect(() => normaliseLine('SINISTRE_FACULTATIVE', { libelle: 'x' }, 3)).toThrow(BordereauCalcError);
    });
  });

  describe('treaty statements (CREDIT − DEBIT)', () => {
    const stmt = (o: Record<string, number>) => normaliseLine('SITUATION_TRAITE', { libelle: 't', ...o }, 3);

    it('credit > debit on the cedante side → ARS owes the cedante', () => {
      const t = computeTotals('SITUATION_TRAITE', [stmt({ primesCedees: 1000, sinistresPayes: 300, taxes: 50 })]);
      expect(t).toEqual({ montantTotal: '650.000', soldeDirection: 'ARS_DOIT', soldeSigned: '650.000' });
    });

    it('debit > credit on the cedante side → the cedante owes ARS', () => {
      const t = computeTotals('SITUATION_TRAITE', [stmt({ primesCedees: 100, sinistresPayes: 300 })]);
      expect(t).toEqual({ montantTotal: '200.000', soldeDirection: 'CEDANTE_DOIT', soldeSigned: '-200.000' });
    });

    it('maps the same signed balance to the reinsurer-side directions', () => {
      const creditExcess = stmt({ primesCedees: 1000, sinistresPayes: 300 });
      const debitExcess = stmt({ primesCedees: 100, sinistresPayes: 300 });
      expect(computeTotals('SITUATION_TRAITE', [creditExcess], 'REASSUREUR').soldeDirection)
        .toBe('ARS_DOIT_REASSUREUR');
      expect(computeTotals('SITUATION_TRAITE', [debitExcess], 'REASSUREUR').soldeDirection)
        .toBe('REASSUREUR_DOIT');
    });

    it('balanced → EQUILIBRE', () => {
      const t = computeTotals('SITUATION_TRAITE', [stmt({ primesCedees: 100, sinistresPayes: 100 })]);
      expect(t.soldeDirection).toBe('EQUILIBRE');
      expect(t.montantTotal).toBe('0.000');
    });

    it('uses every CDC column: Comm, S.payés, REC/SAP constitués, PB, Taxes, Brokerage vs Primes, REC/SAP libérés, Intérêts', () => {
      const l = stmt({
        primesCedees: 8000, recLiberes: 100, sapLiberes: 200, interets: 10,
        commissionCedante: 1000, sinistresPayes: 2000, recConstitues: 300, sapConstitues: 400,
        participationsBenef: 50, taxes: 60, brokerage: 90,
      });
      // credit 8310 − debit 3900 = 4410
      expect(computeTotals('SITUATION_TRAITE', [l]).soldeSigned).toBe('4410.000');
    });

    it('does NOT double-count commissionCourtage (the old code added it to the debit)', () => {
      const l = stmt({ primesCedees: 1000, commissionCourtage: 100 });
      expect(computeTotals('SITUATION_TRAITE', [l]).soldeSigned).toBe('1000.000');
    });

    it('recognizes a commission-only debit statement row', () => {
      const l = stmt({ commissionCedante: 125.500 });
      expect(computeTotals('SITUATION_TRAITE', [l]).soldeSigned).toBe('-125.500');
      expect(computeTotals('SITUATION_TRAITE', [l]).soldeDirection).toBe('CEDANTE_DOIT');
    });

    it('rejects mixing statement-shaped and invoice-shaped lines', () => {
      const a = stmt({ primesCedees: 100 });
      const b = normaliseLine('SITUATION_TRAITE', { libelle: 'x', primeBrute: 50 }, 3);
      expect(() => computeTotals('SITUATION_TRAITE', [a, b])).toThrow(BordereauCalcError);
    });
  });

  describe('invoice-like types', () => {
    it('normalises additional schema money fields without dropping them', () => {
      const line = normaliseLine('FACTURE_DEPOT_PRIME', {
        primeBrute: '100.000',
        primePourOrdre: '70.125',
        recours: '2.500',
      }, 3);
      expect(line.primePourOrdre).toBe('70.125');
      expect(line.recours).toBe('2.500');
    });

    it('credit note total is the net (was: only the courtage because it was summed as a "debit")', () => {
      const n = normaliseLine('NOTE_DE_CREDIT', { primeBrute: 10000, commissionCourtage: 500 }, 3);
      expect(n.primeNette).toBe('9500.000');
      expect(computeTotals('NOTE_DE_CREDIT', [n]).montantTotal).toBe('9500.000');
    });
    it('deposit-premium invoice sums nets', () => {
      const a = normaliseLine('FACTURE_DEPOT_PRIME', { primeBrute: 100 }, 3);
      const b = normaliseLine('FACTURE_DEPOT_PRIME', { primeBrute: 50.5 }, 3);
      expect(computeTotals('FACTURE_DEPOT_PRIME', [a, b]).montantTotal).toBe('150.500');
    });
    it('persists and prints a global summary line without double-counting it', () => {
      const layer = normaliseLine('FACTURE_DEPOT_PRIME', {
        primeBrute: 100,
        commissionCedante: 10,
        commissionCourtage: 5,
      }, 3);
      const global = normaliseLine('FACTURE_DEPOT_PRIME', {
        libelle: 'TOTAL GLOBAL',
        isGlobal: true,
        primeBrute: 100,
        commissionCedante: 10,
        commissionCourtage: 5,
        primeNette: 85,
      }, 3);

      expect(global.isGlobal).toBe(true);
      expect(computeTotals('FACTURE_DEPOT_PRIME', [layer, global]).montantTotal).toBe('85.000');
    });
  });

  describe('empty / scale', () => {
    it('empty cession has a zero total', () => {
      expect(computeTotals('CESSION_CEDANTE', []).montantTotal).toBe('0.000');
    });
    it('uses the client-required three-decimal scale', () => {
      expect(resolveAmountScale()).toBe(3);
    });
  });
});
