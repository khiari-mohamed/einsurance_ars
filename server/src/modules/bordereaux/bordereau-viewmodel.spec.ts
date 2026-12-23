import { buildBordereauViewModel, formatCapitaux, formatDateFr, PLACEMENT_DETAILS_FALLBACK } from './bordereau-output.utils';

const NBSP = ' ';

// Fixture = EXAMPLE values from the client's scan (Landor / Lloyd → Aveni Re, order 10%).
const reinsurerBordereau = (over: Record<string, unknown> = {}) => ({
  numero: 'BCR-0001',
  type: 'CESSION_REASSUREUR',
  statut: 'BROUILLON',
  currency: 'TND',
  reassureurCode: 'AVENI',
  cedante: { raisonSociale: 'Lloyd Assurances' },
  reassureur: { raisonSociale: 'Aveni Re' },
  montantTotal: '11446.620',
  montantRegle: '0.000',
  lines: [
    {
      libelle: 'LANDOR — TDS', assure: 'LANDOR', couverture: 'TDS', partPct: '10.0000', capitaux100: '150000.000',
      prime100: '183145.920', primeBrute: '18314.592', commissionCedante: '5494.378', commissionCourtage: '1373.594',
      primeNette: '11446.620',
    },
  ],
  ...over,
});

describe('formatCapitaux', () => {
  it('falls back to the client literal when no capital is recorded', () => {
    expect(formatCapitaux([])).toBe(PLACEMENT_DETAILS_FALLBACK);
    expect(formatCapitaux([{ capitaux100: null }, {}])).toBe(PLACEMENT_DETAILS_FALLBACK);
  });
  it('sums exactly and prints French thousands/decimal separators', () => {
    expect(formatCapitaux([{ capitaux100: 1000.125 }, { capitaux100: 25.875 }])).toBe(`1${NBSP}026,000`);
    expect(formatCapitaux([{ capitaux100: '0.1' }, { capitaux100: '0.2' }])).toBe('0,300');
  });
  it('honours a 2-decimal document scale', () => {
    expect(formatCapitaux([{ capitaux100: '150000.005' }], 2)).toBe(`150${NBSP}000,01`);
  });
});

describe('formatDateFr', () => {
  it('prints dd/mm/yyyy in Tunisian time', () => {
    expect(formatDateFr(new Date('2024-10-08T10:00:00Z'))).toBe('08/10/2024');
    // 23:30 UTC on 31 Dec is already 1 Jan in Tunis (UTC+1)
    expect(formatDateFr(new Date('2024-12-31T23:30:00Z'))).toBe('01/01/2025');
    expect(formatDateFr(null)).toBe('');
    expect(formatDateFr('garbage')).toBe('');
  });
});

