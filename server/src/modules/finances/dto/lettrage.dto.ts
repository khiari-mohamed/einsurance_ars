// FIX (Finances pass): the POST /finances/lettrage body was previously
// three raw @Body('field') params with no class-validator coverage at all —
// `matches` in particular was typed but never validated. Real DTO now.
import { IsString, IsOptional, IsArray, ValidateNested, ArrayMinSize } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MoneyField } from '../../bordereaux/dto/dto-decorators';

export class LettrageMatchItemDto {
  @ApiProperty() @IsString() bordereauId: string;
  @ApiProperty() @MoneyField({ min: 0.001 }) montant: number | string;
}

export class CreateLettrageDto {
  @ApiProperty() @IsString() encaissementId: string;

  @ApiProperty({ type: [LettrageMatchItemDto] })
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => LettrageMatchItemDto)
  matches: LettrageMatchItemDto[];

  @ApiPropertyOptional() @IsOptional() @IsString() cedanteId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reassureurCode?: string;
}