import {
  IsDateString,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsNotEmpty,
  Min,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class CreateSinistrePaymentDto {
  @ApiProperty() @IsDateString() datePaiement: string;
  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  montant100: number;
  @ApiProperty() @IsInt() @Min(1900) exercice: number;
  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
}

export class UpdateSinistrePaymentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string | null;
}

export class ReverseSinistrePaymentDto {
  @ApiProperty({
    description:
      "Positive amount to reverse; the service stores it as a negative payment.",
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  montant100!: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  reason!: string;
}