describe('buildBordereauViewModel', () => {
  const now = new Date('2026-11-24T09:00:00Z');

  it('uses the persisted side-aware treaty balance direction for the statement label', () => {
    const cedanteSide = buildBordereauViewModel({
      type: 'SITUATION_TRAITE',
      statut: 'BROUILLON',
      soldeDirection: 'ARS_DOIT',
      lines: [{ primesCedees: '1000.000', sinistresPayes: '300.000' }],
    }, { scale: 3, now });
    expect(cedanteSide.soldeDirectionLabel).toBe('ARS DOIT');

    const reinsurerSide = buildBordereauViewModel({
      type: 'SITUATION_TRAITE',
      statut: 'BROUILLON',
      situation: { cote: 'REASSUREUR' },
      soldeDirection: 'ARS_DOIT_REASSUREUR',
      lines: [{ primesCedees: '1000.000', sinistresPayes: '300.000' }],
    }, { scale: 3, now });
    expect(reinsurerSide.soldeDirectionLabel).toBe('ARS DOIT AU RÉASSUREUR');
  });

  it('prints the totals of the client sample exactly and the lines foot', () => {
    const vm = buildBordereauViewModel(reinsurerBordereau(), { scale: 3, now });
    expect(vm.primeDueFmt).toBe(`18${NBSP}314,592`);
    expect(vm.deductionTotalFmt).toBe(`6${NBSP}867,972`);
    expect(vm.primeNetteDisplayFmt).toBe(`11${NBSP}446,620`);
    expect(vm.commissionCourtageTotalFmt).toBe(`1${NBSP}373,594`);
    expect(vm.footingOk).toBe(true);
    expect(vm.commissionTotal).toBe(6867.972);
    expect(vm.primeNetteTotal).toBe(11446.62);
  });

  it('computes the ARS brokerage rate exactly (Z / A × 100, 4 decimals)', () => {
    const vm = buildBordereauViewModel(reinsurerBordereau(), { scale: 3, now });
    // 1373.594 / 18314.592 = 7.4999…% → 7,5000 → "7,5%"
    expect(vm.commissionCourtageRateFmt).toBe('7,5%');
  });

  it('flags lines that do not foot', () => {
    const bad = reinsurerBordereau();
    (bad.lines[0] as any).primeNette = '11446.000';
    expect(buildBordereauViewModel(bad, { scale: 3, now }).footingOk).toBe(false);
  });

  it('does not deduct ARS brokerage from the cédante bordereau', () => {
    const b = reinsurerBordereau({
      type: 'CESSION_CEDANTE',
      lines: [{ libelle: 'x', primeBrute: '18314.592', commissionCedante: '5494.378', commissionCourtage: '1373.594', primeNette: '12820.214' }],
    });
    const vm = buildBordereauViewModel(b, { scale: 3, now });
    expect(vm.deductionTotalFmt).toBe(`5${NBSP}494,378`);
    expect(vm.footingOk).toBe(true);
  });

  it('prints today on a draft but the FIXED emission date on an issued document', () => {
    const draft = buildBordereauViewModel(reinsurerBordereau(), { scale: 3, now });
    expect(draft.generatedAt).toBe('24/11/2026');
    expect(draft.isDraft).toBe(true);
    const issued = buildBordereauViewModel(
      reinsurerBordereau({ statut: 'EMIS', dateEnvoi: new Date('2024-10-08T09:00:00Z') }),
      { scale: 3, now },
    );
    expect(issued.generatedAt).toBe('08/10/2024');
    expect(issued.isDraft).toBe(false);
  });

  it('exposes the annule-et-remplace link on the replacement and on the cancelled original', () => {
    const replacement = buildBordereauViewModel(reinsurerBordereau({ supersedes: { numero: 'BCR-0001' } }), { scale: 3, now });
    expect(replacement.annuleEtRemplaceNumero).toBe('BCR-0001');
    const original = buildBordereauViewModel(
      reinsurerBordereau({ statut: 'ANNULE', replacements: [{ numero: 'BCR-0002', statut: 'BROUILLON' }] }),
      { scale: 3, now },
    );
    expect(original.isAnnule).toBe(true);
    expect(original.replacedByNumero).toBe('BCR-0002');
  });

  it('keeps the backward-compatible display fields', () => {
    const vm = buildBordereauViewModel(reinsurerBordereau(), { scale: 3, now });
    expect(vm.assureDisplay).toBe('LANDOR');
    expect(vm.cedanteDisplay).toBe('Lloyd Assurances');
    expect(vm.reassureurDisplay).toBe('Aveni Re');
    expect(vm.orderDisplay).toBe('10%');
    expect(vm.couvertureDisplay).toBe('TDS');
    expect(vm.capitauxDisplay).toBe(`150${NBSP}000,000`);
  });

  it('never prints "undefined" for a sparse bordereau', () => {
    const vm = buildBordereauViewModel({ type: 'SINISTRE_FACULTATIVE', statut: 'BROUILLON', lines: [{ libelle: 'x' }] }, { scale: 3, now });
    expect(JSON.stringify(vm.lines[0])).not.toContain('undefined');
    expect(vm.cedanteDisplay).toBe('—');
    expect(vm.commissionCourtageRateFmt).toBe('');
  });
});
