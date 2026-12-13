import { AffaireStatut, DocumentStatut } from '@prisma/client';
import { NotificationService } from '../../shared/services/notification.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ComplianceService } from './compliance.service';

describe('ComplianceService checklist stages', () => {
  function createService(affaireStatut: AffaireStatut) {
    const checklist = {
      id: 'checklist-1',
      affaireId: 'affaire-1',
      completionPct: 0,
      items: [
        {
          isMandatory: true,
          requiredFrom: AffaireStatut.PLACEMENT_REALISE,
          statut: DocumentStatut.MANQUANT,
          libelle: 'Bordereau de cession',
          documentType: 'BORDEREAU_CESSION_CEDANTE',
          ordre: 1,
        },
      ],
    };
    const prisma = {
      documentChecklist: {
        findMany: jest.fn().mockResolvedValue([checklist]),
      },
      affaire: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'affaire-1', statut: affaireStatut },
        ]),
      },
    };
    const notification = { notifyRole: jest.fn() };
    const service = new ComplianceService(
      prisma as unknown as PrismaService,
      notification as unknown as NotificationService,
    );
    return { service, prisma, notification };
  }

  it('does not report a post-placement item as missing before placement', async () => {
    const { service } = createService(AffaireStatut.PREVISION);

    await expect(service.getMissingDocumentsReport()).resolves.toEqual([]);
  });

  it('reports a post-placement item as missing after placement', async () => {
    const { service } = createService(AffaireStatut.PLACEMENT_REALISE);

    await expect(service.getMissingDocumentsReport()).resolves.toEqual([
      {
        affaireId: 'affaire-1',
        affaireNumero: null,
        affaireStatut: AffaireStatut.PLACEMENT_REALISE,
        completionPct: 0,
        missingDocuments: [
          {
            documentType: 'BORDEREAU_CESSION_CEDANTE',
            libelle: 'Bordereau de cession',
          },
        ],
      },
    ]);
  });
});
