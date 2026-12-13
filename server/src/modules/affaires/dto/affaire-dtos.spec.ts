import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { CreateAffaireDto } from './create-affaire.dto';
import { UpdateAffaireDto } from './update-affaire.dto';
import { CreateNegotiationDto } from './negotiation.dto';
import { CreateFacultativeDto } from '../facultative/dto/create-facultative.dto';
import { CreateTraiteDto } from '../traites/dto/create-traite.dto';
import { UpdateTraiteDto } from '../traites/dto/update-traite.dto';
import { PersistLiquidationDto } from '../traites/dto/persist-liquidation.dto';

// Same options the app's global ValidationPipe should use (whitelist + forbidNonWhitelisted).
const OPTS = { whitelist: true, forbidNonWhitelisted: true } as const;

function flatten(errs: ValidationError[], prefix = ''): string[] {
  return errs.flatMap((e) => {
    const path = prefix ? `${prefix}.${e.property}` : e.property;
    const own = Object.values(e.constraints ?? {}).map((m) => `${path}: ${m}`);
    return [...own, ...flatten(e.children ?? [], path)];
  });
}
async function errorsOf(cls: any, plain: any): Promise<string[]> {
  return flatten(await validate(plainToInstance(cls, plain), OPTS));
}
const has = (errs: string[], needle: string) => errs.some((e) => e.includes(needle));

// ── Fixtures taken from the client documents ─────────────────────
// CDC p.17-18: facultative, ordre 40 %, prime 100 % 532,120, commission cédante 30 %, Continental Re 12 %
const facCdc = (over: any = {}) => ({
  type: 'FACULTATIVE',
  cedanteId: 'ced-gat',
  currency: 'TND',
  chargeDossierId: '6f1c2b2e-9d0a-4f55-8a5e-1f2a3b4c5d6e',
  reassureurs: [{ reassureurId: 'continental-re', partPct: 12, isLeader: true, tauxCommissionArs: 5 }],
  facultativeData: {
    reassuranceType: 'PROPORTIONNEL',
    assureId: 'assure-oil-lybia',
    dateEffet: '2017-01-14',
    dateEcheance: '2017-12-31',
    branche: 'Dommage',
    garantie: 'TDS AVENANT',
    prime100Pct: 532.12,
    tauxCession: 40,
    tauxCommissionCedante: 30,
    guaranteeLines: [{ garantie: 'TOP LOCATION', capitauxAssures100: 135114640.6 }],
  },
  ...over,
});
// CDC p.21 placement structure with explicit annual premium bases for calculation.
const xolCdc = (over: any = {}) => ({
  type: 'TRAITE',
  cedanteId: 'ced-star',
  traiteData: {
    referenceTraite: 'STAR-XOL-2014',
    reassuranceType: 'NON_PROPORTIONNEL',
    formeCouverture: 'EXCES_DE_SINISTRES',
    dateEffet: '2014-01-01',
    dateEcheance: '2014-12-31',
    nonProportionalLines: [
      { priorite: 0, pmd: 112000, portee: 1000000, primeAnnuelle: 210000,
        installments: [{ dateEcheance: '2014-04-01' }, { dateEcheance: '2014-10-01' }],
        placements: [{ reassureurId: 'oman-re', partPct: 3, tauxCommissionCedante: 10 }] },
      { priorite: 1100000, pmd: 8800, portee: 900000, primeAnnuelle: 44000,
        placements: [{ reassureurId: 'oman-re', partPct: 2, tauxCommissionCedante: 10 }] },
    ],
  },
  ...over,
});
// CDC p.20 + p.10: proportional treaty with sections, several reinsurers
const propTreaty = (over: any = {}) => ({
  type: 'TRAITE',
  cedanteId: 'ced-star',
  traiteData: {
    referenceTraite: 'STAR-SURPLUS',
    reassuranceType: 'PROPORTIONNEL',
    dateEffet: '2015-01-01',
    dateEcheance: '2015-12-31',
    accountRubriques: [{ rubrique: 'Incendie', compteReference: '70510000' }],
    sections: [
      { libelle: '1st Surplus', formeCouverture: 'EXCES_DE_PLEIN', anneeSouscription: 2014, primePrevisionnelle: 250000,
        rubrique: 'Incendie',
        placements: [{ reassureurId: 'oman-re', partPct: 2, isLeader: true }] },
      { libelle: '1st Surplus', formeCouverture: 'EXCES_DE_PLEIN', anneeSouscription: 2015, primePrevisionnelle: 100000,
        placements: [{ reassureurId: 'oman-re', partPct: 2 }] },
    ],
  },
  ...over,
});

