import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';
import { TraiteDataDto } from './traite-data.dto';

// Re-exports so existing imports keep compiling.
export {
  TraiteDataDto,
  TreatyAccountRubriqueDto,
  PmdInstalmentDto,
  TraiteSectionDto,
  TraiteSectionPlacementDto,
} from './traite-data.dto';

/** Same fields and rules as CreateAffaireDto.traiteData + the parent affair id. */
export class CreateTraiteDto extends TraiteDataDto {
  @ApiProperty({ description: "ID de l'affaire parente — type TRAITE ou FAC_OB (contrôlé par le service, qui doit copier Affaire.type dans TraiteAffaire.affaireType)" })
  @IsString() @IsNotEmpty()
  affaireId: string;
}
