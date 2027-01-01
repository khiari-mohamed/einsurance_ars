import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { FinancialPartyType } from '@prisma/client';
import { CreateEncaissementDto } from './dto/create-encaissement.dto';
import { CreateDecaissementDto } from './dto/create-decaissement.dto';
import { CreateSettlementDto } from './dto/create-settlement.dto';
import { CreateOrdrePaiementDto } from './dto/create-ordre-paiement.dto';
import { ImportBankMovementDto } from './dto/import-bank-movement.dto';
import { SettlementMode } from '@prisma/client';
import { FinancialMovementType } from '@prisma/client';

describe('Finance positive amount DTO validation', () => {
  it('rejects zero and negative Encaissement amounts', async () => {
    for (const montant of [0, -1]) {
      const dto = plainToInstance(CreateEncaissementDto, {
        partyType: FinancialPartyType.CEDANTE,
        nature: 'PREMIUM_PAYMENT',
        cedanteId: 'ced-1',
        montant: String(montant),
      });
      expect(await validate(dto)).not.toHaveLength(0);
    }
  });

  it('accepts positive Encaissement and Decaissement amounts', async () => {
    const enc = plainToInstance(CreateEncaissementDto, {
      partyType: FinancialPartyType.CEDANTE,
      nature: 'PREMIUM_PAYMENT',
      cedanteId: 'ced-1',
      montant: '0.001',
    });
    const dec = plainToInstance(CreateDecaissementDto, {
      partyType: FinancialPartyType.REASSUREUR,
      nature: 'PREMIUM_PAYMENT',
      reassureurCode: 'REA',
      montant: '0.001',
    });
    expect(await validate(enc)).toHaveLength(0);
    expect(await validate(dec)).toHaveLength(0);
  });

  it('rejects zero Settlement, payment order and bank movement amounts', async () => {
    const settlement = plainToInstance(CreateSettlementDto, {
      mode: SettlementMode.PAR_AFFAIRE,
      montant: '0.000',
    });
    const order = plainToInstance(CreateOrdrePaiementDto, {
      beneficiaire: 'REA',
      montant: '0.000',
    });
    const movement = plainToInstance(ImportBankMovementDto, {
      type: FinancialMovementType.ENCAISSEMENT,
      montant: '0.000',
      currency: 'TND',
      dateValeur: '2026-01-01',
    });
    expect(await validate(settlement)).not.toHaveLength(0);
    expect(await validate(order)).not.toHaveLength(0);
    expect(await validate(movement)).not.toHaveLength(0);
  });
});
