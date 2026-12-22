import { IsOptional, IsString, IsIn, IsDateString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class GenerateExportDto {
  @ApiPropertyOptional({ enum: ['SAGE', 'CSV_GENERIC', 'EXCEL'], default: 'SAGE' })
  @IsOptional() @IsIn(['SAGE', 'CSV_GENERIC', 'EXCEL'])
  format?: 'SAGE' | 'CSV_GENERIC' | 'EXCEL';

  // Calendar days (YYYY-MM-DD or ISO; only the day is used), inclusive, on the ACCOUNTING date.
  @ApiPropertyOptional() @IsOptional() @IsDateString() dateFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() dateTo?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() codeJournal?: string;
}