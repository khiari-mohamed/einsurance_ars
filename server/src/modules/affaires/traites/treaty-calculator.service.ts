import { BadRequestException, Injectable } from "@nestjs/common";
import { CommissionMode, Periodicite } from "@prisma/client";
import { toMillimes } from "../../../utils/money.util";

// ── Input / Output types ─────────────────────────────────────────

export interface PmdInstalmentResult {
  numeroTranche: number;
  dateEcheance: Date;
  montantBrut: number; // tranche amount before deduction
  tauxDeduction: number; // %
  montantNet: number; // what gets paid
}

export interface TreatyDistributionInput {
  primeCede: number; // total ceded premium before cedante and ARS commissions
  tauxCommissionCedante?: number; // treaty default (%)
  reassureurs: Array<{
    reassureurId: string;
    partPct: number;
    tauxCommissionCedante?: number; // overrides treaty default (%)
    commissionMode: CommissionMode;
    tauxCommissionArs: number; // % (0–100)
    commissionForfait?: number;
  }>;
}

export interface TreatyDistributionResult {
  reassureurId: string;
  primeBrute: number; // allocated gross ceded premium
  commissionCedante: number;
  primeNetteCedante: number;
  commissionArs: number; // brokerage earned by ARS
  primeNetteReassureur: number; // what gets wired to reinsurer
}

export interface LiquidationInput {
  // REC and participation-benefit debit/credit directions remain provisional pending ARS confirmation.
  // DEBIT side (Cedante sends)
  primesCedees: number;
  participationsBenefRecues: number;
  interetsSurDepots: number;
  // CREDIT side (ARS sends / reinsurer receives)
  sinistresPayes: number;
  recConstitues?: number;
  recLiberes?: number;
  reservesConstituees: number; // SAP
  reservesLibereesAnterieur: number;
  commissionCedante: number;
  commissionLiquidationArs: number;
  courtage: number;
  taxes: number;
  pmdDeductible: number; // PMD already paid to deduct
}

export interface LiquidationResult {
  totalDebit: number;
  totalCredit: number;
  soldeNet: number; // positive = cedante owes ARS; negative = ARS owes reinsurers
  soldeDirection: "CEDANTE_DOIT" | "ARS_DOIT" | "EQUILIBRE";
  lines: Array<{ libelle: string; debit: number; credit: number }>;
}

// ── Service ───────────────────────────────────────────────────────

