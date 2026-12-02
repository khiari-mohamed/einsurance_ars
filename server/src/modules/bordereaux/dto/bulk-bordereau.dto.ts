import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsEmail, IsUUID, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { normaliseRecipients } from './send-bordereau.dto';

export const BULK_MAX = 50;

export class BulkBordereauDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(BULK_MAX) @ArrayUnique() @IsUUID('all', { each: true })
  bordereauIds!: string[];
}

export class BulkSendBordereauDto extends BulkBordereauDto {
  @Transform(normaliseRecipients)
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(10) @ArrayUnique()
  @IsEmail({}, { each: true }) @MaxLength(254, { each: true })
  recipients!: string[];
}
