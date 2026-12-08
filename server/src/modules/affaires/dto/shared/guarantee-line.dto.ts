import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { MONEY, MONEY_MAX, trim } from './dto-helpers';

/**
 * One guarantee with its insured capital at 100 % [CDC p.9: "Capitaux Assurés à 100% associés aux garanties"].
 * Single canonical definition (it used to exist twice, in create-affaire.dto.ts and create-facultative.dto.ts).
 * Prisma: GuaranteeLine.
 */
export class GuaranteeLineDto {
  @ApiProperty({ description: 'Libellé de la garantie' })
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(200)
  garantie: string;

  @ApiProperty({ description: 'Capitaux assurés à 100 % pour cette garantie' })
  @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  capitauxAssures100: number;

  @ApiPropertyOptional({ description: "Ordre d'affichage (entier ≥ 0)" })
  @IsOptional() @IsInt() @Min(0)
  ordre?: number;
}