describe('CreateAffaireDto — type <-> detail', () => {
  it('accepts the CDC p.17-18 facultative example', async () => {
    expect(await errorsOf(CreateAffaireDto, facCdc())).toEqual([]);
  });
  it('FACULTATIVE needs facultativeData and rejects traiteData', async () => {
    const e1 = await errorsOf(CreateAffaireDto, facCdc({ facultativeData: undefined }));
    expect(has(e1, 'facultativeData obligatoire')).toBe(true);
    const e2 = await errorsOf(CreateAffaireDto, facCdc({ traiteData: propTreaty().traiteData }));
    expect(has(e2, 'traiteData interdit')).toBe(true);
  });
  it('TRAITE / FAC_OB need traiteData and reject facultativeData', async () => {
    expect(await errorsOf(CreateAffaireDto, propTreaty())).toEqual([]);
    expect(await errorsOf(CreateAffaireDto, propTreaty({ type: 'FAC_OB' }))).toEqual([]);
    const e = await errorsOf(CreateAffaireDto, propTreaty({ facultativeData: facCdc().facultativeData }));
    expect(has(e, 'facultativeData interdit')).toBe(true);
    const e2 = await errorsOf(CreateAffaireDto, { type: 'FAC_OB', cedanteId: 'x' });
    expect(has(e2, 'traiteData obligatoire')).toBe(true);
  });
  it('allows an affair in quotation without reinsurers yet', async () => {
    expect(await errorsOf(CreateAffaireDto, facCdc({ reassureurs: undefined }))).toEqual([]);
    expect(await errorsOf(CreateAffaireDto, facCdc({ reassureurs: [] }))).toEqual([]);
  });
  it('checks Σ reinsurer shares against the cession rate (facultative)', async () => {
    const over = facCdc({ reassureurs: [{ reassureurId: 'a', partPct: 25 }, { reassureurId: 'b', partPct: 20 }] });
    expect(has(await errorsOf(CreateAffaireDto, over), 'Σ des parts')).toBe(true);
    const ok = facCdc({ reassureurs: [{ reassureurId: 'a', partPct: 25 }, { reassureurId: 'b', partPct: 15 }] });
    expect(await errorsOf(CreateAffaireDto, ok)).toEqual([]);
  });
  it('does NOT impose a 100 % total on a treaty (CDC p.10 sample = 17 %)', async () => {
    const t = propTreaty({
      reassureurs: [{ reassureurId: 'a', partPct: 8 }, { reassureurId: 'b', partPct: 9 }],
      traiteData: { ...propTreaty().traiteData, sections: [] },
    });
    expect(await errorsOf(CreateAffaireDto, t)).toEqual([]);
  });
  it('rejects mixed header and section placements on a proportional treaty', async () => {
    const t = propTreaty({
      reassureurs: [{ reassureurId: 'a', partPct: 8 }],
    });
    expect(has(
      await errorsOf(CreateAffaireDto, t),
      'traité proportionnel: choisir les placements en en-tête ou par section',
    )).toBe(true);
  });
  it('rejects duplicate reinsurers and two leaders', async () => {
    const e = await errorsOf(CreateAffaireDto, facCdc({
      reassureurs: [{ reassureurId: 'a', partPct: 5, isLeader: true }, { reassureurId: 'a', partPct: 5, isLeader: true }],
    }));
    expect(has(e, 'en double')).toBe(true);
    expect(has(e, 'un seul leader')).toBe(true);
  });
  it('non-proportional: header reinsurers are refused (entered per layer)', async () => {
    const e = await errorsOf(CreateAffaireDto, xolCdc({ reassureurs: [{ reassureurId: 'a', partPct: 3 }] }));
    expect(has(e, 'PAR COUCHE')).toBe(true);
  });
  it('accepts a user id or a manually entered chargé de dossier name', async () => {
    expect(has(await errorsOf(CreateAffaireDto, facCdc({ chargeDossierId: 'Ahmed' })), 'chargeDossierId')).toBe(true);
    expect(await errorsOf(CreateAffaireDto, facCdc({ chargeDossierId: null, chargeDossier: 'Ahmed' }))).toEqual([]);
    expect(has(
      await errorsOf(CreateAffaireDto, facCdc({ chargeDossierId: null, chargeDossier: 'A'.repeat(201) })),
      'chargeDossier',
    )).toBe(true);
  });
  it('roe is pointless in TND but accepted in foreign currency', async () => {
    expect(has(await errorsOf(CreateAffaireDto, facCdc({ roe: 3.2 })), 'roe inutile en TND')).toBe(true);
    expect(await errorsOf(CreateAffaireDto, facCdc({ currency: 'usd', roe: 3.2 }))).toEqual([]);
  });
  it('renewal id contradicts origin NOUVELLE', async () => {
    const e = await errorsOf(CreateAffaireDto, facCdc({ origine: 'NOUVELLE', renouvelleDeId: '6f1c2b2e-9d0a-4f55-8a5e-1f2a3b4c5d6e' }));
    expect(has(e, 'origine = NOUVELLE')).toBe(true);
  });
});

