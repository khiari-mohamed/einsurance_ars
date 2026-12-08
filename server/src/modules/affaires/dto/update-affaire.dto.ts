import { OmitType, PartialType } from '@nestjs/swagger';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsOptional, ValidateNested } from 'class-validator';
import { CreateAffaireDto } from './create-affaire.dto';
import { FacultativeDataDto } from '../facultative/dto/facultative-data.dto';
import { TraiteDataDto } from '../traites/dto/traite-data.dto';

/**
 * Partial detail payloads. `PartialType(CreateAffaireDto)` alone only made the TOP-LEVEL properties optional:
 * a nested `facultativeData` still demanded assureId, dates, prime100Pct… on every update.
 * reassuranceType is immutable (omitted), so the proportional/non-proportional shape rules are not
 * evaluated here — the service must re-check them against the STORED type.
 */
export class UpdateFacultativeDataDto extends PartialType(
  OmitType(FacultativeDataDto, ['reassuranceType'] as const),
) {}
export class UpdateTraiteDataDto extends PartialType(
  OmitType(TraiteDataDto, ['reassuranceType'] as const),
) {}

/**
 * Identity fields are immutable: `type` and `cedanteId` are not accepted at all (a changed type would orphan
 * or contradict the detail row). The details are updated nested (below) or through their own endpoints.
 * Status-dependent edit rights (e.g. currency/roe once PLACEMENT_REALISE) are SERVICE rules.
 * `numero`, `statut`, `dateComptabilisation` are system-controlled and are not part of any input DTO
 * (the global ValidationPipe must run with whitelist + forbidNonWhitelisted so they are rejected, not ignored).
 */
export class UpdateAffaireDto extends PartialType(
  OmitType(CreateAffaireDto, ['type', 'cedanteId', 'facultativeData', 'traiteData'] as const),
) {
  @ApiPropertyOptional({ type: UpdateFacultativeDataDto })
  @IsOptional() @ValidateNested() @Type(() => UpdateFacultativeDataDto)
  facultativeData?: UpdateFacultativeDataDto;

  @ApiPropertyOptional({ type: UpdateTraiteDataDto })
  @IsOptional() @ValidateNested() @Type(() => UpdateTraiteDataDto)
  traiteData?: UpdateTraiteDataDto;
}
