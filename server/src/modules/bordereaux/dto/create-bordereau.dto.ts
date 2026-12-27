import {
  ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { BordereauType } from '@prisma/client';
import { MoneyField, RateField, Trim } from './dto-decorators';

export const MAX_LINES = 500;

export class BordereauInstallmentDto {
  @IsInt() @Min(1) @Max(100) numeroTranche!: number;
  @IsDateString() dateEcheance!: string;
  @MoneyField({ min: 0 }) primeBrute!: number | string;
  @MoneyField({ min: 0 }) commissionCedante!: number | string;
  @MoneyField({ min: 0 }) commissionCourtage!: number | string;
  @MoneyField({ min: 0 }) primeNette!: number | string;
}

export class BordereauLineDto {
  @Trim() @IsString() @MaxLength(500) libelle!: string;
  @IsOptional() @IsUUID() sinistreId?: string;
  @IsOptional() @IsUUID() sinistrePaymentId?: string;
  @IsOptional() @IsUUID() sectionId?: string;
  @IsOptional() @IsUUID() layerId?: string;
  @IsOptional() @IsUUID() reassureurId?: string;
  @IsOptional() @IsInt() @Min(1900) @Max(2200) anneeSouscription?: number;
  @IsOptional() @Trim() @IsString() @MaxLength(100) numeroSinistre?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(255) assure?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(100) branche?: string;
  @IsOptional() @IsDateString() dateSinistre?: string;
  @MoneyField() montantPaye100?: number | string;
  @RateField() partPct?: number | string;
  @MoneyField() montantPart?: number | string;
  @IsOptional() @Trim() @IsString() @MaxLength(255) couverture?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(500) capitauxLibelle?: string;
  @IsOptional() @IsDateString() periodeDebut?: string;
  @IsOptional() @IsDateString() periodeFin?: string;
  @MoneyField({ min: 0 }) priorite?: number | string;
  @MoneyField({ min: 0 }) portee?: number | string;
  @MoneyField() capitaux100?: number | string;
  @MoneyField() prime100?: number | string;
  @MoneyField({ min: 0 }) primePourOrdre?: number | string;
  @RateField() tauxCession?: number | string;
  @MoneyField() primeBrute?: number | string;
  @MoneyField({ min: 0 }) commissionCedante?: number | string;
  @MoneyField({ min: 0 }) commissionCourtage?: number | string;
  @MoneyField() primeNette?: number | string;
  @MoneyField() sinistresPayes?: number | string;
  @MoneyField() recConstitues?: number | string;
  @MoneyField() sapConstitues?: number | string;
  @MoneyField() participationsBenef?: number | string;
  @MoneyField() taxes?: number | string;
  @MoneyField() brokerage?: number | string;
  @MoneyField() primesCedees?: number | string;
  @MoneyField() recLiberes?: number | string;
  @MoneyField() sapLiberes?: number | string;
  @MoneyField() interets?: number | string;
  @MoneyField() recours?: number | string;
  @IsOptional() @IsBoolean() isGlobal?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => BordereauInstallmentDto)
  installments?: BordereauInstallmentDto[];
  @IsOptional() @IsInt() @Min(1) @Max(MAX_LINES) ordre?: number;
}

export class CreateBordereauDto {
  @IsEnum(BordereauType) type!: BordereauType;
  @IsOptional() @IsUUID() affaireId?: string;
  @IsOptional() @IsUUID() situationId?: string;
  @IsOptional() @IsUUID() cedanteId?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(50) reassureurCode?: string;
  @IsOptional() @IsInt() @Min(1980) @Max(2100) anneeSurvenance?: number;
  @IsOptional() @IsInt() @Min(1980) @Max(2100) anneeSouscription?: number;
  @IsOptional() @IsInt() @Min(1980) @Max(2100) exercice?: number;
  @IsOptional() @Trim() @IsString() @MaxLength(100) periodeLibelle?: string;
  @RateField() ordrePct?: number | string;
  @IsOptional() @Trim() @IsString() @MaxLength(100) referenceDossier?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(100) numeroCompteExterne?: string;
  @IsOptional() @IsDateString() dateInception?: string;
  @IsOptional() @IsDateString() dateSurvenance?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(255) businessLibelle?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(255) classeLibelle?: string;
  @IsOptional() @IsDateString() datePeriodeDebut?: string;
  @IsOptional() @IsDateString() datePeriodeFin?: string;
  @IsOptional() @IsDateString() dateLimitePaiement?: string;
  @IsOptional() @Trim() @IsString() @Matches(/^[A-Z]{3}$/, { message: 'currency doit être un code ISO 4217 (ex. TND)' })
  currency?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(2000) notes?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(MAX_LINES) @ValidateNested({ each: true }) @Type(() => BordereauLineDto)
  lines?: BordereauLineDto[];
}
