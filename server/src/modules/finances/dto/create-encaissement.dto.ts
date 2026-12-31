import { IsString, IsNumber, IsOptional, IsDateString, IsEnum, Min } from 'class-validator';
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
  @ApiProperty() @IsNumber() @Min(0) montant: number;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsNumber() tauxRealisation?: number;
  @IsOptional() @IsDateString() dateEncaissement?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsNumber() stepNumber?: number;
}