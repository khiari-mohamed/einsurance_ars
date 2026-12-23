import { IsDateString, IsEnum, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { PaymentMode } from '@prisma/client';
import { MoneyField, Trim } from './dto-decorators';

export class PayBordereauDto {
  @MoneyField({ min: 0.001 })
  montant!: number | string;

  @IsEnum(PaymentMode) modePaiement!: PaymentMode;
  @IsDateString() datePaiement!: string;

  @IsOptional() @IsUUID() encaissementId?: string;
  @IsOptional() @IsUUID() decaissementId?: string;
  @IsOptional() @IsUUID() lettrageItemId?: string;

  // Traceability: a non-cash payment must carry a bank/cheque/bill reference. Cash and
  // unknown modes are exempt (enum values other than these three).
  @ValidateIf((o: PayBordereauDto) => ['VIREMENT', 'CHEQUE', 'TRAITE'].includes(String(o.modePaiement)) || o.referenceBancaire !== undefined)
  @Trim() @IsString() @MaxLength(100)
  referenceBancaire?: string;

  @IsOptional() @Trim() @IsString() @MaxLength(1000) notes?: string;
}
