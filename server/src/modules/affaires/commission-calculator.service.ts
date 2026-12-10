import { Injectable, BadRequestException } from '@nestjs/common';
import { CommissionMode } from '@prisma/client';

export interface CommissionInput {
  /** Legacy affaire-level premium, used when a line has no own premium. */
  prime100Pct: number;
  /** Legacy affaire-level cedante rate, used when a line has no own rate. */
  tauxCommissionCedante?: number;
  reassureurs: {
    reassureurId: string;
    prime100Pct?: number;
    tauxCommissionCedante?: number;
    /** Part placée — % of the 100% premium (facultative) */
    partPct: number;
    commissionMode: CommissionMode;
    /** ARS commission (courtage) rate, % (0–100) */
    tauxCommissionArs?: number;
    commissionForfait?: number;
  }[];
}

export interface CommissionResult {
  reassureurId: string;
  primeBrute: number;            // prime cédée share = prime100 × part%
  commissionArs: number;         // rému ARS (courtage)
  commissionCedante: number;     // rému cédante
  primeNetteCedante: number;     // primeBrute − commissionCedante
  primeNetteReassureur: number;  // primeBrute − commissionCedante − commissionArs
}

export interface NonProportionalLineInput {
  priorite: number;
  pmd: number;
  portee: number;
  epi?: number | null;
  tauxPrime?: number | null;
  primeAnnuelle?: number | null;
  tauxCommissionCedante?: number;
  tauxCommissionArs?: number;
}

export interface NonProportionalLineResult extends NonProportionalLineInput {
  primeAnnuelle: number;
  commissionCedante: number;
  commissionArs: number;
  primeNette: number;
}

export interface NonProportionalPlacementInput {
  partPct: number;
  tauxCommissionCedante?: number;
  tauxCommissionArs?: number;
  commissionMode?: CommissionMode;
  commissionForfait?: number | null;
}

export interface NonProportionalInstallmentInput {
  dateEcheance: string | Date;
  numeroTranche?: number;
  tauxTranche?: number | null;
}

@Injectable()
export class CommissionCalculatorService {
  /**
   * Client definitions (email "Avancement App Réass"):
   *  prime cédée        = part × prime@100%
   *  rému cédante       = prime cédée × taux com cédante
   *  rému ARS           = prime cédée × taux com ARS
   *  prime nette cédante    = prime cédée − com cédante
   *  prime nette réassureur = prime cédée − com cédante − com courtage
   * Intermediates stay unrounded; each output is rounded to 3 decimals once.
   */
  calculate(input: CommissionInput): CommissionResult[] {
    return input.reassureurs.map((r) => {
      const prime100 = r.prime100Pct ?? input.prime100Pct;
      const prime = prime100 * (r.partPct / 100);
      const commissionCedante = prime * ((r.tauxCommissionCedante ?? input.tauxCommissionCedante ?? 0) / 100);
      const commissionArs =
        r.commissionMode === CommissionMode.FORFAITAIRE
          ? r.commissionForfait ?? 0
          : prime * ((r.tauxCommissionArs ?? 0) / 100);
      if (commissionCedante + commissionArs > prime) {
        throw new BadRequestException('Les commissions dépassent la prime brute');
      }

      return {
        reassureurId: r.reassureurId,
        primeBrute: this.round3(prime),
        commissionArs: this.round3(commissionArs),
        commissionCedante: this.round3(commissionCedante),
        primeNetteCedante: this.round3(prime - commissionCedante),
        primeNetteReassureur: this.round3(prime - commissionCedante - commissionArs),
      };
    });
  }

  /**
   * Validate that the shares total `expectedTotal`.
   * Facultative: expectedTotal = tauxCession. Treaty: 100 (default).
   */
  validateShares(reassureurs: { partPct: number }[], expectedTotal = 100): void {
    const total = reassureurs.reduce((sum, r) => sum + Number(r.partPct), 0);
    if (Math.abs(total - expectedTotal) > 0.001) {
      throw new BadRequestException(
        `La somme des participations doit être égale à ${expectedTotal.toFixed(4)}% (actuel: ${total.toFixed(4)}%)`,
      );
    }
  }

  /**
   * Cap rule: placed shares can never exceed `max` (Fac: tauxCession, treaty: 100).
   * A partial placement is valid while the affaire is still being placed (EN_COTATION / PREVISION);
   * completeness is checked separately at PLACEMENT_REALISE (validateShares).
   */
  validateSharesCap(reassureurs: { partPct: number }[], max = 100): void {
    const total = reassureurs.reduce((sum, r) => sum + Number(r.partPct), 0);
    if (total > max + 0.0001) {
      throw new BadRequestException(
        `La somme des participations ne peut pas dépasser ${max.toFixed(4)}% (actuel: ${total.toFixed(4)}%)`,
      );
    }
  }

  calculateNonProportionalLine(input: NonProportionalLineInput): NonProportionalLineResult {
    const primeAnnuelle = this.nonProportionalPremiumBase(input);
    const commissionCedante = primeAnnuelle * ((input.tauxCommissionCedante ?? 0) / 100);
    const commissionArs = primeAnnuelle * ((input.tauxCommissionArs ?? 0) / 100);
    return {
      ...input,
      primeAnnuelle: this.round3(primeAnnuelle),
      commissionCedante: this.round3(commissionCedante),
      commissionArs: this.round3(commissionArs),
      primeNette: this.round3(primeAnnuelle - commissionCedante - commissionArs),
    };
  }

