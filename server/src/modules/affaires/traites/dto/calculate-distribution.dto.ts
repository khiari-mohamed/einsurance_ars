import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, Max, Min } from 'class-validator';
import { MONEY, MONEY_MAX } from '../../dto/shared/dto-helpers';

export class CalculateDistributionDto {
  @ApiProperty({
    description:
      'Prime nette cédante = prime brute − commission cédante (DÉJÀ nette de la commission cédante). ' +
      'Le service ne doit PAS la déduire une seconde fois; il retranche seulement le courtage par réassureur ' +
      '(net réassureur = prime − comm. cédante − courtage, réunion 04/12/2026).',
  })
  @IsNumber(MONEY) @Min(0) @Max(MONEY_MAX)
  primeNetteCedante: number;
}
