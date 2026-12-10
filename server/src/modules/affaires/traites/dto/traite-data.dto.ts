import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray, IsBoolean, IsEnum, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString,
  Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { FormeCouverture, ModeRenouvellement, Periodicite, ReassuranceType } from '@prisma/client';
import {
  MONEY, MONEY_MAX, PCT, duplicates, isBlankArray, isNil, trim, trimToNull,
} from '../../dto/shared/dto-helpers';
import {
  IsCalendarDate, IsNotBefore, ShapeCheck, commissionRatesIssues, formeMatchesType, reinsurerListIssues,
} from '../../dto/shared/validators';
import { NonProportionalLineDto } from '../../dto/shared/non-proportional-line.dto';

/** Prisma: TreatyAccountRubrique — "rubriques des comptes afin d'avoir l'état des comptes" [CDC p.10]. */
export class TreatyAccountRubriqueDto {
  @ApiProperty({ description: 'Branche / rubrique (Incendie, Vol…) — unique dans le traité' })
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(100)
  rubrique: string;

  @ApiProperty({ description: 'Référence compte mappée à cette rubrique (libellé ou compte)' })
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(50)
  compteReference: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0)
  ordre?: number;
}

/** Prisma: PmdInstalment — "Echéance de règlement PMD" [CDC p.11] + deduction % [CDC p.21: 10 %]. */
export class PmdInstalmentDto {
  @ApiProperty({ description: 'Numéro de la tranche (entier ≥ 1, unique dans le traité)' })
  @IsInt() @Min(1)
  numeroTranche: number;

  @ApiProperty({ example: '2026-03-31' })
  @IsCalendarDate({ message: "La date d'échéance de la tranche doit être une date valide (AAAA-MM-JJ)" })
  dateEcheance: string;

  @ApiProperty({ description: 'Montant de la tranche' })
  @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  montant: number;

  @ApiPropertyOptional({ description: 'Taux de déduction PMD (%)' })
  @IsOptional() @IsNumber(PCT) @Min(0) @Max(100)
  tauxDeduction?: number;
}

/** Prisma: TraiteSectionPlacement. */
export class TraiteSectionPlacementDto {
  @ApiProperty()
  @IsString() @IsNotEmpty()
  @ShapeCheck((o) => commissionRatesIssues(o.tauxCommissionCedante, o.tauxCommissionArs, 'placement de section'))
  reassureurId: string;

  @ApiProperty({ description: '% du risque à 100 %, ex. 2.0000 (CDC p.20). Pas de total imposé (CDC p.10: 17 %).' })
  @IsNumber(PCT) @Min(0.0001) @Max(100)
  partPct: number;

  @ApiPropertyOptional() @IsOptional() @IsNumber(PCT) @Min(0) @Max(100)
  tauxCommissionCedante?: number;

  @ApiPropertyOptional({ description: 'Taux de courtage ARS (%)' })
  @IsOptional() @IsNumber(PCT) @Min(0) @Max(100)
  tauxCommissionArs?: number;

  @ApiPropertyOptional({ description: 'Leader de la section (au plus un par section)' })
  @IsOptional() @IsBoolean()
  isLeader?: boolean;
}

/**
 * One line of a PROPORTIONAL treaty (1st Surplus 2014, Engineering 2015…) with its own reinsurer shares
 * [CDC p.20, PR24 p.8]. Prisma: TraiteSection.
 */
export class TraiteSectionDto {
  @ApiProperty({ description: '« 1st Surplus », « Engineering »…' })
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(100)
  libelle: string;

  @ApiProperty({ enum: FormeCouverture })
  @IsEnum(FormeCouverture)
  formeCouverture: FormeCouverture;

  @ApiPropertyOptional() @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(100)
  branche?: string | null;

  @ApiProperty({ description: 'Année de souscription (U/WY) de cette ligne — peut différer de celle du traité (CDC p.20: 2014 et 2015)' })
  @IsInt() @Min(1900) @Max(2200)
  anneeSouscription: number;

