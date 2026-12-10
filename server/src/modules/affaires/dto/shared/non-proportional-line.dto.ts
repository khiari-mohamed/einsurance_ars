import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray, IsBoolean, IsEnum, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString,
  Max, Min, ValidateNested,
} from 'class-validator';
import { CommissionMode } from '@prisma/client';
import {
  MONEY, MONEY_MAX, PCT, PCT_TOLERANCE, duplicates, emptyToNull, isNil, sum,
} from './dto-helpers';
import { IsCalendarDate, ShapeCheck, commissionRatesIssues, reinsurerListIssues } from './validators';
import { commissionModeIssues } from './affaire-reassureur.dto';

/**
 * Instalment schedule of a layer (CDC p.21: "First instalment 01/04/2014 / Second instalment 01/10/2014").
 * The per-reinsurer amounts (primeBrute, commissions, primeNette of NonProportionalInstallment) are
 * CALCULATED by the service from this schedule; they are not accepted from the client.
 */
export class NonProportionalInstallmentDto {
  @ApiPropertyOptional({ description: 'N° de tranche (≥ 1, unique dans la couche). Défaut: position dans la liste.' })
  @IsOptional() @IsInt() @Min(1)
  numeroTranche?: number;

  @ApiProperty({ example: '2026-04-01' })
  @IsCalendarDate({ message: "La date d'échéance de la tranche doit être une date valide (AAAA-MM-JJ)" })
  dateEcheance: string;

  @ApiPropertyOptional({
    description:
      "% de la prime de la couche payé à cette tranche. [ASSUMPTION] si aucune tranche n'en a, répartition égale (CDC p.21: 50/50). Σ = 100 si fourni.",
  })
  @IsOptional() @IsNumber(PCT) @Min(0.0001) @Max(100)
  tauxTranche?: number;
}

/** A reinsurer on ONE layer: each XOL line has its own reinsurers, premiums and commissions (meeting 04/12/2026). */
export class NonProportionalPlacementDto {
  @ApiProperty()
  @IsString() @IsNotEmpty()
  @ShapeCheck((o) => [
    ...commissionModeIssues(o, 'placement XOL'),
    ...commissionRatesIssues(o.tauxCommissionCedante, o.tauxCommissionArs, 'placement XOL'),
  ])
  reassureurId: string;

  @ApiProperty({ description: "% de la couche (DB: 0 < partPct ≤ 100)" })
  @IsNumber(PCT) @Min(0.0001) @Max(100)
  partPct: number;

  @ApiPropertyOptional({ description: 'Leader de la couche (au plus un par couche)' })
  @IsOptional() @IsBoolean()
  isLeader?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsNumber(PCT) @Min(0) @Max(100)
  tauxCommissionCedante?: number;

  @ApiPropertyOptional({ description: 'Taux de courtage ARS (%) — mode CALCULABLE' })
  @IsOptional() @IsNumber(PCT) @Min(0) @Max(100)
  tauxCommissionArs?: number;

  @ApiPropertyOptional({ enum: CommissionMode })
  @IsOptional() @IsEnum(CommissionMode)
  commissionMode?: CommissionMode;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Courtage ARS saisi en mode FORFAITAIRE; le mode et le montant sont conservés pour recalcul ultérieur.',
  })
  @IsOptional() @Transform(emptyToNull) @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  commissionForfait?: number | null;
}

/**
 * One XOL / stop-loss layer. "Chaque ligne est comme une affaire à part mais fait partie de la même affaire":
 * own reinsurers + premiums + commissions, then a global recap computed by the service (meeting 04/12/2026).
 * Parent is the TraiteAffaire (traité, FAC/OB) or the FacultativeAffaire (non-proportional facultative).
 */
