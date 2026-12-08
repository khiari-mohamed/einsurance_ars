import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import { CommissionMode } from '@prisma/client';
import { MONEY, MONEY_MAX, PCT, emptyToNull, isNil } from './dto-helpers';
import { ShapeCheck, commissionRatesIssues } from './validators';

/** Brokerage-commission rule shared by every reinsurer line (header, XOL placement). Meeting 04/12/2026:
 *  "commission de courtage : calculée automatiquement OU saisie manuellement" [CDC p.9: calculable / forfaitaire]. */
export function commissionModeIssues(o: any, label: string): string[] {
  const issues: string[] = [];
  const mode: CommissionMode = o?.commissionMode ?? CommissionMode.CALCULABLE;
  if (mode === CommissionMode.FORFAITAIRE) {
    if (isNil(o?.commissionForfait))
      issues.push(`${label}: commissionForfait obligatoire en mode FORFAITAIRE (saisie manuelle)`);
    if (!isNil(o?.tauxCommissionArs) && Number(o.tauxCommissionArs) !== 0)
      issues.push(`${label}: tauxCommissionArs non utilisé en mode FORFAITAIRE`);
  } else if (!isNil(o?.commissionForfait)) {
    issues.push(`${label}: commissionForfait interdit en mode CALCULABLE`);
  }
  return issues;
}

/** One reinsurer on the Affaire header [CDC p.9-10]. Prisma: AffaireReassureur. */
export class AffaireReassureurDto {
  @ApiProperty()
  @IsString() @IsNotEmpty()
  @ShapeCheck((o) => [
    ...commissionModeIssues(o, 'réassureur'),
    ...commissionRatesIssues(o.tauxCommissionCedante, o.tauxCommissionArs, 'réassureur'),
  ])
  reassureurId: string;

  @ApiProperty({ description: '% du risque à 100 % (facultative: Σ ≤ taux de cession ; traité / Fac-Ob: pas de total imposé)' })
  @IsNumber(PCT) @Min(0.0001) @Max(100)
  partPct: number;

  @ApiPropertyOptional({ deprecated: true, description: 'Ancienne valeur par réassureur — ignorée, la prime 100 % est globale' })
  @IsOptional() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  prime100Pct?: number;

  @ApiPropertyOptional({ description: 'Taux de commission cédante propre à ce réassureur (%)' })
  @IsOptional() @IsNumber(PCT) @Min(0) @Max(100)
  tauxCommissionCedante?: number;

  @ApiPropertyOptional({ description: 'Leader du placement (au plus un par affaire)' })
  @IsOptional() @IsBoolean()
  isLeader?: boolean;

  @ApiPropertyOptional({ enum: CommissionMode, description: 'CALCULABLE (défaut) = taux ARS × prime cédée ; FORFAITAIRE = montant saisi' })
  @IsOptional() @IsEnum(CommissionMode)
  commissionMode?: CommissionMode;

  @ApiPropertyOptional({ description: 'Taux de commission de courtage ARS (%) — mode CALCULABLE' })
  @IsOptional() @IsNumber(PCT) @Min(0) @Max(100)
  tauxCommissionArs?: number;

  @ApiPropertyOptional({ nullable: true, description: 'Commission de courtage saisie manuellement — mode FORFAITAIRE' })
  @IsOptional() @Transform(emptyToNull) @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  commissionForfait?: number | null;
}
