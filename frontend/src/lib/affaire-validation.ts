import {
  CommissionMode,
  type NonProportionalLineInput,
  type PmdInstalmentInput,
  type TraiteSectionInput,
} from '../types/affaire.types';

const PCT_TOLERANCE = 0.0001;

export function validateTreatySections(sections: TraiteSectionInput[]): string[] {
  const errors: string[] = [];
  for (const [sectionIndex, section] of sections.entries()) {
    const label = `section ${sectionIndex + 1}`;
    if (!section.libelle.trim()) errors.push(`La ${label} doit avoir un libellé`);
    if (!section.formeCouverture) errors.push(`La forme de couverture de la ${label} est obligatoire`);
    if (!section.anneeSouscription) errors.push(`L'année de souscription de la ${label} est obligatoire`);
    if (!(section.primePrevisionnelle > 0)) {
      errors.push(`La prime prévisionnelle de la ${label} doit être positive`);
    }

    const placements = section.placements ?? [];
    const share = placements.reduce((sum, placement) => sum + placement.partPct, 0);
    if (share > 100 + PCT_TOLERANCE) {
      errors.push(`La somme des parts de la ${label} ne peut pas dépasser 100%`);
    }

    const ids = new Set<string>();
    let leaders = 0;
    for (const placement of placements) {
      if (!placement.reassureurId) {
        errors.push(`Chaque placement de la ${label} doit avoir un réassureur`);
      } else if (ids.has(placement.reassureurId)) {
        errors.push(`Un réassureur est dupliqué dans la ${label}`);
      }
      ids.add(placement.reassureurId);
      if (placement.isLeader) leaders += 1;
    }
    if (leaders > 1) errors.push(`La ${label} ne peut avoir qu'un seul leader`);
  }
  return errors;
}

export function validateXolLines(lines: NonProportionalLineInput[]): string[] {
  const errors: string[] = [];
  for (const [lineIndex, line] of lines.entries()) {
    const label = `couche ${lineIndex + 1}`;
    if (!(line.priorite >= 0)) errors.push(`La priorité de la ${label} doit être positive ou nulle`);
    if (!(line.pmd > 0)) errors.push(`Le PMD de la ${label} doit être positif`);
    if (!(line.portee > 0)) errors.push(`La portée de la ${label} doit être positive`);

    const hasEpiRate = line.epi != null && line.tauxPrime != null;
    if (!hasEpiRate && !(Number(line.primeAnnuelle) > 0)) {
      errors.push(`La ${label} doit avoir EPI + taux ou une prime annuelle convenue`);
    }
    if (
      hasEpiRate
      && line.primeAnnuelle != null
      && Math.abs(
        Number(line.primeAnnuelle) - Number(line.epi) * Number(line.tauxPrime) / 100,
      ) > 0.001
    ) {
      errors.push(`La prime annuelle de la ${label} ne correspond pas à EPI × taux`);
    }

    const placements = line.placements ?? [];
    const share = placements.reduce((sum, placement) => sum + placement.partPct, 0);
    if (share > 100 + PCT_TOLERANCE) {
      errors.push(`La somme des parts de la ${label} ne peut pas dépasser 100%`);
    }

    const ids = new Set<string>();
    let leaders = 0;
    for (const placement of placements) {
      if (!placement.reassureurId) {
        errors.push(`Chaque placement de la ${label} doit avoir un réassureur`);
      } else if (ids.has(placement.reassureurId)) {
        errors.push(`Un réassureur est dupliqué dans la ${label}`);
      }
      ids.add(placement.reassureurId);
      if (placement.isLeader) leaders += 1;
      if (
        placement.commissionMode === CommissionMode.CALCULABLE
        && (placement.tauxCommissionArs == null)
      ) {
        errors.push(`Le taux ARS est obligatoire pour un placement calculable de la ${label}`);
      }
      if (
        placement.commissionMode === CommissionMode.FORFAITAIRE
        && (placement.commissionForfait == null)
      ) {
        errors.push(`Le forfait ARS est obligatoire pour un placement forfaitaire de la ${label}`);
      }
    }
    if (leaders > 1) errors.push(`La ${label} ne peut avoir qu'un seul leader`);

    const installments = line.installments ?? [];
    if (installments.some((installment, index) =>
      index > 0 && installment.dateEcheance <= installments[index - 1].dateEcheance
    )) {
      errors.push(`Les dates de tranche de la ${label} doivent être strictement croissantes`);
    }
    const rates = installments.filter((installment) => installment.tauxTranche != null);
    if (rates.length > 0 && rates.length !== installments.length) {
      errors.push(`Les taux de tranche de la ${label} doivent être renseignés sur toutes les tranches`);
    }
    if (
      rates.length === installments.length
      && installments.length > 0
      && Math.abs(
        rates.reduce((sum, installment) => sum + Number(installment.tauxTranche), 0) - 100,
      ) > PCT_TOLERANCE
    ) {
      errors.push(`La somme des taux de tranche de la ${label} doit être 100%`);
    }
  }
  return errors;
}

export function validatePmdInstalments(
  installments: PmdInstalmentInput[],
  pmd: number | undefined,
): string[] {
  if (installments.length === 0 || !(Number(pmd) > 0)) return [];
  const total = installments.reduce((sum, installment) => sum + installment.montant, 0);
  return Math.abs(total - Number(pmd)) > 0.0005
    ? [`Le total des tranches PMD doit être égal au PMD (${Number(pmd).toFixed(3)})`]
    : [];
}
