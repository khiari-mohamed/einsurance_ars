import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { NegotiationStatus, NegotiationSubject } from '@prisma/client';
import { emptyToNull, trim, trimToNull } from './shared/dto-helpers';
import { IsNotBefore } from './shared/validators';

export class CreateNegotiationDto {
  @ApiPropertyOptional({ description: 'N° de tour (≥ 1). Défaut: calculé par le service.' })
  @IsOptional() @IsInt() @Min(1)
  round?: number;

  @ApiProperty({ example: '2026-12-08' })
  @IsDateString()
  date: string;

  @ApiProperty({ description: 'Interlocuteur (réassureur, cédante…)' })
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(200)
  counterparty: string;

  @ApiPropertyOptional({ description: 'Réassureur concerné, si la contrepartie en est un (AffaireNegotiation.reassureurId)' })
  @IsOptional() @Transform(trimToNull) @IsString()
  reassureurId?: string | null;

  @ApiProperty({ enum: NegotiationSubject })
  @IsEnum(NegotiationSubject)
  subject: NegotiationSubject;

  @ApiPropertyOptional() @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(500)
  currentValue?: string | null;

  @ApiPropertyOptional() @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(500)
  proposedValue?: string | null;

  @ApiPropertyOptional({ enum: NegotiationStatus, description: 'EN_COURS par défaut' })
  @IsOptional() @IsEnum(NegotiationStatus)
  status?: NegotiationStatus;

  @ApiPropertyOptional({ nullable: true, description: 'Date limite (≥ date)' })
  @IsOptional() @Transform(emptyToNull) @IsDateString() @IsNotBefore('date')
  deadline?: string | null;

  @ApiPropertyOptional() @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(2000)
  notes?: string | null;
}

export class UpdateNegotiationDto extends PartialType(CreateNegotiationDto) {}
