import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { Trim } from './dto-decorators';

/** Types only the system may create (the immutable issued-PDF snapshot). Rejected in the service. */
export const RESERVED_DOCUMENT_TYPES: readonly string[] = ['BORDEREAU_EMIS'];

// Bound alongside a multipart `file` field — see BordereauxController.uploadDocument().
// `documentType` mirrors Document.documentType (free token; the frontend's ged.types.ts list is
// not yet confirmed). SCAN_SIGNE = signed scan returned by the partner.
export class AttachDocumentDto {
  @Trim() @IsString() @IsNotEmpty() @MaxLength(64)
  @Matches(/^[A-Za-z0-9_\- ]+$/, { message: 'documentType invalide' })
  documentType!: string;

  @IsOptional() @Trim() @IsString() @MaxLength(500)
  description?: string;
}
