import { IsDateString, IsEnum, IsNumber, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { PaymentMode } from '@prisma/client';
import { Trim } from './dto-decorators';

export class PayBordereauDto {
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 3 })
  @Min(0.001) @Max(999_999_999_999.999)
  montant!: number;

  @IsEnum(PaymentMode) modePaiement!: PaymentMode;
  @IsDateString() datePaiement!: string;

  // Traceability: a non-cash payment must carry a bank/cheque/bill reference. Cash and
  // unknown modes are exempt (enum values other than these three).
  @ValidateIf((o: PayBordereauDto) => ['VIREMENT', 'CHEQUE', 'TRAITE'].includes(String(o.modePaiement)) || o.referenceBancaire !== undefined)
  @Trim() @IsString() @MaxLength(100)
  referenceBancaire?: string;

  @IsOptional() @Trim() @IsString() @MaxLength(1000) notes?: string;
}
