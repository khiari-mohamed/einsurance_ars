import { AffaireType, BordereauType, ReassuranceType } from '@prisma/client';
import { assertFacXolReinsurerCessionAllowed } from './fac-xol-cession.guard';

describe('BordereauxService FAC XOL cession guard', () => {
  it('rejects FAC XOL reinsurer cessions in the shared document-creation path', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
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
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.affaire.findUnique.mock.invocationCallOrder[0],
    );
  });

  it('resolves FAC XOL affairs linked through a situation when no affair id is supplied', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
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
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.situation.findUnique.mock.invocationCallOrder[0],
    );
  });
});
