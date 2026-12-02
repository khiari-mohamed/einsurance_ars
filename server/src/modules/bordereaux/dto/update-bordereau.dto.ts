import { OmitType, PartialType } from '@nestjs/mapped-types';
import { CreateBordereauDto } from './create-bordereau.dto';

// Only usable while statut === BROUILLON (enforced in the service, under a status-guarded write).
// `type` is NOT editable: the type decides the numbering series (BCC/BCR/…) of the already-issued
// number, so changing it would leave a BCC-0007 that is a "Bordereau Sinistre".
// `lines`, if present, fully replace existing lines — see BordereauxService.update().
export class UpdateBordereauDto extends PartialType(OmitType(CreateBordereauDto, ['type'] as const)) {}
