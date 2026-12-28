import { AffaireType, BordereauType, ReassuranceType } from '@prisma/client';
import { BordereauxService } from './bordereaux.service';
import { assertFacXolReinsurerCessionAllowed } from './fac-xol-cession.guard';
import { deriveXolGlobalLine } from './bordereau-output.utils';
import { BadRequestException } from '@nestjs/common';

jest.mock('../../shared/services/storage.service', () => ({
  StorageService: class {},
}));

describe('BordereauxService FAC XOL cession guard', () => {
  it('persists the complete line snapshot and the bordereau currency', () => {
    const service = Object.create(BordereauxService.prototype) as any;
    const line = {
      libelle: 'Layer 1',
      layerId: 'layer-id',
      primePourOrdre: '10.000',
      recours: '1.250',
      capitauxLibelle: 'AS PLACEMENT DETAILS',
    };

    const scalar = service.lineScalarData(line, 0, 'EUR');
    expect(scalar).toMatchObject({
      currency: 'EUR',
      layerId: 'layer-id',
      primePourOrdre: '10.000',
      recours: '1.250',
      capitauxLibelle: 'AS PLACEMENT DETAILS',
    });
    const nested = service.lineData(line, 0, 'EUR');
    expect(nested.currencyRef).toEqual({ connect: { code: 'EUR' } });
    expect(nested.layer).toEqual({ connect: { id: 'layer-id' } });
  });

  it('rejects FAC XOL reinsurer cessions in the shared document-creation path', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
      affaire: {
        findUnique: jest.fn()
          .mockResolvedValueOnce({ statut: 'EN_COTATION', isActive: true })
          .mockResolvedValueOnce({
            type: AffaireType.FACULTATIVE,
            facultativeData: { reassuranceType: ReassuranceType.NON_PROPORTIONNEL },
          }),
      },
    };
    await expect(
      assertFacXolReinsurerCessionAllowed(
        BordereauType.CESSION_REASSUREUR,
        'affaire-fac-xol',
        undefined,
        tx as never,
      ),
    ).rejects.toThrow('Le bordereau de cession réassureur FAC XOL est suspendu');
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.$queryRaw.mock.invocationCallOrder[0],
    );
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.affaire.findUnique.mock.invocationCallOrder[0],
    );
  });

  describe('BordereauxService XOL source totals', () => {
    it('aggregates each layer once across multiple reinsurer placements', () => {
      const service = Object.create(BordereauxService.prototype) as any;
      const placement = (premium: number, reassureurId: string, partPct: number) => ({
        reassureurId,
        partPct,
        primePourOrdre: premium * partPct / 100,
        commissionCedante: premium * 0.1 * partPct / 100,
        commissionArs: premium * 0.05 * partPct / 100,
        primeNette: premium * 0.85 * partPct / 100,
        reassureur: { code: reassureurId },
        installments: [{
          numeroTranche: 1,
          dateEcheance: new Date('2026-04-01T00:00:00.000Z'),
          primeBrute: premium * partPct / 100,
          commissionCedante: premium * 0.1 * partPct / 100,
          commissionArs: premium * 0.05 * partPct / 100,
          primeNette: premium * 0.85 * partPct / 100,
        }],
      });
      const layerLines = service.buildXolInvoiceLines({
        numero: 'XOL-1',
        facultativeData: {
          dateEffet: new Date('2026-01-01T00:00:00.000Z'),
          dateEcheance: new Date('2026-12-31T00:00:00.000Z'),
          nonProportionalLines: [{
            ordre: 1,
            priorite: 0,
            portee: 1000,
            primeAnnuelle: 100,
            pmd: 10,
            placements: [placement(100, 'REA-1', 60), placement(100, 'REA-2', 40)],
          }, {
            ordre: 2,
            priorite: 100,
            portee: 2000,
            primeAnnuelle: 50,
            pmd: 5,
            placements: [placement(50, 'REA-1', 50), placement(50, 'REA-2', 50)],
          }],
        },
        traiteData: null,
      }, 'REA-1');
      const lines = deriveXolGlobalLine(layerLines);

      expect(lines).toHaveLength(3);
      expect(lines[0]).toMatchObject({ prime100: 100, primeBrute: 60 });
      expect(lines[1]).toMatchObject({ prime100: 50, primeBrute: 25 });
      expect(lines[2]).toMatchObject({
        isGlobal: true,
        prime100: '150.000',
        primeBrute: '85.000',
        commissionCedante: '8.500',
        commissionCourtage: '4.250',
        primeNette: '72.250',
      });
    });
  });

  it('resolves FAC XOL affairs linked through a situation when no affair id is supplied', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(0),
      situation: {
        findUnique: jest.fn().mockResolvedValue({
          traite: null,
          lines: [{ affaireId: 'affaire-fac-xol' }],
        }),
      },
      affaire: {
        findUnique: jest.fn()
          .mockResolvedValueOnce({ statut: 'EN_COTATION', isActive: true })
          .mockResolvedValueOnce({
            type: AffaireType.FACULTATIVE,
            facultativeData: { reassuranceType: ReassuranceType.NON_PROPORTIONNEL },
          }),
      },
    };

    await expect(
      assertFacXolReinsurerCessionAllowed(
        BordereauType.CESSION_REASSUREUR,
        undefined,
        'situation-1',
        tx as never,
      ),
    ).rejects.toThrow('Le bordereau de cession réassureur FAC XOL est suspendu');
    expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.situation.findUnique.mock.invocationCallOrder[0],
    );
  });
});

