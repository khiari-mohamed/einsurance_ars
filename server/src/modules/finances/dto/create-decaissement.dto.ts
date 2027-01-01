// FIX (Finances pass): stray extra closing brace at end of file — hard
// compile error, nothing in this module built until this was removed.
import { IsString, IsOptional, IsEnum, IsNumber, IsDateString, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { FinancialPartyType } from '@prisma/client';

export class CreateDecaissementDto {
  @IsOptional() @IsString() affaireId?: string;
  @IsOptional() @IsString() sinistreId?: string;
  @ApiProperty({ enum: FinancialPartyType }) @IsEnum(FinancialPartyType) partyType: FinancialPartyType;
  // [DB-RULE] exactly the party FK matching partyType is set. REASSUREUR is
  // supplied as a code and resolved to its id by the service.
  @IsOptional() @IsString() cedanteId?: string;
  @IsOptional() @IsString() reassureurCode?: string;
  @IsOptional() @IsString() coCourtId?: string;
  @IsOptional() @IsString() assureId?: string;
  @ApiProperty() @IsString() @Matches(/^(?!0+(?:\.0{1,3})?$)\d+(?:\.\d{1,3})?$/, { message: 'Montant monétaire positif invalide: 1 à 3 décimales attendues' }) montant: string;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsString() @Matches(/^\d+(?:\.\d{1,6})?$/, { message: 'Taux de change invalide: 1 à 6 décimales attendues' }) tauxReglement?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsDateString() dateDecaissement?: string;
  @IsOptional() @IsNumber() stepNumber?: number;
  @IsOptional() @IsString() idempotencyKey?: string;
}

export class UpdateDecaissementDto {
  @IsOptional() @IsString() affaireId?: string;
  @IsOptional() @IsString() sinistreId?: string;
  @IsOptional() @IsEnum(FinancialPartyType) partyType?: FinancialPartyType;
  @IsOptional() @IsString() cedanteId?: string;
  @IsOptional() @IsString() reassureurCode?: string;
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