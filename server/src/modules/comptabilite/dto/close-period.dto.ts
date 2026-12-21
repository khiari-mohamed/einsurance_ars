import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class ClosePeriodDto {
  @IsInt() @Min(2000) @Max(2100) annee: number;
  @IsOptional() @IsInt() @Min(1) @Max(12) mois?: number;
}