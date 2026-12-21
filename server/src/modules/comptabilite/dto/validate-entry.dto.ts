import { IsString, IsOptional, MaxLength } from 'class-validator';

/** Body of PATCH /comptabilite/entries/:id/validate — the entry id comes from the path (old `entryIds` removed). */
export class ValidateEntryDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @IsString() @MaxLength(50) pieceComptable?: string;
  @IsOptional() @IsString() @MaxLength(20) codeJournal?: string;
}