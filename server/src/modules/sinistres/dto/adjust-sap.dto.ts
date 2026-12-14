import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from "class-validator";
export class AdjustSapDto {
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) sap: number;
  @IsOptional()
  @IsInt()
  @Min(1980)
  @Max(2100)
  exercice?: number;
  @IsOptional() @IsString() note?: string;
}
