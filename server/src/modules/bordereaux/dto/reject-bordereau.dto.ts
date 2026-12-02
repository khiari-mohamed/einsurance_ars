import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { Trim } from './dto-decorators';

export class RejectBordereauDto {
  @Trim() @IsString() @IsNotEmpty() @MinLength(5, { message: 'Le motif doit contenir au moins 5 caractères' }) @MaxLength(1000)
  reason!: string;
}
