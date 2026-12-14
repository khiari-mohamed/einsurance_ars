import { IsNumber, IsOptional, IsString, Min } from "class-validator";

export class RecordCashCallPaymentDto {
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  montantRecu: number;

  @IsString()
  encaissementId: string;
}
