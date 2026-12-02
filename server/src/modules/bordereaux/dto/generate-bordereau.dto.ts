import { IsDateString, IsEnum, IsOptional, IsUUID } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { BordereauType } from '@prisma/client';

export class GenerateBordereauDto {
  @ApiPropertyOptional({ description: 'Générer pour une seule affaire' })
  @IsOptional() @IsUUID() affaireId?: string;
  @ApiPropertyOptional({ description: 'Pour les bordereaux sinistres, agréger toutes les affaires placées de cette cédante' })
  @IsOptional() @IsUUID() cedanteId?: string;
  @IsEnum(BordereauType) type!: BordereauType;
  @IsOptional() @IsUUID() reassureurId?: string; // cession / XOL invoice — one per reinsurer if omitted
  @IsOptional() @IsDateString() datePeriodeDebut?: string;
  @IsOptional() @IsDateString() datePeriodeFin?: string;
  @IsOptional() @IsDateString() dateLimitePaiement?: string;
}