describe('BordereauxService claim historical snapshot generation', () => {
  function createClaimService(payments: any[]) {
    const tx = {};
    const prisma = {
      affaire: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'affaire-1',
          type: AffaireType.FACULTATIVE,
          statut: 'PLACEMENT_REALISE',
        }),
      },
      sinistre: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'sinistre-1',
            numero: 'SIN-1',
            numeroSinistreCedante: 'CED-SIN-1',
            dateSurvenance: new Date('2026-03-15T00:00:00Z'),
            anneeSouscription: 2026,
            sectionId: 'section-1',
            affaireId: 'affaire-1',
            affaire: {
              currency: 'TND',
              facultativeData: {
                dateEffet: new Date('2026-01-01T00:00:00Z'),
                assure: { raisonSociale: 'ASSURE-1' },
                branche: 'X',
                garantie: 'Y',
              },
            },
            participations: [
              {
                reassureurId: 'rea-current',
                layerId: null,
                partPct: '99.0000',
                montantPart: '990.000',
              },
            ],
            payments,
          },
        ]),
      },
      bordereau: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const service = Object.create(BordereauxService.prototype) as any;
    service.prisma = prisma;
    service.logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    service.assertPeriod = jest.fn();
    service.createInternal = jest.fn().mockResolvedValue({ id: 'bord-1', numero: 'BDR-1' });
    return { service, prisma };
  }

  it('rejects claim generation when the historical payment snapshot is missing', async () => {
    const { service } = createClaimService([{
      id: 'payment-1',
      datePaiement: new Date('2026-04-01T00:00:00Z'),
      montant100: '100.000',
      reversalOfId: null,
      participations: [],
    }]);

    await expect((service as any).generateClaims(
      { type: BordereauType.SINISTRE_FACULTATIVE },
      'user-1',
      { affaireId: 'affaire-1' },
    )).rejects.toBeInstanceOf(BadRequestException);
    expect(service.createInternal).not.toHaveBeenCalled();
  });

  it('rejects an incomplete historical snapshot', async () => {
    const { service } = createClaimService([{
      id: 'payment-1',
      datePaiement: new Date('2026-04-01T00:00:00Z'),
      montant100: '100.000',
      reversalOfId: null,
      participations: [{
        reassureurId: 'rea-1',
        layerId: null,
        partPct: null,
        montantPart: '40.000',
        reassureur: { code: 'REA-1' },
      }],
    }]);

    await expect((service as any).generateClaims(
      { type: BordereauType.SINISTRE_FACULTATIVE },
      'user-1',
      { affaireId: 'affaire-1' },
    )).rejects.toThrow(/participation historique incomplète/);
    expect(service.createInternal).not.toHaveBeenCalled();
  });

  it('uses the persisted payment snapshot instead of changed current participation', async () => {
    const { service } = createClaimService([{
      id: 'payment-1',
      datePaiement: new Date('2026-04-01T00:00:00Z'),
      montant100: '100.000',
      reversalOfId: null,
      participations: [{
        reassureurId: 'rea-historical',
        layerId: 'layer-1',
        partPct: '40.0000',
        montantPart: '40.000',
        reassureur: { code: 'REA-HIST' },
      }],
    }]);

    await expect((service as any).generateClaims(
      { type: BordereauType.SINISTRE_FACULTATIVE },
      'user-1',
      { affaireId: 'affaire-1' },
    )).resolves.toBeDefined();
    expect(service.createInternal).toHaveBeenCalledTimes(1);
    const input = service.createInternal.mock.calls[0][0];
    expect(input.reassureurCode).toBe('REA-HIST');
    expect(input.lines).toEqual([
      expect.objectContaining({
        sinistrePaymentId: 'payment-1',
        layerId: 'layer-1',
        reassureurId: 'rea-historical',
        partPct: '40.0000',
        montantPart: '40.000',
      }),
    ]);
  });
});
