import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, Max, Min } from 'class-validator';
import { MONEY, MONEY_MAX } from '../../dto/shared/dto-helpers';
import { LiquidationInput } from '../treaty-calculator.service';

/**
 * All amounts are entered as POSITIVE numbers; debit/credit direction is computed by the service
 * (CDC p.15/20 statement of accounts). Meeting 04/12/2026: balance = balance du compte − commission ARS.
 *
 * RENAMED: `participationsBenefReçues` (with « ç ») -> `participationsBenefRecues`, the exact Prisma
 * spelling (TraiteLiquidation.participationsBenefRecues). The `LiquidationInput` interface in
 * treaty-calculator.service.ts must be renamed the same way (this class `implements` it).
 */
export class CalculateLiquidationDto implements LiquidationInput {
  @ApiProperty() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX) primesCedees: number;
  @ApiProperty() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX) participationsBenefRecues: number;
  @ApiProperty() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX) interetsSurDepots: number;
  @ApiProperty() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX) sinistresPayes: number;
  @ApiProperty() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX) reservesConstituees: number;
  @ApiProperty() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX) reservesLibereesAnterieur: number;
  @ApiProperty() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX) commissionCedante: number;
  @ApiProperty() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX) commissionLiquidationArs: number;
  @ApiProperty() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX) courtage: number;
  @ApiProperty() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX) taxes: number;
  @ApiProperty() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX) pmdDeductible: number;
}
