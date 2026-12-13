import { ApiProperty } from "@nestjs/swagger";
import { IsNumber, IsOptional, Max, Min } from "class-validator";
import { MONEY, MONEY_MAX } from "../../dto/shared/dto-helpers";
import { LiquidationInput } from "../treaty-calculator.service";

/**
 * REC and participation-benefit debit/credit directions are provisional pending ARS confirmation.
 * All amounts are entered as positive numbers; the service determines their statement side.
 *
 * RENAMED: `participationsBenefReçues` (with « ç ») -> `participationsBenefRecues`, the exact Prisma
 * spelling (TraiteLiquidation.participationsBenefRecues). The `LiquidationInput` interface in
 * treaty-calculator.service.ts must be renamed the same way (this class `implements` it).
 */
export class CalculateLiquidationDto implements LiquidationInput {
  @ApiProperty({ description: "Montant signé: les reprises ou corrections peuvent être négatives" })
  @IsNumber(MONEY) @Max(MONEY_MAX) primesCedees: number;
  @ApiProperty({
    description:
      "Direction débit/crédit provisoire, en attente de confirmation par ARS",
  })
  @IsNumber(MONEY)
  @Min(0)
  @Max(MONEY_MAX)
  participationsBenefRecues: number;
  @ApiProperty()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MONEY_MAX)
  interetsSurDepots: number;
  @ApiProperty()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MONEY_MAX)
  sinistresPayes: number;
  @ApiProperty({
    required: false,
    description:
      "REC constituées; côté débit provisoire, en attente de confirmation par ARS",
  })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MONEY_MAX)
  recConstitues?: number;
  @ApiProperty({
    required: false,
    description:
      "REC libérées; côté crédit provisoire, en attente de confirmation par ARS",
  })
  @IsOptional()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MONEY_MAX)
  recLiberes?: number;
  @ApiProperty()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MONEY_MAX)
  reservesConstituees: number;
  @ApiProperty()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MONEY_MAX)
  reservesLibereesAnterieur: number;
  @ApiProperty({ description: "Montant signé: la commission peut être négative pour une reprise" })
  @IsNumber(MONEY)
  @Max(MONEY_MAX)
  commissionCedante: number;
  @ApiProperty()
  @IsNumber(MONEY)
  @Min(0)
  @Max(MONEY_MAX)
  commissionLiquidationArs: number;
  @ApiProperty({ description: "Montant signé: le courtage peut être négatif pour une reprise" })
  @IsNumber(MONEY) @Max(MONEY_MAX) courtage: number;
  @ApiProperty() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX) taxes: number;
  @ApiProperty() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX) pmdDeductible: number;
}
