import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, MaxLength, Min,
  ValidateNested,
} from 'class-validator';
import { AffaireOrigine, AffaireType, ModePaiement, ReassuranceType } from '@prisma/client';
import {
  PCT_TOLERANCE, RATE, isBlankArray, isNil, sum, trimToNull, upper,
} from './shared/dto-helpers';
import { ShapeCheck, reinsurerListIssues } from './shared/validators';
import { AffaireReassureurDto } from './shared/affaire-reassureur.dto';
import { FacultativeDataDto } from '../facultative/dto/facultative-data.dto';
import { TraiteDataDto } from '../traites/dto/traite-data.dto';

// Re-exports so existing `import { … } from './create-affaire.dto'` keep compiling.
export { AffaireReassureurDto } from './shared/affaire-reassureur.dto';
export { GuaranteeLineDto } from './shared/guarantee-line.dto';
export { FacultativeDataDto } from '../facultative/dto/facultative-data.dto';
export {
  TraiteDataDto,
  TreatyAccountRubriqueDto,
  PmdInstalmentDto,
} from '../traites/dto/traite-data.dto';

/**
 * Rules that tie the header to its detail. They are anchored on `type` ON PURPOSE: UpdateAffaireDto omits
 * `type`, so none of them can fire on a partial update where the other side is simply "not sent".
 * (class-validator reports all of them on the property name `type`.)
 */
function affaireShapeIssues(o: any): string[] {
  const issues: string[] = [];
  const type: AffaireType | undefined = o.type;
  const fac = o.facultativeData;
  const tr = o.traiteData;

  // 1. exactly one detail, matching the type (Prisma: facultativeData XOR traiteData; FAC_OB -> traiteData)
  if (type === AffaireType.FACULTATIVE) {
    if (isNil(fac)) issues.push('type FACULTATIVE: facultativeData obligatoire');
    if (!isNil(tr)) issues.push('type FACULTATIVE: traiteData interdit');
  } else if (type === AffaireType.TRAITE || type === AffaireType.FAC_OB) {
    if (isNil(tr)) issues.push(`type ${type}: traiteData obligatoire (FAC/OB = traité, réunion 04/12/2026)`);
    if (!isNil(fac)) issues.push(`type ${type}: facultativeData interdit`);
  }

  // 2. header reinsurers vs the detail
  const detailType: ReassuranceType | undefined = fac?.reassuranceType ?? tr?.reassuranceType;
  const reassureurs: any[] = Array.isArray(o.reassureurs) ? o.reassureurs : [];
  if (detailType === ReassuranceType.NON_PROPORTIONNEL && reassureurs.length > 0)
    issues.push(
      'non proportionnel: réassureurs, parts et commissions se saisissent PAR COUCHE (nonProportionalLines[].placements); ' +
        'le récapitulatif global est calculé par le service (réunion 04/12/2026)',
    );
  if (
    type === AffaireType.FACULTATIVE &&
    detailType === ReassuranceType.PROPORTIONNEL &&
    reassureurs.length > 0 &&
    typeof fac?.tauxCession === 'number' &&
    sum(reassureurs.map((r) => r?.partPct)) > fac.tauxCession + PCT_TOLERANCE
  )
    issues.push('facultative: Σ des parts des réassureurs > taux de cession (égalité exigée au placement réalisé, par le service)');
  if (
    (type === AffaireType.TRAITE || type === AffaireType.FAC_OB) &&
    detailType === ReassuranceType.PROPORTIONNEL &&
    reassureurs.length > 0 &&
    (tr?.sections ?? []).some((section: any) => section?.placements?.length > 0)
  )
    issues.push('traité proportionnel: choisir les placements en en-tête ou par section, pas les deux');

  // 3. renewal
  if (!isNil(o.renouvelleDeId) && o.origine === AffaireOrigine.NOUVELLE)
    issues.push('renouvelleDeId fourni mais origine = NOUVELLE');

  // 4. ROE only makes sense for a foreign currency (the "required when non-TND and not EN_COTATION" rule is a DB/service rule)
  const currency = (o.currency ?? 'TND') as string;
  if (!isNil(o.roe) && currency === 'TND' && Number(o.roe) !== 1)
    issues.push('roe inutile en TND (devise de référence)');

  return issues;
}

