import { PdfGeneratorService } from '../reporting/pdf-generator.service';
import { formatCapitaux, PLACEMENT_DETAILS_FALLBACK } from './bordereau-output.utils';

describe('bordereau output', () => {
  it('uses the placement-details fallback only when no insured capital is available', () => {
    expect(formatCapitaux([])).toBe(PLACEMENT_DETAILS_FALLBACK);
    expect(formatCapitaux([{ capitaux100: 1000.125 }, { capitaux100: 25.875 }])).toBe('1026.000');
  });

  it('renders the required payment bordereau fields and signed-document footer', () => {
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
          montantPart: 135.624,
        }],
      },
    });

    for (const requiredField of [
      'LANDOR',
      'TND',
      'Lloyd Assurances',
      'NCA RE',
      '20225400149',
      'AS PLACEMENT DETAILS',
      'Signature et cachet',
      'Tunis, le',
      'Montant en lettres',
    ]) {
      expect(html).toContain(requiredField);
    }
    expect(html).not.toContain('undefined');
  });

  it('renders the cession summary with parties, order, coverage, deductions and net', () => {
    const pdf = new PdfGeneratorService();
    const html = pdf.render('bordereau-cession', {
      company: { raisonSociale: 'ARS Réassurance', matriculeFiscal: 'MF-1', adresse: 'Tunis' },
      title: 'Bordereau de Cession — Réassureur',
      generatedAt: '24/09/2024',
      bordereau: {
        numero: 'BCR-2024-1',
        type: 'CESSION_REASSUREUR',
        statut: 'BROUILLON',
        currency: 'TND',
        datePeriodeDebut: '2024-01-01',
        datePeriodeFin: '2024-12-31',
        dateLimitePaiement: '2025-01-30',
        capitauxDisplay: '150000.000',
        assureDisplay: 'LANDOR',
        orderDisplay: '10%',
        couvertureDisplay: 'TDS',
        commissionTotal: 6867.971,
        primeNetteTotal: 11446.621,
        montantTotal: 11446.621,
        montantRegle: 0,
        solde: 11446.621,
        lines: [{
          libelle: 'LANDOR — TDS',
          prime100: 183145.92,
          tauxCession: 10,
          primeBrute: 18314.592,
          commissionCedante: 5494.378,
          commissionCourtage: 1373.594,
          primeNette: 11446.62,
        }],
        cedante: { raisonSociale: 'Lloyd Assurances', code: 'LLOYD' },
        reassureur: { raisonSociale: 'Aveni Re', compteComptable: '401' },
        reassureurCode: 'AVENI',
        affaire: { numero: 'AF-1', type: 'FACULTATIVE' },
      },
    });

    for (const requiredField of [
      'LANDOR',
      'TND',
      'Lloyd Assurances',
      'Aveni Re',
      '10%',
      'TDS',
      'Capitaux assurés',
      'Commission totale (Cédante + Courtage)',
      'Net à verser',
      'Tunis, le',
      'Signature et cachet',
    ]) {
      expect(html).toContain(requiredField);
    }
    expect(html).not.toContain('undefined');
  });
});
