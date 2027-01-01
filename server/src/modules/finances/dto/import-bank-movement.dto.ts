import { IsString, IsOptional, IsDateString, IsEnum, Matches, IsNotEmpty } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FinancialMovementType } from '@prisma/client';

export class ImportBankMovementDto {
  @ApiProperty({ enum: FinancialMovementType }) @IsEnum(FinancialMovementType) type: FinancialMovementType;
  @ApiProperty() @IsString() @Matches(/^(?!0+(?:\.0{1,3})?$)\d+(?:\.\d{1,3})?$/, { message: 'Montant monétaire positif invalide: 1 à 3 décimales attendues' }) montant: string;
  @ApiProperty() @IsString() currency: string;
  @IsOptional() @IsString() @IsNotEmpty() companyBankAccountId?: string;
  @IsOptional() @IsString() @IsNotEmpty() bankAccountId?: string;
  @ApiProperty() @IsDateString() dateValeur: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reference?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
}