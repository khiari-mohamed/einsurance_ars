import { validate } from 'class-validator';
import { UserFonction, UserRole } from '@prisma/client';
import { CreateUserDto } from './create-user.dto';

describe('CreateUserDto fonctions', () => {
  it('accepts known user functions', async () => {
    const dto = Object.assign(new CreateUserDto(), {
      email: 'charge@example.test',
      password: 'Password1!',
      nom: 'Dupont',
      prenom: 'Jean',
      role: UserRole.SUPER_ADMIN,
      fonctions: [UserFonction.CHARGE_DOSSIER],
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('rejects unknown user functions', async () => {
    const dto = Object.assign(new CreateUserDto(), {
      email: 'charge@example.test',
      password: 'Password1!',
      nom: 'Dupont',
      prenom: 'Jean',
      role: UserRole.SUPER_ADMIN,
      fonctions: ['UNKNOWN'],
    });

    const errors = await validate(dto);
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ property: 'fonctions' }),
      ]),
    );
  });
});