describe('Facultative detail', () => {
  const fac = (over: any = {}) => ({ ...facCdc().facultativeData, affaireId: 'aff-1', ...over });
  it('policy number is optional free input; blank becomes null', async () => {
    const dto = plainToInstance(CreateFacultativeDto, fac({ numeroPoliceCedante: '   ' }));
    expect(flatten(await validate(dto, OPTS))).toEqual([]);
    expect(dto.numeroPoliceCedante).toBeNull();
    expect(await errorsOf(CreateFacultativeDto, fac({ numeroPoliceCedante: 'POL-12/2017' }))).toEqual([]);
  });
  it('payeurPrime is exposed and validated', async () => {
    expect(await errorsOf(CreateFacultativeDto, fac({ payeurPrime: 'ASSURE' }))).toEqual([]);
    expect(has(await errorsOf(CreateFacultativeDto, fac({ payeurPrime: 'BANQUE' })), 'payeurPrime')).toBe(true);
  });
  it('proportional requires prime100Pct and tauxCession', async () => {
    const e = await errorsOf(CreateFacultativeDto, fac({ prime100Pct: undefined, tauxCession: undefined }));
    expect(has(e, 'prime100Pct obligatoire')).toBe(true);
    expect(has(e, 'tauxCession obligatoire')).toBe(true);
  });
  it('proportional refuses the layers table, non-proportional accepts it', async () => {
    const line = { priorite: 0, pmd: 5000, portee: 100000, primeAnnuelle: 10000 };
    expect(has(await errorsOf(CreateFacultativeDto, fac({ nonProportionalLines: [line] })), 'nonProportionalLines interdit')).toBe(true);
    const np = fac({ reassuranceType: 'NON_PROPORTIONNEL', nonProportionalLines: [line] });
    expect(await errorsOf(CreateFacultativeDto, np)).toEqual([]);
  });
  it('dates: échéance may equal but not precede effet', async () => {
    expect(await errorsOf(CreateFacultativeDto, fac({ dateEcheance: '2017-01-14' }))).toEqual([]);
    expect(has(await errorsOf(CreateFacultativeDto, fac({ dateEcheance: '2017-01-13' })), 'antérieure')).toBe(true);
  });
  it('contract dates accept calendar dates and reject timestamp-bearing values', async () => {
    expect(await errorsOf(CreateAffaireDto, facCdc())).toEqual([]);
    expect(has(
      await errorsOf(CreateAffaireDto, facCdc({
        facultativeData: { ...facCdc().facultativeData, dateEffet: '2017-01-14T00:00:00.000Z' },
      })),
      'AAAA-MM-JJ',
    )).toBe(true);
    expect(has(
      await errorsOf(UpdateAffaireDto, {
        facultativeData: { dateEffet: '2017-01-14T00:00:00.000Z' },
      }),
      'AAAA-MM-JJ',
    )).toBe(true);
    expect(has(
      await errorsOf(CreateAffaireDto, {
        ...propTreaty(),
        traiteData: { ...propTreaty().traiteData, dateEcheance: '2015-12-31T00:00:00.000Z' },
      }),
      'AAAA-MM-JJ',
    )).toBe(true);
  });
  it('rejects a 4th decimal on money, a rate above 100, and a zero premium', async () => {
    expect(has(await errorsOf(CreateFacultativeDto, fac({ prime100Pct: 10.1234 })), 'prime100Pct')).toBe(true);
    expect(has(await errorsOf(CreateFacultativeDto, fac({ tauxPrime: 100.5 })), 'tauxPrime')).toBe(true);
    expect(has(await errorsOf(CreateFacultativeDto, fac({ prime100Pct: 0 })), 'prime100Pct')).toBe(true);
  });
  it('has no guarantee-premium field (meeting: supprimer au niveau de l’affaire)', async () => {
    const e = await errorsOf(CreateFacultativeDto, fac({ primeGarantie: 10 }));
    expect(has(e, 'primeGarantie should not exist')).toBe(true);
  });
});

