import { ApiProperty } from '@nestjs/swagger';
import { IsDateString } from 'class-validator';
import { CalculateLiquidationDto } from './calculate-liquidation.dto';
import { IsNotBefore } from '../../dto/shared/validators';

// Extends the simulation input with the period it covers (needed to persist a TraiteLiquidation).
export class PersistLiquidationDto extends CalculateLiquidationDto {
  @ApiProperty({ example: '2026-01-01' })
  @IsDateString()
  periodeDebut: string;

  @ApiProperty({ example: '2026-03-31' })
  @IsDateString()
  @IsNotBefore('periodeDebut')
  periodeFin: string;
}
