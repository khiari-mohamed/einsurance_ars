import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';
import { FacultativeDataDto } from './facultative-data.dto';

// Re-export so existing `import { GuaranteeLineDto } from './create-facultative.dto'` keep compiling.
export { GuaranteeLineDto } from '../../dto/shared/guarantee-line.dto';
export { FacultativeDataDto } from './facultative-data.dto';

/** Same fields and rules as CreateAffaireDto.facultativeData + the parent affair id. */
export class CreateFacultativeDto extends FacultativeDataDto {
  @ApiProperty({ description: "ID de l'affaire parente — type FACULTATIVE requis (contrôlé par le service)" })
  @IsString() @IsNotEmpty()
  affaireId: string;
}
