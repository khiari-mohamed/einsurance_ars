import { IsDateString, IsInt, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateSinistrePaymentDto {
  @ApiProperty() @IsDateString() datePaiement: string;
  @ApiProperty() @IsNumber() @Min(0.001) montant100: number;
  @ApiProperty() @IsInt() @Min(1900) exercice: number;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
}

export class UpdateSinistrePaymentDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() datePaiement?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0.001) montant100?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1900) exercice?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
}
