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
  epi: number;
  tauxPrime: number;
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

  nonProportionalPremiumBase(input: Pick<NonProportionalLineInput, 'pmd' | 'epi' | 'tauxPrime'>): number {
    if (input.pmd <= 0) {
      throw new BadRequestException('Un PMD positif est obligatoire pour chaque couche XOL');
    }
    return input.pmd;
  }

  calculateNonProportionalPlacement(
    prime100: number,
    placement: NonProportionalPlacementInput,
    installmentDates: string[] = [],
  ) {
    const gross = prime100 * (placement.partPct / 100);
    const cedanteRate = placement.tauxCommissionCedante ?? 0;
    const arsRate = placement.tauxCommissionArs ?? 0;
    const commissionCedante = gross * (cedanteRate / 100);
    const commissionArs = gross * (arsRate / 100);
    const totals = {
      primePourOrdre: this.round3(gross),
      commissionCedante: this.round3(commissionCedante),
      commissionArs: this.round3(commissionArs),
      primeNette: this.round3(gross - commissionCedante - commissionArs),
    };
    const sortedDates = installmentDates.map((date) => new Date(date));
    if (sortedDates.some((date) => Number.isNaN(date.getTime()))) {
      throw new BadRequestException('Date de tranche XOL invalide');
    }
    if (sortedDates.some((date, index) => index > 0 && date <= sortedDates[index - 1])) {
      throw new BadRequestException('Les dates de tranche XOL doivent être strictement croissantes');
    }
    const splitTotal = (total: number, amountPerTranche: number) =>
      sortedDates.map((_, index) => index === sortedDates.length - 1
        ? this.round3(total - sortedDates.slice(0, -1).reduce((sum) => sum + this.round3(amountPerTranche), 0))
        : this.round3(amountPerTranche));
    const tranchePrimes = splitTotal(totals.primePourOrdre, gross / (sortedDates.length || 1));
    const trancheCedantes = splitTotal(totals.commissionCedante, commissionCedante / (sortedDates.length || 1));
    const trancheArsAmounts = splitTotal(totals.commissionArs, commissionArs / (sortedDates.length || 1));
    const installments = sortedDates.map((dateEcheance, index) => {
      const tranchePrime = tranchePrimes[index];
      const trancheCedante = trancheCedantes[index];
      const trancheArs = trancheArsAmounts[index];
      return {
        numeroTranche: index + 1,
        dateEcheance,
        primeBrute: tranchePrime,
        commissionCedante: trancheCedante,
        commissionArs: trancheArs,
        primeNette: this.round3(tranchePrime - trancheCedante - trancheArs),
      };
    });
    return { ...totals, installments };
  }

  private round3(n: number): number {
    return Math.round(n * 1000) / 1000;
  }
}