export class CreateAffaireDto {
  @ApiProperty({ enum: AffaireType, description: 'FAC_OB = traité (même structure que TRAITE) — pas de module séparé. Immuable après création.' })
  @IsEnum(AffaireType)
  @ShapeCheck(affaireShapeIssues)
  type: AffaireType;

  @ApiPropertyOptional({ enum: AffaireOrigine, description: 'NOUVELLE (défaut) | RENOUVELLEMENT [CDC p.3]' })
  @IsOptional() @IsEnum(AffaireOrigine)
  origine?: AffaireOrigine;

  @ApiPropertyOptional({ description: "Affaire renouvelée (renouvellement d'une affaire existante)" })
  @IsOptional() @Transform(trimToNull) @IsUUID()
  renouvelleDeId?: string | null;

  @ApiProperty({ description: 'Cédante (le service vérifie son existence)' })
  @IsString() @IsNotEmpty()
  cedanteId: string;

  @ApiPropertyOptional({ enum: ModePaiement, description: 'PAR_AFFAIRE (défaut) | PAR_SITUATION [CDC p.9]' })
  @IsOptional() @IsEnum(ModePaiement)
  modePaiement?: ModePaiement;

  @ApiPropertyOptional({ description: 'Code devise ISO (TND par défaut) — le service vérifie Currency.code' })
  @IsOptional() @Transform(upper) @Matches(/^[A-Z]{3}$/, { message: 'currency doit être un code ISO de 3 lettres (TND, USD, EUR…)' })
  currency?: string;

  @ApiPropertyOptional({ description: 'ROE — taux de réalisation (TND pour 1 unité de devise). Obligatoire hors TND dès que l’affaire quitte EN_COTATION (règle DB/service).' })
  @IsOptional() @IsNumber(RATE) @Min(0.000001)
  roe?: number;

  @ApiPropertyOptional({
    description:
      'Chargé de dossier: utilisateur actif sélectionné (chargeDossierId) ou nom saisi manuellement (chargeDossier).',
  })
  @IsOptional() @Transform(trimToNull) @IsUUID()
  chargeDossierId?: string | null;

  @ApiPropertyOptional({ description: 'Nom du chargé de dossier saisi manuellement (alternative à chargeDossierId)' })
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(200)
  chargeDossier?: string | null;

  @ApiPropertyOptional({ description: 'Nom métier libre de l’affaire' })
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(200)
  nom?: string | null;

  @ApiPropertyOptional({ description: 'Détails libres du renouvellement ou de la négociation' })
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(2000)
  renouvellementDetails?: string | null;

  @ApiPropertyOptional({
    type: [AffaireReassureurDto],
    description:
      "Peut être vide à la création (statut EN_COTATION: les réassureurs sont sollicités, pas encore placés [CDC p.4]). Au moins un réassureur est exigé par le service pour passer à PLACEMENT_REALISE. Interdit en non proportionnel (saisie par couche).",
  })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => AffaireReassureurDto)
  @ShapeCheck((o) => reinsurerListIssues(o.reassureurs, 'réassureurs'))
  reassureurs?: AffaireReassureurDto[];

  @ApiPropertyOptional({ type: FacultativeDataDto, description: 'Obligatoire (et seul admis) si type = FACULTATIVE' })
  @IsOptional() @ValidateNested() @Type(() => FacultativeDataDto)
  facultativeData?: FacultativeDataDto;

  @ApiPropertyOptional({ type: TraiteDataDto, description: 'Obligatoire (et seul admis) si type = TRAITE ou FAC_OB' })
  @IsOptional() @ValidateNested() @Type(() => TraiteDataDto)
  traiteData?: TraiteDataDto;
}
