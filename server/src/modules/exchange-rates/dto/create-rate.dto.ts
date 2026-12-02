import { IsString, IsNumber, IsBoolean, IsOptional, IsDateString, IsInt, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateCurrencyDto {
  @ApiProperty({ example: 'USD' }) @IsString() code: string;
  @ApiProperty({ example: 'Dollar Américain' }) @IsString() label: string;
  @ApiPropertyOptional({ example: 1000, description: 'Unité de cotation publiée par la source' })
  @IsOptional() @IsInt() @Min(1) uniteCotation?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateRateDto {
  @ApiProperty({ example: 'USD' }) @IsString() currencyCode: string;
  @ApiProperty({ example: 3.125, description: 'Taux normalisé en TND pour une unité de devise' }) @IsNumber() taux: number;
  @ApiProperty({ example: '2024-01-15' }) @IsDateString() dateEffet: string;
  @ApiPropertyOptional({ example: 1000, description: 'Unité de cotation publiée par la source; taux enregistré normalisé par unité' })
  @IsOptional() @IsInt() @Min(1) uniteCotation?: number;
  @ApiPropertyOptional({ example: 'BCT_INTERBANK_AVERAGE' })
  @IsOptional() @IsString() source?: string;
  @IsOptional() @IsBoolean() isMonthly?: boolean;
}