describe('Commission rules (CDC p.9, meeting 04/12/2026)', () => {
  const withRe = (re: any) => facCdc({ reassureurs: [{ reassureurId: 'a', partPct: 12, ...re }] });
  it('CDC p.10 rates 32.5 % + 4 % are valid', async () => {
    expect(await errorsOf(CreateAffaireDto, withRe({ tauxCommissionCedante: 32.5, tauxCommissionArs: 4 }))).toEqual([]);
  });
  it('FORFAITAIRE needs a manual amount; CALCULABLE refuses one', async () => {
    expect(has(await errorsOf(CreateAffaireDto, withRe({ commissionMode: 'FORFAITAIRE' })), 'commissionForfait obligatoire')).toBe(true);
    expect(await errorsOf(CreateAffaireDto, withRe({ commissionMode: 'FORFAITAIRE', commissionForfait: 1500 }))).toEqual([]);
    expect(has(await errorsOf(CreateAffaireDto, withRe({ commissionForfait: 10 })), 'interdit en mode CALCULABLE')).toBe(true);
  });
  it('cédante + courtage above 100 % would make the net negative', async () => {
    const e = await errorsOf(CreateAffaireDto, withRe({ tauxCommissionCedante: 70, tauxCommissionArs: 40 }));
    expect(has(e, 'net négatif')).toBe(true);
  });
});

