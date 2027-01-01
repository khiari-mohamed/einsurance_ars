import { IsString, IsOptional, IsArray, IsDateString, Matches } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateOrdrePaiementDto {
  @ApiProperty() @IsString() beneficiaire: string;
  @IsOptional() @IsString() bankAccountId?: string;
  @IsOptional() @IsString() reassureurId?: string;
  @IsOptional() @IsString() cedanteId?: string;
  @IsOptional() @IsString() coCourtId?: string;
  @IsOptional() @IsString() assureId?: string;
  @ApiProperty() @IsString() @Matches(/^(?!0+(?:\.0{1,3})?$)\d+(?:\.\d{1,3})?$/, { message: 'Montant monétaire positif invalide: 1 à 3 décimales attendues' }) montant: string;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsString() referenceAffaire?: string;
  @IsOptional() @IsString() referenceBordereau?: string;
  @IsOptional() @IsDateString() dateExecution?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) signataires?: string[];
}