export class NonProportionalLineDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0)
  ordre?: number;

  @ApiProperty({ description: "Priorité (seuil d'intervention) — peut valoir 0" })
  @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  @ShapeCheck((o) => {
    const issues: string[] = [];
    // epi x tauxPrime = prime annuelle [CDC p.2]: one without the other is meaningless
    if (isNil(o.epi) !== isNil(o.tauxPrime))
      issues.push('epi et tauxPrime vont ensemble (prime annuelle = taux × EPI): fournir les deux ou aucun');
    if (!isNil(o.primeAnnuelle) && !isNil(o.epi) && !isNil(o.tauxPrime)) {
      const calculatedPremium = Number(o.epi) * Number(o.tauxPrime) / 100;
      if (Math.abs(Number(o.primeAnnuelle) - calculatedPremium) > 0.001)
        issues.push('primeAnnuelle doit correspondre à epi × tauxPrime / 100 lorsqu’ils sont tous les deux fournis');
    }
    if (isNil(o.epi) && isNil(o.tauxPrime) && isNil(o.primeAnnuelle))
      issues.push('couche: fournir EPI et tauxPrime, ou une primeAnnuelle convenue; le PMD ne remplace pas la prime annuelle');
    issues.push(...commissionRatesIssues(o.tauxCommissionCedante, o.tauxCommissionArs, 'couche'));

    const inst: any[] = Array.isArray(o.installments) ? o.installments : [];
    const nums = inst.map((i) => i?.numeroTranche).filter((n) => !isNil(n));
    if (duplicates(nums).length) issues.push('couche: numéros de tranche en double');
    const dates = inst.map((i) => Date.parse(i?.dateEcheance ?? ''));
    if (dates.some((date, index) =>
      index > 0
      && Number.isFinite(date)
      && Number.isFinite(dates[index - 1])
      && date <= dates[index - 1],
    )) {
      issues.push('couche: les dates de tranche doivent être strictement croissantes');
    }
    const withTaux = inst.filter((i) => !isNil(i?.tauxTranche));
    if (withTaux.length > 0) {
      if (withTaux.length !== inst.length)
        issues.push('couche: tauxTranche doit être renseigné sur toutes les tranches ou sur aucune');
      else if (Math.abs(sum(inst.map((i) => i.tauxTranche)) - 100) > PCT_TOLERANCE)
        issues.push('couche: Σ tauxTranche doit valoir 100');
    }

    const pl: any[] = Array.isArray(o.placements) ? o.placements : [];
    issues.push(...reinsurerListIssues(pl, 'couche'));
    if (sum(pl.map((p) => p?.partPct)) > 100 + PCT_TOLERANCE)
      issues.push('couche: Σ partPct des réassureurs > 100 %');
    if (pl.filter((p) => p?.isLeader === true).length > 1)
      issues.push('couche: un seul réassureur peut être leader');
    return issues;
  })
  priorite: number;

  @ApiProperty({ description: 'PMD (prime minimum et dépôt) — obligatoire: "pas de XOL sans PMD" (réunion 04/12/2026)' })
  @IsNumber(MONEY) @Min(0.001) @Max(MONEY_MAX)
  pmd: number;

  @ApiProperty({ description: 'Portée / limite (montant maximal garanti par la couche)' })
  @IsNumber(MONEY) @Min(0.001) @Max(MONEY_MAX)
  portee: number;

  @ApiPropertyOptional({ nullable: true, description: 'EPI — facultatif (non confirmé obligatoire par le client)' })
  @IsOptional() @Transform(emptyToNull) @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  epi?: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'Taux de prime (%) — facultatif' })
  @IsOptional() @Transform(emptyToNull) @IsNumber(PCT) @Min(0) @Max(100)
  tauxPrime?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Prime annuelle convenue, requise si EPI et tauxPrime ne sont pas fournis.',
  })
  @IsOptional() @Transform(emptyToNull) @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  primeAnnuelle?: number | null;

  @ApiPropertyOptional({ description: 'Taux commission cédante par défaut de la couche (%) — celui du placement fait foi' })
  @IsOptional() @IsNumber(PCT) @Min(0) @Max(100)
  tauxCommissionCedante?: number;

  @ApiPropertyOptional({ description: 'Taux courtage ARS par défaut de la couche (%) — celui du placement fait foi' })
  @IsOptional() @IsNumber(PCT) @Min(0) @Max(100)
  tauxCommissionArs?: number;

  @ApiPropertyOptional({ type: [NonProportionalInstallmentDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => NonProportionalInstallmentDto)
  installments?: NonProportionalInstallmentDto[];

  @ApiPropertyOptional({ type: [NonProportionalPlacementDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => NonProportionalPlacementDto)
  placements?: NonProportionalPlacementDto[];
}
