import { IsString, IsOptional, IsNotEmpty } from 'class-validator';

/** Exactly ONE of cedanteId / reassureurId / assureId / coCourtId is required (checked in the service + DB CHECK). */
export class CreateAuxiliaryAccountDto {
  @IsString() @IsNotEmpty() planComptableId: string;
  @IsString() @IsNotEmpty() code: string;
  @IsString() @IsNotEmpty() libelle: string;
  @IsOptional() @IsString() cedanteId?: string;
  @IsOptional() @IsString() reassureurId?: string;
  @IsOptional() @IsString() assureId?: string;
  @IsOptional() @IsString() coCourtId?: string;
}