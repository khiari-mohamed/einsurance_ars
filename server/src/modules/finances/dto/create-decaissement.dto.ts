// FIX (Finances pass): stray extra closing brace at end of file — hard
// compile error, nothing in this module built until this was removed.
import { IsString, IsOptional, IsEnum, IsNumber, IsDateString, Matches, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { FinancialPartyType } from '@prisma/client';
import { FinancialMovementNature } from './create-encaissement.dto';

export class CreateDecaissementDto {
  @IsOptional() @IsString() @IsNotEmpty() affaireId?: string;
  @IsOptional() @IsString() @IsNotEmpty() sinistreId?: string;
  @ApiProperty({ enum: FinancialPartyType }) @IsEnum(FinancialPartyType) partyType: FinancialPartyType;
  @ApiProperty({ enum: FinancialMovementNature }) @IsEnum(FinancialMovementNature) nature: FinancialMovementNature;
  // [DB-RULE] exactly the party FK matching partyType is set. REASSUREUR is
  // supplied as a code and resolved to its id by the service.
  @IsOptional() @IsString() @IsNotEmpty() cedanteId?: string;
  @IsOptional() @IsString() @IsNotEmpty() reassureurId?: string;
  @IsOptional() @IsString() @IsNotEmpty() reassureurCode?: string;
  @IsOptional() @IsString() @IsNotEmpty() coCourtId?: string;
  @IsOptional() @IsString() @IsNotEmpty() assureId?: string;
  @ApiProperty() @IsString() @Matches(/^(?!0+(?:\.0{1,3})?$)\d+(?:\.\d{1,3})?$/, { message: 'Montant monétaire positif invalide: 1 à 3 décimales attendues' }) montant: string;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsString() @Matches(/^\d+(?:\.\d{1,6})?$/, { message: 'Taux de change invalide: 1 à 6 décimales attendues' }) tauxReglement?: string;
  @IsOptional() @IsString() @Matches(/^\d+(?:\.\d{1,6})?$/, { message: 'Taux de change invalide: 1 à 6 décimales attendues' }) tauxRealisation?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsDateString() dateDecaissement?: string;
  @IsOptional() @IsNumber() stepNumber?: number;
  @IsOptional() @IsString() idempotencyKey?: string;
}

export class UpdateDecaissementDto {
  @IsOptional() @IsString() affaireId?: string;
  @IsOptional() @IsString() sinistreId?: string;
  @IsOptional() @IsEnum(FinancialPartyType) partyType?: FinancialPartyType;
  @IsOptional() @IsEnum(FinancialMovementNature) nature?: FinancialMovementNature;
  @IsOptional() @IsString() cedanteId?: string;
  @IsOptional() @IsString() @IsNotEmpty() reassureurId?: string;
  @IsOptional() @IsString() @IsNotEmpty() reassureurCode?: string;
  @IsOptional() @IsString() coCourtId?: string;
  @IsOptional() @IsString() assureId?: string;
  @IsOptional() @IsString() @Matches(/^(?!0+(?:\.0{1,3})?$)\d+(?:\.\d{1,3})?$/, { message: 'Montant monétaire positif invalide: 1 à 3 décimales attendues' }) montant?: string;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsString() @Matches(/^\d+(?:\.\d{1,6})?$/, { message: 'Taux de change invalide: 1 à 6 décimales attendues' }) tauxRealisation?: string;
  @IsOptional() @IsString() @Matches(/^\d+(?:\.\d{1,6})?$/, { message: 'Taux de change invalide: 1 à 6 décimales attendues' }) tauxReglement?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsDateString() dateDecaissement?: string;
  @IsOptional() @IsNumber() stepNumber?: number;
}