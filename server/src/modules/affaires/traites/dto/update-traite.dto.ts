import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateTraiteDto } from './create-traite.dto';

// affaireId and reassuranceType are immutable once set. Because reassuranceType is omitted, the
// sections/lines shape rules are NOT evaluated here: the service must re-check them against the
// STORED reassuranceType.
export class UpdateTraiteDto extends PartialType(
  OmitType(CreateTraiteDto, ['affaireId', 'reassuranceType'] as const),
) {}