describe('Non-proportional layers (CDC p.21, meeting 04/12/2026)', () => {
  it('accepts the CDC p.21 example: two layers, own reinsurers, instalments', async () => {
    expect(await errorsOf(CreateAffaireDto, xolCdc())).toEqual([]);
  });
  const lineOf = (l: any) => xolCdc({
    traiteData: {
      ...xolCdc().traiteData,
      nonProportionalLines: [{
        ...(!('epi' in l) && !('tauxPrime' in l) ? { primeAnnuelle: 100 } : {}),
        ...l,
      }],
    },
  });
  it('PMD is mandatory ("pas de XOL sans PMD")', async () => {
    expect(has(await errorsOf(CreateAffaireDto, lineOf({ priorite: 0, portee: 1000 })), 'pmd')).toBe(true);
    expect(has(await errorsOf(CreateAffaireDto, lineOf({ priorite: 0, pmd: 0, portee: 1000 })), 'pmd')).toBe(true);
  });
  it('requires an explicit annual premium or an EPI/rate pair; PMD alone is not used as annual premium', async () => {
    expect(await errorsOf(CreateAffaireDto, lineOf({ priorite: 0, pmd: 1000, portee: 1000 }))).toEqual([]);
    expect(await errorsOf(CreateAffaireDto, lineOf({ priorite: 0, pmd: 1000, portee: 1000, epi: 1000000, tauxPrime: 2 }))).toEqual([]);
    expect(has(await errorsOf(CreateAffaireDto, lineOf({ priorite: 0, pmd: 1000, portee: 1000, epi: 1000000 })), 'vont ensemble')).toBe(true);
    expect(has(await errorsOf(CreateAffaireDto, lineOf({
      priorite: 0, pmd: 1000, portee: 1000, primeAnnuelle: undefined,
    })), 'le PMD ne remplace pas')).toBe(true);
  });
  it('priority may be 0 (layer "0 → 1 000 000")', async () => {
    expect(await errorsOf(CreateAffaireDto, lineOf({ priorite: 0, pmd: 1, portee: 1000000 }))).toEqual([]);
  });
  it('instalments: duplicate numbers refused; tauxTranche must total 100', async () => {
    const dup = lineOf({ priorite: 0, pmd: 1, portee: 1, installments: [
      { numeroTranche: 1, dateEcheance: '2014-04-01' }, { numeroTranche: 1, dateEcheance: '2014-10-01' }] });
    expect(has(await errorsOf(CreateAffaireDto, dup), 'numéros de tranche en double')).toBe(true);
    const bad = lineOf({ priorite: 0, pmd: 1, portee: 1, installments: [
      { dateEcheance: '2014-04-01', tauxTranche: 50 }, { dateEcheance: '2014-10-01', tauxTranche: 40 }] });
    expect(has(await errorsOf(CreateAffaireDto, bad), 'Σ tauxTranche')).toBe(true);
    const half = lineOf({ priorite: 0, pmd: 1, portee: 1, installments: [
      { dateEcheance: '2014-04-01', tauxTranche: 50 }, { dateEcheance: '2014-10-01', tauxTranche: 50 }] });
    expect(await errorsOf(CreateAffaireDto, half)).toEqual([]);
  });
  it('instalment dates must be strictly increasing', async () => {
    const invalid = lineOf({ priorite: 0, pmd: 1, portee: 1, installments: [
      { dateEcheance: '2014-10-01' }, { dateEcheance: '2014-04-01' },
    ] });
    expect(has(await errorsOf(CreateAffaireDto, invalid), 'dates de tranche')).toBe(true);
  });
  it('placement: partPct > 0, Σ ≤ 100 per layer, one leader, isLeader accepted', async () => {
    expect(has(await errorsOf(CreateAffaireDto, lineOf({ priorite: 0, pmd: 1, portee: 1,
      placements: [{ reassureurId: 'a', partPct: 0 }] })), 'partPct')).toBe(true);
    expect(has(await errorsOf(CreateAffaireDto, lineOf({ priorite: 0, pmd: 1, portee: 1,
      placements: [{ reassureurId: 'a', partPct: 60 }, { reassureurId: 'b', partPct: 50 }] })), 'Σ partPct')).toBe(true);
    expect(await errorsOf(CreateAffaireDto, lineOf({ priorite: 0, pmd: 1, portee: 1,
      placements: [{ reassureurId: 'a', partPct: 60, isLeader: true }, { reassureurId: 'b', partPct: 40 }] }))).toEqual([]);
  });
  it('manual brokerage commission per placement', async () => {
    const e = await errorsOf(CreateAffaireDto, lineOf({ priorite: 0, pmd: 1, portee: 1,
      placements: [{ reassureurId: 'a', partPct: 10, commissionMode: 'FORFAITAIRE' }] }));
    expect(has(e, 'commissionForfait obligatoire')).toBe(true);
  });
});

