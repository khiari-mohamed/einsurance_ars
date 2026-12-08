import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateFacultativeDto } from './create-facultative.dto';

// affaireId and reassuranceType are immutable once set. Because reassuranceType is omitted, the
// proportional/non-proportional shape rules are NOT evaluated here: the service must re-check them
// against the STORED reassuranceType.
export class UpdateFacultativeDto extends PartialType(
  OmitType(CreateFacultativeDto, ['affaireId', 'reassuranceType'] as const),
) {}
