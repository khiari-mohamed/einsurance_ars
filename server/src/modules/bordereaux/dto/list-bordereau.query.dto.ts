import { IsBooleanString, IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { BordereauStatut, BordereauType } from '@prisma/client';
import { Trim } from './dto-decorators';

export const SORTABLE_FIELDS = ['createdAt', 'numero', 'type', 'statut', 'montantTotal', 'dateLimitePaiement', 'dateEnvoi'] as const;

export class ListBordereauQueryDto {
  @IsOptional() @IsUUID() affaireId?: string;
  @IsOptional() @IsEnum(BordereauType) type?: BordereauType;
  @IsOptional() @IsEnum(BordereauStatut) statut?: BordereauStatut;
  @IsOptional() @IsUUID() cedanteId?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(50) reassureurCode?: string;
  @IsOptional() @Trim() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) minAmount?: number;
  @IsOptional() @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) maxAmount?: number;
  @IsOptional() @IsBooleanString() overdue?: string;
  @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
  @IsOptional() @IsUUID() createdByUserId?: string;
  @IsOptional() @IsIn(SORTABLE_FIELDS as unknown as string[]) sortBy?: (typeof SORTABLE_FIELDS)[number];
  @IsOptional() @IsIn(['asc', 'desc']) sortOrder?: 'asc' | 'desc';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
