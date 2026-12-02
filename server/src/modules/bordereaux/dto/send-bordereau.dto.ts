import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsEmail, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';

export const normaliseRecipients = ({ value }: { value: unknown }) =>
  Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : v)) : value;

export class SendBordereauDto {
  @Transform(normaliseRecipients)
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(10) @ArrayUnique()
  @IsEmail({}, { each: true }) @MaxLength(254, { each: true })
  recipients!: string[];
}
