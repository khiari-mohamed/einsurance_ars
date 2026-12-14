import {
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from "class-validator";
import { RecoveryMethod } from "@prisma/client";

export class CreateSinistreRecoveryDto {
  @IsString()
  @IsNotEmpty()
  reassureurId: string;

  @IsOptional()
  @IsString()
  layerId?: string;

  @IsEnum(RecoveryMethod)
  methode: RecoveryMethod;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  montant: number;

  @IsOptional()
  @IsString()
  encaissementId?: string;

  @IsOptional()
  @IsString()
  compensationDecaissementId?: string;
}

export class SettleSinistreRecoveryDto {
  @IsOptional()
  @IsString()
  encaissementId?: string;

  @IsOptional()
  @IsString()
  compensationDecaissementId?: string;
}

export class CancelSinistreRecoveryDto {
  @IsString()
  @IsNotEmpty()
  reason: string;
}
