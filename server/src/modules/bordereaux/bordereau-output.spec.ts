import { PdfGeneratorService } from '../reporting/pdf-generator.service';
import {
  buildBordereauViewModel,
  deriveXolGlobalLine,
  formatCapitaux,
  isXolInvoiceType,
  isApprovedBordereauTemplateType,
  PLACEMENT_DETAILS_FALLBACK,
} from './bordereau-output.utils';

describe('bordereau output', () => {
  it('rejects unsupported PDF document types instead of falling back to cession', () => {
    expect(isApprovedBordereauTemplateType('NOTE_DE_DEBIT')).toBe(false);
    expect(isApprovedBordereauTemplateType('ETAT_SAP_ANNUEL_TRAITE')).toBe(false);
  });
  it('uses the placement-details fallback only when no insured capital is available', () => {
    expect(formatCapitaux([])).toBe(PLACEMENT_DETAILS_FALLBACK);
    expect(formatCapitaux([{ capitaux100: 1000.125 }, { capitaux100: 25.875 }])).toBe('1\u00a0026,000');
  });

  it('renders payment period, paid loss, share and the signed-document footer', () => {
    const pdf = new PdfGeneratorService();
    const html = pdf.render('bordereau-claim-payment', {
      company: { raisonSociale: 'ARS Réassurance', matriculeFiscal: 'MF-1' },
      generatedAt: '24/09/2024',
      bordereau: {
        numero: 'BSF-2024-1',
        currency: 'TND',
        assureDisplay: 'LANDOR',
        cedanteDisplay: 'Lloyd Assurances',
        orderDisplay: '8%',
        reassureurDisplay: 'NCA RE',
        anneeSurvenance: 2022,
        periodeDebutDisplay: '2024-01-01',
        periodeFinDisplay: '2024-12-31',
        capitauxDisplay: PLACEMENT_DETAILS_FALLBACK,
        montantTotal: 135.624,
        montantEnLettres: 'CENT TRENTE-CINQ DINARS',
        lines: [{
          numeroSinistre: '20225400149',
          assure: 'LANDOR',
          couverture: 'TDS',
          dateSinistre: '2022-05-01',
          periodeDebut: '2024-03-15',
          montantPaye100: 1695.294,
          montantPaye100Fmt: '1 695,294',
          partPct: 8,
          partPctFmt: '8%',
          montantPart: 135.624,
          montantPartFmt: '135,624',
        }],
      },
    });

    for (const requiredField of [
      'LANDOR', 'TND', 'Lloyd Assurances', 'NCA RE', '20225400149',
      'AS PLACEMENT DETAILS', '1 695,294', '8%', '135,624',
      'Signature et cachet', 'Tunis, le', 'Montant en lettres',
    ]) {
      expect(html).toContain(requiredField);
    }
    expect(html).not.toContain('undefined');
  });

  it('renders the cession summary with parties, order, coverage, deductions and net', () => {
    const pdf = new PdfGeneratorService();
    const bordereau = buildBordereauViewModel({
      numero: 'BCR-2024-1',
      type: 'CESSION_REASSUREUR',
      statut: 'BROUILLON',
      currency: 'TND',
      datePeriodeDebut: '2024-01-01',
      datePeriodeFin: '2024-12-31',
      assureDisplay: 'LANDOR',
      cedante: { raisonSociale: 'Lloyd Assurances' },
      reassureur: { raisonSociale: 'Aveni Re' },
      lines: [{
        libelle: 'LANDOR — TDS',
        assure: 'LANDOR',
        couverture: 'TDS',
        capitaux100: 150000,
        prime100: 183145.92,
        partPct: 10,
        primeBrute: 18314.592,
        commissionCedante: 5494.378,
        commissionCourtage: 1373.594,
        primeNette: 11446.62,
      }],
      montantEnLettres: 'ONZE MILLE QUATRE CENT QUARANTE-SIX DINARS',
    }, { scale: 3, now: new Date('2024-09-24T12:00:00Z') });
    const html = pdf.render('bordereau-cession', {
      company: { raisonSociale: 'ARS Réassurance', matriculeFiscal: 'MF-1', adresse: 'Tunis' },
      title: 'Bordereau de Cession — Réassureur',
      generatedAt: '24/09/2024',
      bordereau,
    });

    for (const requiredField of [
      'LANDOR', 'TND', 'Lloyd Assurances', 'Aveni Re', '10%', 'TDS',
      '01/01/2024 — 31/12/2024',
      'CAPITAUX ASSURES 100%', '183\u00a0145,920', '18\u00a0314,592', '6\u00a0867,972',
      '11\u00a0446,620', 'Date : Tunis 24/09/2024', 'Signature et cachet — Réassureur',
    ]) {
      expect(html).toContain(requiredField);
    }
    expect(html).not.toContain('undefined');
  });

  it('renders XOL layer details and all scheduled installments', () => {
    const pdf = new PdfGeneratorService();
    const bordereau = buildBordereauViewModel({
      numero: 'BFD-2024-1',
      type: 'FACTURE_DEPOT_PRIME',
      statut: 'BROUILLON',
      currency: 'TND',
      datePeriodeDebut: '2014-01-01',
      datePeriodeFin: '2014-12-31',
      montantTotal: 2184,
      montantRegle: 0,
      montantEnLettres: 'DEUX MILLE CENT QUATRE-VINGT-QUATRE DINARS',
      lines: [{
        libelle: 'STAR — Marine Cargo XOL',
        priorite: 50000,
        portee: 100000,
        prime100: 112000,
        partPct: 3,
        primeBrute: 3360,
        commissionCedante: 1008,
        commissionCourtage: 168,
        primeNette: 2184,
        periodeDebut: '2014-01-01',
        periodeFin: '2014-12-31',
        installments: [
          { numeroTranche: 1, dateEcheance: '2014-04-01', primeBrute: 1680, commissionCedante: 504, commissionCourtage: 84, primeNette: 1092 },
          { numeroTranche: 2, dateEcheance: '2014-10-01', primeBrute: 1680, commissionCedante: 504, commissionCourtage: 84, primeNette: 1092 },
        ],
      }],
    }, { scale: 3, now: new Date('2024-09-24T12:00:00Z') });
    const html = pdf.render('bordereau-traite', {
      company: { raisonSociale: 'ARS Réassurance' },
      title: 'Reinsurance Premium Invoice',
      generatedAt: '24/09/2024',
      bordereau,
    });

    for (const requiredField of [
      'Reinsurance Premium Invoice', 'Priority', 'Portée',
      'STAR — Marine Cargo XOL', '50\u00a0000,000', '100\u00a0000,000',
      'Premium payment schedule', '01/04/2014', '01/10/2014', 'NET R/I Premium',
    ]) {
      expect(html).toContain(requiredField);
    }
    expect(html).not.toContain('TREATY STATEMENT OF ACCOUNTS');
  });

  it('derives a global XOL row at export time without counting it twice in printed totals', () => {
    const lines = deriveXolGlobalLine([
      { libelle: 'XOL layer 1', prime100: 100, primeBrute: 100, commissionCedante: 10, commissionCourtage: 5, primeNette: 85 },
      { libelle: 'XOL layer 2', prime100: 50, primeBrute: 50, commissionCedante: 5, commissionCourtage: 2.5, primeNette: 42.5 },
    ]);
    const bordereau = buildBordereauViewModel({
      type: 'FACTURE_DEPOT_PRIME',
      statut: 'BROUILLON',
      currency: 'TND',
      montantTotal: 150,
      lines,
    }, { scale: 3 });
    const html = new PdfGeneratorService().render('bordereau-traite', {
      company: { raisonSociale: 'ARS' },
      title: 'Reinsurance Premium Invoice',
      generatedAt: '01/12/2026',
      bordereau,
    });

    expect(html).toContain('TOTAL GLOBAL');
    expect(lines).toHaveLength(3);
    expect(lines[2]).toMatchObject({
      libelle: 'TOTAL GLOBAL — 2 couche(s)',
      isGlobal: true,
      prime100: '150.000',
      primeBrute: '150.000',
      commissionCedante: '15.000',
      commissionCourtage: '7.500',
      primeNette: '127.500',
    });
    expect(bordereau.primeDueFmt).toBe('150,000');
    expect(bordereau.primeNetteDisplayFmt).toBe('127,500');
    expect(bordereau.totals.commissionCedante).toBe('15,000');
  });

  it('does not aggregate an already-derived global XOL row again', () => {
    const first = deriveXolGlobalLine([
      { libelle: 'XOL layer 1', primeBrute: 100, commissionCedante: 10, commissionCourtage: 5, primeNette: 85 },
    ]);
    const second = deriveXolGlobalLine(first);

    expect(second).toHaveLength(2);
    expect(second[1].isGlobal).toBe(true);
    expect(second[1].primeBrute).toBe('100.000');
  });

  it('covers both existing XOL invoice document types only', () => {
    expect(isXolInvoiceType('FACTURE_DEPOT_PRIME')).toBe(true);
    expect(isXolInvoiceType('FACTURE_PRIME_REASSURANCE_DEPOT')).toBe(true);
    expect(isXolInvoiceType('FACTURE_PRIME_REASSURANCE_AJUSTEMENT')).toBe(false);
    expect(isXolInvoiceType('CESSION_REASSUREUR')).toBe(false);
  });

  it('does not use capital fallback text for missing insured or coverage', () => {
    const bordereau = buildBordereauViewModel({
      type: 'CESSION_REASSUREUR',
      statut: 'BROUILLON',
      lines: [{ libelle: 'Line' }],
    }, { scale: 3 });
    expect(bordereau.assureDisplay).toBe('—');
    expect(bordereau.couvertureDisplay).toBe('—');
    expect(bordereau.capitauxDisplay).toBe(PLACEMENT_DETAILS_FALLBACK);
  });

  it('renders cedante-specific party and capital fields from the cession view model', () => {
    const bordereau = buildBordereauViewModel({
      type: 'CESSION_CEDANTE',
      statut: 'BROUILLON',
      currency: 'TND',
      montantEnLettres: 'CENT DINARS',
      lines: [{ libelle: 'TDS', capitaux100: 100000, prime100: 500, primeBrute: 200, commissionCedante: 60, primeNette: 140 }],
    }, { scale: 3 });
    const html = new PdfGeneratorService().render('bordereau-cession', {
      company: { raisonSociale: 'ARS' },
      title: 'Bordereau de Cession — Cédante',
      generatedAt: '24/09/2024',
      bordereau,
    });

    expect(bordereau.isCedante).toBe(true);
    expect(bordereau.lines[0].capitauxLineDisplay).toContain('100');
    expect(html).not.toContain('<span class="k">REASSUREUR</span>');
    expect(html).toContain('Signature et cachet — Cédante');
  });
});