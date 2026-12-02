import { IsArray, IsNumber, IsOptional, IsString, Min, Max, ValidateNested, IsDateString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

export class NonProportionalInstallmentDto {
  @ApiProperty() @IsDateString() dateEcheance: string;
}

export class NonProportionalPlacementDto {
  @ApiProperty() @IsString() reassureurId: string;
  @ApiProperty() @IsNumber() @Min(0) @Max(100) partPct: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(100) tauxCommissionCedante?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(100) tauxCommissionArs?: number;
}

export class NonProportionalLineDto {
  @ApiProperty() @IsNumber() @Min(0) priorite: number;
  @ApiProperty({ description: 'Un PMD positif est obligatoire pour chaque couche XOL' })
  @IsNumber() @Min(0.001) pmd: number;
  @ApiProperty() @IsNumber() @Min(0.0001) portee: number;
  @ApiProperty({ description: 'Expected premium income (EPI)' }) @IsNumber() @Min(0) epi: number;
  @ApiProperty() @IsNumber() @Min(0) @Max(100) tauxPrime: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(100) tauxCommissionCedante?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(100) tauxCommissionArs?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) ordre?: number;
  @ApiPropertyOptional({ type: [NonProportionalInstallmentDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => NonProportionalInstallmentDto)
  installments?: NonProportionalInstallmentDto[];
  @ApiPropertyOptional({ type: [NonProportionalPlacementDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => NonProportionalPlacementDto)
  placements?: NonProportionalPlacementDto[];
}
