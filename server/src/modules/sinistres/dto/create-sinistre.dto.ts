import {
  IsString,
  IsOptional,
  IsNumber,
  IsBoolean,
  IsDateString,
  Min,
  IsEnum,
  IsInt,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { SinistreSource } from "@prisma/client";

export class CreateSinistreDto {
  @ApiProperty() @IsString() affaireId: string;
  @IsOptional() @IsString() sectionId?: string;
  @IsOptional() @IsInt() @Min(1900) anneeSouscription?: number;
  @IsOptional() @IsString() numerPolice?: string;
  @IsOptional() @IsString() numeroSinistreCedante?: string;
  @IsOptional() @IsDateString() periodeCouvertureDebut?: string;
  @IsOptional() @IsDateString() periodeCouvertureFin?: string;
  /** @deprecated Coverage dates are stored as explicit date fields. */
  @IsOptional() @IsString() periodeCouverture?: string;
  @ApiProperty() @IsDateString() dateSurvenance: string;
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  reglementExerciceN?: number;
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  cumulReglementAnterieurs?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) reserves?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) sap?: number;
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  partReassureurs?: number;
  @IsOptional() @IsBoolean() appelAuComptant?: boolean;
  // NEW (Sinistres pass): see schema note.
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() cause?: string;
  @IsOptional() @IsString() lieu?: string;
  @ApiPropertyOptional({
    enum: SinistreSource,
    default: SinistreSource.CEDANTE,
  })
  @IsOptional()
  @IsEnum(SinistreSource)
  sourceDeclaration?: SinistreSource;
}
