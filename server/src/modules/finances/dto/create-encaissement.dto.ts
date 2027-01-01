import { IsString, IsOptional, IsDateString, IsEnum, IsNumber, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { FinancialPartyType } from '@prisma/client';

export class CreateEncaissementDto {
  @IsOptional() @IsString() affaireId?: string;
  @IsOptional() @IsString() sinistreId?: string;
  @ApiProperty({ enum: FinancialPartyType }) @IsEnum(FinancialPartyType) partyType: FinancialPartyType;
  // [DB-RULE] exactly the party FK matching partyType is set. The service
  // validates this and rejects a missing or conflicting party FK.
  @IsOptional() @IsString() assureId?: string;
  @IsOptional() @IsString() cedanteId?: string;
  @IsOptional() @IsString() reassureurId?: string;
  @IsOptional() @IsString() coCourtId?: string;
  @IsOptional() @IsString() assureLabel?: string; // DEPRECATED — prefer assureId
  @ApiProperty() @IsString() @Matches(/^(?!0+(?:\.0{1,3})?$)\d+(?:\.\d{1,3})?$/, { message: 'Montant monétaire positif invalide: 1 à 3 décimales attendues' }) montant: string;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsString() @Matches(/^\d+(?:\.\d{1,6})?$/, { message: 'Taux de change invalide: 1 à 6 décimales attendues' }) tauxRealisation?: string;
  @IsOptional() @IsDateString() dateEncaissement?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsNumber() stepNumber?: number;
  @IsOptional() @IsString() idempotencyKey?: string;
}

export class UpdateEncaissementDto {
  @IsOptional() @IsString() affaireId?: string;
  @IsOptional() @IsString() sinistreId?: string;
  @IsOptional() @IsEnum(FinancialPartyType) partyType?: FinancialPartyType;
  @IsOptional() @IsString() assureId?: string;
  @IsOptional() @IsString() cedanteId?: string;
  @IsOptional() @IsString() reassureurId?: string;
  @IsOptional() @IsString() coCourtId?: string;
  @IsOptional() @IsString() @Matches(/^(?!0+(?:\.0{1,3})?$)\d+(?:\.\d{1,3})?$/, { message: 'Montant monétaire positif invalide: 1 à 3 décimales attendues' }) montant?: string;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsString() @Matches(/^\d+(?:\.\d{1,6})?$/, { message: 'Taux de change invalide: 1 à 6 décimales attendues' }) tauxRealisation?: string;
  @IsOptional() @IsDateString() dateEncaissement?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsNumber() stepNumber?: number;
}