  @ApiProperty({ description: 'Prime prévisionnelle de la section à 100%, base de calcul des bordereaux de cession' })
  @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  primePrevisionnelle: number;

  @ApiPropertyOptional({ description: 'Rétention de la cédante [PR24 p.8]' })
  @IsOptional() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  retention?: number;

  @ApiPropertyOptional({ description: 'Capacité traitée [PR24 p.8]' })
  @IsOptional() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  capacite?: number;

  @ApiPropertyOptional({ description: "Libellé d'une rubrique de accountRubriques (résolu en rubriqueId par le service)" })
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(100)
  rubrique?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0)
  ordre?: number;

  @ApiPropertyOptional({ type: [TraiteSectionPlacementDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => TraiteSectionPlacementDto)
  placements?: TraiteSectionPlacementDto[];
}

/**
 * CANONICAL treaty / FAC-OB detail (Prisma: TraiteAffaire). FAC/OB reuses it unchanged
 * (meeting 04/12/2026: "on duplique ce qu'on a fait dans l'obligatoire, pas de module séparé").
 * Used by CreateAffaireDto.traiteData AND (extended with affaireId) by CreateTraiteDto.
 *
 * Server-side, NOT accepted from the client: anneeSouscription (= year of dateEffet, CDC p.20),
 * affaireType (TRAITE or FAC_OB — the service must copy Affaire.type, the Prisma default is TRAITE).
 */
export class TraiteDataDto {
  @ApiProperty({ description: 'Référence du traité (obligatoire — CDC p.10/15/20). Pour un FAC/OB: référence de la couverture.' })
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(100)
  referenceTraite: string;

  @ApiProperty({ enum: ReassuranceType, description: 'Immuable après création.' })
  @IsEnum(ReassuranceType)
  @ShapeCheck((o) => {
    const issues: string[] = [];
    const type: ReassuranceType | undefined = o.reassuranceType;
    const sections: any[] = Array.isArray(o.sections) ? o.sections : [];
    const lines = o.nonProportionalLines;

    if (type === ReassuranceType.PROPORTIONNEL && !isBlankArray(lines))
      issues.push('traité proportionnel: nonProportionalLines interdit (tableau des couches réservé au non proportionnel)');
    if (type === ReassuranceType.NON_PROPORTIONNEL && sections.length > 0)
      issues.push('traité non proportionnel: sections interdites (utiliser nonProportionalLines)');

    issues.push(...formeMatchesType(o.formeCouverture, type, 'formeCouverture'));
    sections.forEach((s, i) => {
      issues.push(...formeMatchesType(s?.formeCouverture, type, `sections[${i}]`));
      issues.push(...reinsurerListIssues(s?.placements, `sections[${i}]`));
    });

    const rubriques: string[] = (Array.isArray(o.accountRubriques) ? o.accountRubriques : [])
      .map((r: any) => (typeof r?.rubrique === 'string' ? r.rubrique.trim() : ''))
      .filter(Boolean);
    if (duplicates(rubriques).length) issues.push('accountRubriques: rubrique en double');
    sections.forEach((s, i) => {
      if (!isNil(s?.rubrique) && !rubriques.includes(String(s.rubrique).trim()))
        issues.push(`sections[${i}]: rubrique « ${s.rubrique} » absente de accountRubriques`);
    });

    const tr = (Array.isArray(o.pmdInstalments) ? o.pmdInstalments : []).map((p: any) => p?.numeroTranche);
    if (duplicates(tr).length) issues.push('pmdInstalments: numéro de tranche en double');
    return issues;
  })
  reassuranceType: ReassuranceType;

  @ApiPropertyOptional({ enum: FormeCouverture, description: 'Forme par défaut; la forme de chaque ligne est dans sections[]' })
  @IsOptional() @IsEnum(FormeCouverture)
  formeCouverture?: FormeCouverture;

  @ApiProperty({ example: '2026-01-01' })
  @IsCalendarDate({ message: "La date d'effet est obligatoire et doit être une date valide (AAAA-MM-JJ)" })
  dateEffet: string;

  @ApiProperty({ example: '2026-12-31' })
  @IsCalendarDate({ message: "La date d'échéance est obligatoire et doit être une date valide (AAAA-MM-JJ)" })
  @IsNotBefore('dateEffet')
  dateEcheance: string;

  @ApiPropertyOptional({ enum: ModeRenouvellement })
  @IsOptional() @IsEnum(ModeRenouvellement)
  modeRenouvellement?: ModeRenouvellement;

  @ApiPropertyOptional({ nullable: true, description: "Date d'avis de résiliation [CDC p.10]" })
  @IsOptional() @Transform(trimToNull)
  @IsCalendarDate({ message: "La date d'avis de résiliation doit être une date valide (AAAA-MM-JJ)" })
  dateAvisResiliation?: string | null;

  @ApiPropertyOptional() @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(100)
  zoneGeographique?: string | null;

  @ApiPropertyOptional({ description: 'Branche en texte libre jusqu’à la disponibilité d’un catalogue de référence' })
  @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(100)
  branche?: string | null;

  @ApiPropertyOptional() @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(200)
  produit?: string | null;

  @ApiPropertyOptional() @IsOptional() @Transform(trimToNull) @IsString() @MaxLength(200)
  garantie?: string | null;

  @ApiPropertyOptional({
    enum: Periodicite,
    description: 'Périodicité des comptes [CDC p.10]. Défaut TRIMESTRIELLE appliqué par le service/la base (volontairement pas de valeur par défaut ici: elle écraserait la valeur stockée lors d’une mise à jour partielle).',
  })
  @IsOptional() @IsEnum(Periodicite)
  periodicite?: Periodicite;

  @ApiPropertyOptional({ description: 'Prime prévisionnelle annuelle [CDC p.10]' })
  @IsOptional() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  primePrevisionnelle?: number;

  @ApiPropertyOptional({ description: 'PMD du traité [CDC p.11]' })
  @IsOptional() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  pmd?: number;

  @ApiPropertyOptional({ description: 'Taux de commission cédante (%) — alimente la version 1 des paramètres du traité' })
  @IsOptional() @IsNumber(PCT) @Min(0) @Max(100)
  tauxCommissionCedante?: number;

  @ApiPropertyOptional({ description: 'Commission de liquidation ARS [CDC p.11]' })
  @IsOptional() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  commissionLiquidationArs?: number;

  @ApiPropertyOptional({
    deprecated: true,
    description: 'DÉPRÉCIÉ — le seuil se règle par période dans TreatyParameterVersion.seuilNotification. L’« alerte de clôture en pourcentage » demandée le 04/12/2026 n’est pas définie (CROSSREF.md Q5).',
  })
  @IsOptional() @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  seuilNotification?: number;

  @ApiPropertyOptional({ type: [TreatyAccountRubriqueDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => TreatyAccountRubriqueDto)
  accountRubriques?: TreatyAccountRubriqueDto[];

  @ApiPropertyOptional({ type: [PmdInstalmentDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => PmdInstalmentDto)
  pmdInstalments?: PmdInstalmentDto[];

  @ApiPropertyOptional({ type: [TraiteSectionDto], description: 'Lignes d’un traité PROPORTIONNEL (QP / excédent de plein)' })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => TraiteSectionDto)
  sections?: TraiteSectionDto[];

  @ApiPropertyOptional({ type: [NonProportionalLineDto], description: 'Couches d’un traité NON_PROPORTIONNEL (XOL / stop loss)' })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => NonProportionalLineDto)
  nonProportionalLines?: NonProportionalLineDto[];
}
