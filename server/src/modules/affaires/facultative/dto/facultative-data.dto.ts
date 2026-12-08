import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray, IsDateString, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, Max, MaxLength, Min,
  ValidateNested,
} from 'class-validator';
import { ModeRenouvellement, PayeurPrime, ReassuranceType } from '@prisma/client';
import { MONEY, MONEY_MAX, PCT, emptyToNull, isBlankArray, isNil, trim, trimToNull } from '../../dto/shared/dto-helpers';
import { IsNotBefore, ShapeCheck } from '../../dto/shared/validators';
import { GuaranteeLineDto } from '../../dto/shared/guarantee-line.dto';
import { NonProportionalLineDto } from '../../dto/shared/non-proportional-line.dto';

/**
 * CANONICAL facultative detail (Prisma: FacultativeAffaire).
 * Used by CreateAffaireDto.facultativeData AND (extended with affaireId) by CreateFacultativeDto,
 * so the two API paths can no longer drift apart.
 *
 * Not accepted here on purpose: primeCedee / commissionCedante (calculated by the service, round last),
 * any "prime par garantie" (meeting 04/12/2026: "garant prime : supprimer au niveau de l'affaire"),
 * any link to a traité (meeting: facultatif et traité n'ont aucune relation).
 */
export class FacultativeDataDto {
  @ApiProperty({ enum: ReassuranceType, description: 'Proportionnel / Non proportionnel [CDC p.9]. Immuable après création.' })
  @IsEnum(ReassuranceType)
  @ShapeCheck((o) => {
    const issues: string[] = [];
    if (o.reassuranceType === ReassuranceType.PROPORTIONNEL) {
      // proportional: "pas de détails — on enlève le tableau" (meeting) => no layer table
      if (!isBlankArray(o.nonProportionalLines))
        issues.push('facultative proportionnelle: nonProportionalLines interdit (tableau des couches réservé au non proportionnel)');
      if (isNil(o.prime100Pct)) issues.push('facultative proportionnelle: prime100Pct obligatoire');
      if (isNil(o.tauxCession)) issues.push('facultative proportionnelle: tauxCession obligatoire');
    }
    if (o.reassuranceType === ReassuranceType.NON_PROPORTIONNEL) {
      if (isNil(o.prime100Pct)) issues.push('facultative XOL: prime100Pct agrégée obligatoire pour satisfaire le schéma');
      if (isNil(o.tauxCession)) issues.push('facultative XOL: tauxCession agrégé obligatoire pour satisfaire le schéma');
    }
    return issues;
  })
  reassuranceType: ReassuranceType;

  @ApiProperty({ description: "ID de l'assuré" })
  @IsString() @IsNotEmpty()
  assureId: string;

  @ApiPropertyOptional({
    enum: PayeurPrime,
    description: "Qui règle la prime: ASSURE = flux « Client ARS » (4 écritures), CEDANTE (défaut en base) [CDC p.12]",
  })
  @IsOptional() @IsEnum(PayeurPrime)
  payeurPrime?: PayeurPrime;

  @ApiPropertyOptional({
    nullable: true,
    description: "N° de police de la cédante — champ de saisie OPTIONNEL (réunion 04/12/2026)",
  })
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(100)
  numeroPoliceCedante?: string | null;

  @ApiProperty({ example: '2026-01-01' })
  @IsDateString({}, { message: "La date d'effet est obligatoire et doit être une date valide (AAAA-MM-JJ)" })
  dateEffet: string;

  @ApiProperty({ example: '2026-12-31' })
  @IsDateString({}, { message: "La date d'échéance est obligatoire et doit être une date valide (AAAA-MM-JJ)" })
  @IsNotBefore('dateEffet')
  dateEcheance: string;

  @ApiPropertyOptional({ enum: ModeRenouvellement })
  @IsOptional() @IsEnum(ModeRenouvellement)
  modeRenouvellement?: ModeRenouvellement;

  @ApiPropertyOptional({ description: "Pays de l'assuré [CDC p.9]" })
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(100)
  paysAssure?: string | null;

  @ApiPropertyOptional({
    description:
      "Branche en texte libre jusqu'à la disponibilité d'un catalogue de référence; le schéma courant ne contient pas de table Branche.",
  })
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(100)
  branche?: string | null;

  @ApiPropertyOptional() @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(200)
  produit?: string | null;

  @ApiPropertyOptional({ description: 'Garantie / couverture de l’affaire [CDC p.9]' })
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(200)
  garantie?: string | null;

  @ApiPropertyOptional({ description: 'Prime à 100 % globale — obligatoire pour satisfaire le schéma; en XOL, saisir la valeur agrégée convenue' })
  @IsOptional() @IsNumber(MONEY) @Min(0.001) @Max(MONEY_MAX)
  prime100Pct?: number;

  @ApiPropertyOptional({ nullable: true, description: 'Taux de prime (%), 0–100' })
  @IsOptional() @Transform(emptyToNull) @IsNumber(PCT) @Min(0) @Max(100)
  tauxPrime?: number | null;

  @ApiPropertyOptional({ description: 'Taux de cession (%), 0 < x ≤ 100 — obligatoire pour satisfaire le schéma. Prime cédée = prime 100 % × taux (calculé par le service)' })
  @IsOptional() @IsNumber(PCT) @Min(0.0001) @Max(100)
  tauxCession?: number;

  @ApiPropertyOptional({ description: 'Taux de commission de la cédante (%)' })
  @IsOptional() @IsNumber(PCT) @Min(0) @Max(100)
  tauxCommissionCedante?: number;

  @ApiPropertyOptional({ type: [GuaranteeLineDto], description: 'Capitaux assurés à 100 % par garantie [CDC p.9]' })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => GuaranteeLineDto)
  guaranteeLines?: GuaranteeLineDto[];

  @ApiPropertyOptional({
    type: [NonProportionalLineDto],
    description: 'Couches XOL — uniquement si NON_PROPORTIONNEL. Chaque couche porte ses réassureurs, primes et commissions.',
  })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => NonProportionalLineDto)
  nonProportionalLines?: NonProportionalLineDto[];
}
