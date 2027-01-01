import { IsString, IsOptional, IsEnum, IsDateString, IsNotEmpty, ValidateIf } from 'class-validator';
import { Periodicite } from '@prisma/client';

export class CreateSituationDto {
  @IsOptional() @IsEnum({ CEDANTE: 'CEDANTE', REASSUREUR: 'REASSUREUR' }) scope?: 'CEDANTE' | 'REASSUREUR';
  @ValidateIf((o) => o.scope !== 'REASSUREUR')
  @IsString() @IsNotEmpty() cedanteId?: string;
  @ValidateIf((o) => o.scope === 'REASSUREUR')
  @IsString() @IsNotEmpty() reassureurId?: string;
  @IsOptional() @IsString() traiteId?: string;
  @IsDateString() dateDebut: string;
  @IsDateString() dateFin: string;
  @IsOptional() @IsEnum(Periodicite) periodicite?: Periodicite;
  @IsOptional() @IsString() currency?: string;
}