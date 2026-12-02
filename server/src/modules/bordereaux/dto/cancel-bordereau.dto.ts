import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { Trim } from './dto-decorators';

/** Reason recorded when an issued bordereau is cancelled ("annulé") or replaced ("annule et remplace"). */
export class CancelBordereauDto {
  @Trim() @IsString() @IsNotEmpty() @MinLength(5) @MaxLength(1000)
  reason!: string;
}
export class ReplaceBordereauDto extends CancelBordereauDto {}
