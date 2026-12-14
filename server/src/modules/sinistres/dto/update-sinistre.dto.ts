import {
  IsString,
  IsOptional,
  IsNumber,
  IsEnum,
  IsDateString,
  Min,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { RecoveryMethod } from "@prisma/client";

export class UpdateSinistreDto {
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  reglementExerciceN?: number;
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  cumulReglementAnterieurs?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) reserves?: number;
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  partReassureurs?: number;
  @IsOptional() @IsDateString() periodeCouvertureDebut?: string;
  @IsOptional() @IsDateString() periodeCouvertureFin?: string;
  /** @deprecated Coverage dates are stored as explicit date fields. */
  @IsOptional() @IsString() periodeCouverture?: string;
  @IsOptional() @IsString() numerPolice?: string;
  @IsOptional() @IsString() numeroSinistreCedante?: string;
  @IsOptional() @IsEnum(RecoveryMethod) recoveryMethod?: RecoveryMethod;
  // NEW (Sinistres pass)
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() cause?: string;
  @IsOptional() @IsString() lieu?: string;
}