describe('Traité / FAC-OB detail', () => {
  const tr = (over: any = {}) => ({ ...propTreaty().traiteData, affaireId: 'aff-2', ...over });
  it('accepts the CDC p.20 proportional treaty with sections', async () => {
    expect(await errorsOf(CreateTraiteDto, tr())).toEqual([]);
  });
  it('referenceTraite is mandatory', async () => {
    expect(has(await errorsOf(CreateTraiteDto, tr({ referenceTraite: '  ' })), 'referenceTraite')).toBe(true);
    expect(has(await errorsOf(CreateTraiteDto, tr({ referenceTraite: undefined })), 'referenceTraite')).toBe(true);
  });
  it('periodicite is optional (default applied by the service/DB)', async () => {
    expect(await errorsOf(CreateTraiteDto, tr({ periodicite: undefined }))).toEqual([]);
    expect(has(await errorsOf(CreateTraiteDto, tr({ periodicite: 'MENSUELLE' })), 'periodicite')).toBe(true);
  });
  it('proportional <-> sections, non-proportional <-> layers', async () => {
    const line = { priorite: 0, pmd: 1, portee: 1 };
    expect(has(await errorsOf(CreateTraiteDto, tr({ nonProportionalLines: [line] })), 'nonProportionalLines interdit')).toBe(true);
    expect(has(await errorsOf(CreateTraiteDto, tr({ reassuranceType: 'NON_PROPORTIONNEL', formeCouverture: 'EXCES_DE_SINISTRES' })), 'sections interdites')).toBe(true);
  });
  it('coverage form must match the type (CDC p.2 tree)', async () => {
    expect(has(await errorsOf(CreateTraiteDto, tr({ formeCouverture: 'STOP_LOSS' })), "n'est pas proportionnelle")).toBe(true);
    const sec = tr({ sections: [{ libelle: 'X', formeCouverture: 'EXCES_DE_SINISTRES', anneeSouscription: 2015 }] });
    expect(has(await errorsOf(CreateTraiteDto, sec), 'sections[0]')).toBe(true);
  });
  it('section rubrique must exist in accountRubriques; rubriques / tranches unique', async () => {
    const bad = tr({ sections: [{ libelle: 'X', formeCouverture: 'QUOTA_PART', anneeSouscription: 2015, rubrique: 'Vol' }] });
    expect(has(await errorsOf(CreateTraiteDto, bad), 'absente de accountRubriques')).toBe(true);
    const dup = tr({ accountRubriques: [{ rubrique: 'Incendie', compteReference: '1' }, { rubrique: 'Incendie', compteReference: '2' }] });
    expect(has(await errorsOf(CreateTraiteDto, dup), 'rubrique en double')).toBe(true);
    const tranche = tr({ pmdInstalments: [
      { numeroTranche: 1, dateEcheance: '2015-04-01', montant: 10 }, { numeroTranche: 1, dateEcheance: '2015-10-01', montant: 10 }] });
    expect(has(await errorsOf(CreateTraiteDto, tranche), 'numéro de tranche en double')).toBe(true);
  });
  it('requires a 100% premium input for each treaty section', async () => {
    const e = await errorsOf(CreateTraiteDto, tr({
      sections: [{
        libelle: 'X',
        formeCouverture: 'QUOTA_PART',
        anneeSouscription: 2015,
        primePrevisionnelle: undefined,
      }],
    }));
    expect(has(e, 'primePrevisionnelle')).toBe(true);
  });
  it('PMD instalment numbers must be integers', async () => {
    const e = await errorsOf(CreateTraiteDto, tr({ pmdInstalments: [{ numeroTranche: 1.5, dateEcheance: '2015-04-01', montant: 10, tauxDeduction: 10 }] }));
    expect(has(e, 'numeroTranche')).toBe(true);
  });
  it('anneeSouscription of the treaty is server-derived, not accepted', async () => {
    expect(has(await errorsOf(CreateTraiteDto, tr({ anneeSouscription: 2015 })), 'anneeSouscription should not exist')).toBe(true);
  });
});

