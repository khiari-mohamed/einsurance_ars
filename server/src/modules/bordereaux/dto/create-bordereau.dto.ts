import {
  ArrayMaxSize, IsArray, IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { BordereauType } from '@prisma/client';
import { MoneyField, RateField, Trim } from './dto-decorators';

export const MAX_LINES = 500;

export class BordereauInstallmentDto {
  @IsInt() @Min(1) @Max(100) numeroTranche!: number;
  @IsDateString() dateEcheance!: string;
  @MoneyField({ min: 0 }) primeBrute!: number;
  @MoneyField({ min: 0 }) commissionCedante!: number;
  @MoneyField({ min: 0 }) commissionCourtage!: number;
  @MoneyField({ min: 0 }) primeNette!: number;
}

export class BordereauLineDto {
  @Trim() @IsString() @MaxLength(500) libelle!: string;
  @IsOptional() @IsUUID() sinistreId?: string;
  @IsOptional() @IsUUID() sinistrePaymentId?: string;
  @IsOptional() @IsUUID() sectionId?: string;
  @IsOptional() @IsUUID() reassureurId?: string;
  @IsOptional() @IsInt() @Min(1900) @Max(2200) anneeSouscription?: number;
  @IsOptional() @Trim() @IsString() @MaxLength(100) numeroSinistre?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(255) assure?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(100) branche?: string;
  @IsOptional() @IsDateString() dateSinistre?: string;
  @MoneyField() montantPaye100?: number;
  @RateField() partPct?: number;
  @MoneyField() montantPart?: number;
  @IsOptional() @Trim() @IsString() @MaxLength(255) couverture?: string;
  @IsOptional() @IsDateString() periodeDebut?: string;
  @IsOptional() @IsDateString() periodeFin?: string;
  @MoneyField({ min: 0 }) priorite?: number;
  @MoneyField({ min: 0 }) portee?: number;
  @MoneyField() capitaux100?: number;
  @MoneyField() prime100?: number;
  @RateField() tauxCession?: number;
  @MoneyField() primeBrute?: number;
  @MoneyField({ min: 0 }) commissionCedante?: number;
  @MoneyField({ min: 0 }) commissionCourtage?: number;
  @MoneyField() primeNette?: number;
  @MoneyField() sinistresPayes?: number;
  @MoneyField() recConstitues?: number;
  @MoneyField() sapConstitues?: number;
  @MoneyField() participationsBenef?: number;
  @MoneyField() taxes?: number;
  @MoneyField() brokerage?: number;
  @MoneyField() primesCedees?: number;
  @MoneyField() recLiberes?: number;
  @MoneyField() sapLiberes?: number;
  @MoneyField() interets?: number;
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
  @IsOptional() @IsDateString() datePeriodeDebut?: string;
  @IsOptional() @IsDateString() datePeriodeFin?: string;
  @IsOptional() @IsDateString() dateLimitePaiement?: string;
  @IsOptional() @Trim() @IsString() @Matches(/^[A-Z]{3}$/, { message: 'currency doit être un code ISO 4217 (ex. TND)' })
  currency?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(2000) notes?: string;

  @IsOptional() @IsArray() @ArrayMaxSize(MAX_LINES) @ValidateNested({ each: true }) @Type(() => BordereauLineDto)
  lines?: BordereauLineDto[];
}