@Injectable()
export class TreatyCalculatorService {
  generatePmdInstalments(
    pmd: number,
    periodicite: Periodicite,
    dateEffet: Date,
    tauxDeduction = 0,
  ): PmdInstalmentResult[] {
    const tranchesCount = this.tranchesFromPeriodicite(periodicite);
    // Split in storage units so the sum always equals the PMD, even when
    // it is not evenly divisible by the number of instalments.
    const totalUnits = toMillimes(pmd);
    const count = BigInt(tranchesCount);
    const baseUnits = totalUnits / count;
    const remainder = totalUnits % count;
    const results: PmdInstalmentResult[] = [];

    for (let i = 1; i <= tranchesCount; i++) {
      const montantBrut =
        Number(baseUnits + (BigInt(i) <= remainder ? 1n : 0n)) / 1000;
      const dateEcheance = this.addMonths(
        dateEffet,
        (i - 1) * (12 / tranchesCount),
      );
      const montantNet = tauxDeduction
        ? this.round3(montantBrut * (1 - tauxDeduction / 100))
        : montantBrut;

      results.push({
        numeroTranche: i,
        dateEcheance,
        montantBrut,
        tauxDeduction,
        montantNet,
      });
    }

    return results;
  }
  calculateTreatyDistribution(
    input: TreatyDistributionInput,
  ): TreatyDistributionResult[] {
    return input.reassureurs.map((r) => {
      // Intermediates stay unrounded; only final amounts are rounded to 3 decimals
      // (Bilan convention, reproduces CDC p.10 / p.17 to the millime).
      const brute = input.primeCede * (r.partPct / 100);
      const primeBrute = this.round3(brute);
      const tauxCommissionCedante =
        r.tauxCommissionCedante ?? input.tauxCommissionCedante ?? 0;
      const commissionCedante = this.round3(
        brute * (tauxCommissionCedante / 100),
      );
      const primeNetteCedante = this.round3(
        brute - brute * (tauxCommissionCedante / 100),
      );

      let commissionArs: number;
      if (r.commissionMode === CommissionMode.FORFAITAIRE) {
        commissionArs = r.commissionForfait ?? 0;
      } else {
        commissionArs = this.round3(brute * (r.tauxCommissionArs / 100));
      }
      if (commissionCedante + commissionArs > primeBrute + 0.0005) {
        throw new BadRequestException(
          "Le courtage dépasse la prime attribuée au réassureur",
        );
      }

      const primeNetteReassureur = this.round3(
        brute -
          brute * (tauxCommissionCedante / 100) -
          (r.commissionMode === CommissionMode.FORFAITAIRE
            ? (r.commissionForfait ?? 0)
            : brute * (r.tauxCommissionArs / 100)),
      );

      return {
        reassureurId: r.reassureurId,
        primeBrute,
        commissionCedante,
        primeNetteCedante,
        commissionArs,
        primeNetteReassureur,
      };
    });
  }
  calculateLiquidation(input: LiquidationInput): LiquidationResult {
    const lines: Array<{ libelle: string; debit: number; credit: number }> = [
      // ── DEBIT SIDE (per CDC §8.3 / BordereauLine) ──────────────
      {
        libelle: "Sinistres payés (part réassureurs)",
        debit: input.sinistresPayes,
        credit: 0,
      },
      {
        libelle: "Réserves constituées (SAP)",
        debit: input.reservesConstituees,
        credit: 0,
      },
      // Provisional direction pending ARS confirmation.
      {
        libelle: "REC constituées",
        debit: input.recConstitues ?? 0,
        credit: 0,
      },
      {
        libelle: "Commission cédante",
        debit: input.commissionCedante,
        credit: 0,
      },
      {
        libelle: "Commission liquidation ARS",
        debit: input.commissionLiquidationArs,
        credit: 0,
      },
      {
        libelle: "Courtage",
        debit: input.courtage,
        credit: 0,
      },
      {
        libelle: "Taxes",
        debit: input.taxes,
        credit: 0,
      },

      // ── CREDIT SIDE (per CDC §8.3 / BordereauLine) ─────────────
      {
        libelle: "Primes cédées",
        debit: 0,
        credit: input.primesCedees,
      },
      {
        libelle: "Réserves libérées antérieures",
        debit: 0,
        credit: input.reservesLibereesAnterieur,
      },
      // Provisional direction pending ARS confirmation.
      {
        libelle: "REC libérées",
        debit: 0,
        credit: input.recLiberes ?? 0,
      },
      // Provisional direction pending ARS confirmation.
      {
        libelle: "Participations bénéficiaires reçues",
        debit: input.participationsBenefRecues,
        credit: 0,
      },
      {
        libelle: "Intérêts sur dépôts",
        debit: 0,
        credit: input.interetsSurDepots,
      },
      {
        libelle: "PMD déductible",
        debit: 0,
        credit: input.pmdDeductible,
      },
    ].filter((l) => l.debit !== 0 || l.credit !== 0);

    const totalDebit = this.round3(lines.reduce((s, l) => s + l.debit, 0));
    const totalCredit = this.round3(lines.reduce((s, l) => s + l.credit, 0));
    const soldeNet = this.round3(totalCredit - totalDebit);

    let soldeDirection: LiquidationResult["soldeDirection"];
    if (Math.abs(soldeNet) < 0.001) {
      soldeDirection = "EQUILIBRE";
    } else if (soldeNet > 0) {
      // More credit than debit → cedante owes ARS → ARS collects
      soldeDirection = "CEDANTE_DOIT";
    } else {
      // More debit than credit → ARS owes reinsurers
      soldeDirection = "ARS_DOIT";
    }

    return { totalDebit, totalCredit, soldeNet, soldeDirection, lines };
  }

  // ── Helpers ──────────────────────────────────────────────────────

  private tranchesFromPeriodicite(p: Periodicite): number {
    switch (p) {
      case Periodicite.TRIMESTRIELLE:
        return 4;
      case Periodicite.SEMESTRIELLE:
        return 2;
      case Periodicite.ANNUELLE:
        return 1;
      default:
        throw new BadRequestException(`Périodicité non prise en charge: ${p}`);
    }
  }

  private addMonths(date: Date, months: number): Date {
    const d = new Date(date);
    const dayOfMonth = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + Math.round(months));
    const lastDayOfMonth = new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
    ).getUTCDate();
    d.setUTCDate(Math.min(dayOfMonth, lastDayOfMonth));
    return d;
  }

  private round3(n: number): number {
    return Math.round(n * 1000) / 1000;
  }
}