describe('Updates', () => {
  it('UpdateAffaireDto accepts a genuinely partial nested payload', async () => {
    expect(await errorsOf(UpdateAffaireDto, { facultativeData: { tauxCession: 30 } })).toEqual([]);
    expect(await errorsOf(UpdateAffaireDto, { traiteData: { dateAvisResiliation: '2026-09-30' } })).toEqual([]);
    expect(await errorsOf(UpdateAffaireDto, { nom: 'Renouvellement 2027' })).toEqual([]);
  });
  it('UpdateAffaireDto refuses identity changes', async () => {
    expect(has(await errorsOf(UpdateAffaireDto, { type: 'TRAITE' }), 'type should not exist')).toBe(true);
    expect(has(await errorsOf(UpdateAffaireDto, { cedanteId: 'x' }), 'cedanteId should not exist')).toBe(true);
    expect(has(await errorsOf(UpdateAffaireDto, { facultativeData: { reassuranceType: 'NON_PROPORTIONNEL' } }), 'reassuranceType should not exist')).toBe(true);
  });
  it('partial update does not wrongly trigger the create-only rules', async () => {
    // only roe sent: the stored currency is unknown here, so no "roe inutile en TND" error
    expect(await errorsOf(UpdateAffaireDto, { roe: 3.25 })).toEqual([]);
    expect(await errorsOf(UpdateTraiteDto, { pmd: 1000 })).toEqual([]);
  });
  it('UpdateTraiteDto still validates what is sent', async () => {
    expect(has(await errorsOf(UpdateTraiteDto, { tauxCommissionCedante: 120 }), 'tauxCommissionCedante')).toBe(true);
  });
});

describe('Liquidation + negotiation', () => {
  const liq = { primesCedees: 1, participationsBenefRecues: 0, interetsSurDepots: 0, sinistresPayes: 0,
    reservesConstituees: 0, reservesLibereesAnterieur: 0, commissionCedante: 0, commissionLiquidationArs: 0,
    courtage: 0, taxes: 0, pmdDeductible: 0, periodeDebut: '2026-01-01', periodeFin: '2026-03-31' };
  it('uses the Prisma spelling participationsBenefRecues', async () => {
    expect(await errorsOf(PersistLiquidationDto, liq)).toEqual([]);
    expect(await errorsOf(PersistLiquidationDto, {
      ...liq,
      recConstitues: 12.5,
      recLiberes: 2,
    })).toEqual([]);
    const { participationsBenefRecues, ...legacy } = liq as any;
    expect(has(await errorsOf(PersistLiquidationDto, { ...legacy, participationsBenefReçues: 0 }), 'participationsBenefRecues')).toBe(true);
  });
  it('allows signed statement values for ceding premium, commission and brokerage', async () => {
    expect(await errorsOf(PersistLiquidationDto, {
      ...liq,
      primesCedees: -59.772,
      commissionCedante: -23.909,
      courtage: -1.494,
    })).toEqual([]);
  });
  it('period end cannot precede start', async () => {
    expect(has(await errorsOf(PersistLiquidationDto, { ...liq, periodeFin: '2025-12-31' }), 'periodeFin')).toBe(true);
  });
  it('negotiation: deadline cannot precede date; reassureurId accepted', async () => {
    const n = { date: '2026-12-08', counterparty: 'CICA RE', subject: 'PRIME_TAUX', reassureurId: 'cica-re' };
    expect(await errorsOf(CreateNegotiationDto, n)).toEqual([]);
    expect(has(await errorsOf(CreateNegotiationDto, { ...n, deadline: '2026-12-01' }), 'deadline')).toBe(true);
    expect(await errorsOf(CreateNegotiationDto, { ...n, deadline: '' })).toEqual([]);
  });
});
