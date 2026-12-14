import { IsNumber, IsOptional, IsString, Min } from "class-validator";

export class CreateCashCallDto {
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  montantDemande: number;

  @IsOptional() @IsString() notes?: string;
}
