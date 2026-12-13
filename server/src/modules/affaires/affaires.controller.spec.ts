import { Permission } from '../../config/permissions.config';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { AffairesController } from './affaires.controller';

describe('AffairesController charge-dossier options', () => {
  it('uses the affaires read permission and precedes the dynamic affair route', () => {
    const handler = Object.getOwnPropertyDescriptor(
      AffairesController.prototype,
      'listChargeDossierOptions',
    )?.value;

    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([
      Permission.AFFAIRES_READ,
    ]);
    expect(
      Object.getOwnPropertyNames(AffairesController.prototype).indexOf(
        'listChargeDossierOptions',
      ),
    ).toBeLessThan(
      Object.getOwnPropertyNames(AffairesController.prototype).indexOf(
        'findOne',
      ),
    );
  });
});
