// FIX (Finances pass): the POST /finances/lettrage body was previously
// three raw @Body('field') params with no class-validator coverage at all —
// `matches` in particular was typed but never validated. Real DTO now.
import { IsString, IsOptional, IsArray, ValidateNested, ArrayMinSize, Matches, IsNotEmpty } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class LettrageMatchItemDto {
  @ApiProperty() @IsString() bordereauId: string;
  @ApiProperty() @IsString() @Matches(/^(?!0+(?:\.0{1,3})?$)\d+(?:\.\d{1,3})?$/, { message: 'Montant monétaire positif invalide: 1 à 3 décimales attendues' }) montant: string;
}

export class CreateLettrageDto {
  @ApiProperty() @IsString() @IsNotEmpty() encaissementId: string;

  @ApiProperty({ type: [LettrageMatchItemDto] })
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => LettrageMatchItemDto)
  matches: LettrageMatchItemDto[];

  @ApiPropertyOptional() @IsOptional() @IsString() cedanteId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reassureurId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reassureurCode?: string;
}