  nonProportionalPremiumBase(
    input: Pick<NonProportionalLineInput, 'pmd' | 'epi' | 'tauxPrime' | 'primeAnnuelle'>,
  ): number {
    if (input.pmd <= 0) {
      throw new BadRequestException('Un PMD positif est obligatoire pour chaque couche XOL');
    }
    const hasEpi = input.epi !== undefined && input.epi !== null;
    const hasRate = input.tauxPrime !== undefined && input.tauxPrime !== null;
    if (hasEpi !== hasRate) {
      throw new BadRequestException('EPI et taux de prime doivent être fournis ensemble');
    }
    if (hasEpi && hasRate) {
      const calculatedPremium = Number(input.epi) * Number(input.tauxPrime) / 100;
      if (
        'primeAnnuelle' in input
        && input.primeAnnuelle !== undefined
        && input.primeAnnuelle !== null
        && Math.abs(input.primeAnnuelle - calculatedPremium) > 0.001
      ) {
        throw new BadRequestException('La prime annuelle doit correspondre à EPI × taux de prime');
      }
      return this.round3(calculatedPremium);
    }
    if (
      'primeAnnuelle' in input
      && input.primeAnnuelle !== undefined
      && input.primeAnnuelle !== null
    ) {
      return this.round3(input.primeAnnuelle);
    }
    throw new BadRequestException(
      'Fournissez EPI et taux de prime, ou une prime annuelle convenue; le PMD ne remplace pas la prime annuelle',
    );
  }

  calculateNonProportionalPlacement(
    prime100: number,
    placement: NonProportionalPlacementInput,
    installments: NonProportionalInstallmentInput[] = [],
  ) {
    const gross = prime100 * (placement.partPct / 100);
    const cedanteRate = placement.tauxCommissionCedante ?? 0;
    const arsRate = placement.tauxCommissionArs ?? 0;
    const commissionCedante = gross * (cedanteRate / 100);
    const mode = placement.commissionMode ?? CommissionMode.CALCULABLE;
    if (mode === CommissionMode.FORFAITAIRE && placement.commissionForfait == null) {
      throw new BadRequestException('commissionForfait est obligatoire en mode FORFAITAIRE');
    }
    if (mode === CommissionMode.FORFAITAIRE && arsRate !== 0) {
      throw new BadRequestException('tauxCommissionArs ne peut pas être utilisé en mode FORFAITAIRE');
    }
    if (mode === CommissionMode.CALCULABLE && placement.commissionForfait != null) {
      throw new BadRequestException('commissionForfait est interdit en mode CALCULABLE');
    }
    const commissionArs = mode === CommissionMode.FORFAITAIRE
      ? placement.commissionForfait!
      : gross * (arsRate / 100);
    if (commissionCedante + commissionArs > gross) {
      throw new BadRequestException('Les commissions dépassent la prime brute de la couche');
    }
    const totals = {
      primePourOrdre: this.round3(gross),
      commissionCedante: this.round3(commissionCedante),
      commissionArs: this.round3(commissionArs),
      primeNette: this.round3(gross - commissionCedante - commissionArs),
    };
    const dates = installments.map((item) =>
      new Date(item.dateEcheance instanceof Date ? item.dateEcheance.getTime() : item.dateEcheance),
    );
    if (dates.some((date) => Number.isNaN(date.getTime()))) {
      throw new BadRequestException('Date de tranche XOL invalide');
    }
    if (dates.some((date, index) => index > 0 && date <= dates[index - 1])) {
      throw new BadRequestException('Les dates de tranche XOL doivent être strictement croissantes');
    }
    const trancheRates = installments.map((item) => item.tauxTranche);
    const hasTrancheRates = trancheRates.some((rate) => rate !== undefined && rate !== null);
    if (hasTrancheRates && trancheRates.some((rate) => rate === undefined || rate === null)) {
      throw new BadRequestException('tauxTranche doit être renseigné pour toutes les tranches ou aucune');
    }
    if (hasTrancheRates && Math.abs(trancheRates.reduce((sum, rate) => sum + (rate ?? 0), 0) - 100) > 0.001) {
      throw new BadRequestException('La somme des taux de tranche doit être égale à 100 %');
    }
    const weights = installments.length === 0
      ? []
      : hasTrancheRates
        ? trancheRates.map((rate) => (rate ?? 0) / 100)
        : installments.map(() => 1 / installments.length);
    const allocate = (total: number) => {
      let allocated = 0;
      return weights.map((weight, index) => {
        const amount = index === weights.length - 1
          ? this.round3(total - allocated)
          : this.round3(total * weight);
        allocated = this.round3(allocated + amount);
        return amount;
      });
    };
    const tranchePrimes = allocate(totals.primePourOrdre);
    const trancheCedantes = allocate(totals.commissionCedante);
    const trancheArsAmounts = allocate(totals.commissionArs);
    const calculatedInstallments = installments.map((item, index) => {
      const dateEcheance = dates[index];
      const tranchePrime = tranchePrimes[index];
      const trancheCedante = trancheCedantes[index];
      const trancheArs = trancheArsAmounts[index];
      return {
        numeroTranche: item.numeroTranche ?? index + 1,
        dateEcheance,
        primeBrute: tranchePrime,
        commissionCedante: trancheCedante,
        commissionArs: trancheArs,
        primeNette: this.round3(tranchePrime - trancheCedante - trancheArs),
      };
    });
    return { ...totals, installments: calculatedInstallments };
  }

  private round3(n: number): number {
    return Math.round(n * 1000) / 1000;
  }
}