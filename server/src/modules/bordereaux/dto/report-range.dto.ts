import { IsDateString, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class StatisticsQueryDto {
  @IsOptional() @IsUUID() cedanteId?: string;
  @IsOptional() @IsString() @MaxLength(50) reassureurCode?: string;
  @IsOptional() @IsDateString() startDate?: string;
  @IsOptional() @IsDateString() endDate?: string;
}

export class VolumeQueryDto {
  @IsDateString() startDate!: string;
  @IsDateString() endDate!: string;
}

export class DueSoonQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days?: number;
}
