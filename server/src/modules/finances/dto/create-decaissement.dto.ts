// FIX (Finances pass): stray extra closing brace at end of file — hard
// compile error, nothing in this module built until this was removed.
import { IsString, IsNumber, IsOptional, IsEnum, Min } from 'class-validator';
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
  @ApiProperty() @IsNumber() @Min(0) montant: number;
  @IsOptional() @IsString() currency?: string;
  @ApiProperty() @IsNumber() tauxReglement?: number;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsNumber() stepNumber?: number;
}