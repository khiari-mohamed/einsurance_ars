import { IsString, IsOptional, IsEnum, IsDateString, Matches } from 'class-validator';
import { FxSens, SettlementMode } from '@prisma/client';

export class CreateSettlementDto {
  @IsEnum(SettlementMode) mode: SettlementMode;
  @IsOptional() @IsString() affaireId?: string;
  @IsOptional() @IsString() situationId?: string;
  @IsString() @Matches(/^(?!0+(?:\.0{1,3})?$)\d+(?:\.\d{1,3})?$/, { message: 'Montant monétaire positif invalide: 1 à 3 décimales attendues' }) montant: string;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsString() @Matches(/^\d+(?:\.\d{1,6})?$/, { message: 'Taux de change invalide: 1 à 6 décimales attendues' }) tauxRealisation?: string;
  @IsOptional() @IsString() @Matches(/^\d+(?:\.\d{1,6})?$/, { message: 'Taux de change invalide: 1 à 6 décimales attendues' }) tauxReglement?: string;
  @IsOptional() @IsDateString() dateSettlement?: string;
  @IsOptional() @IsEnum(FxSens) sens?: FxSens;
}