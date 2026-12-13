import { UserFonction, UserRole } from '@prisma/client';
import { UsersService } from './users.service';

jest.mock('bcrypt', () => ({
  hash: jest.fn().mockResolvedValue('hashed-password'),
}));

describe('UsersService fonctions', () => {
  function makeService() {
    const prisma = {
      user: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'user-1' }),
        update: jest.fn().mockResolvedValue({ id: 'user-1' }),
      },
    };
    const config = { get: jest.fn().mockReturnValue(12) };
    const passwordPolicy = {
      validate: jest.fn().mockResolvedValue(undefined),
      getPolicy: jest.fn().mockResolvedValue({}),
      computeExpiresAt: jest.fn().mockReturnValue(new Date('2027-01-01T00:00:00.000Z')),
    };
    const service = new UsersService(
      prisma as never,
      config as never,
      passwordPolicy as never,
    );
    return { service, prisma };
  }

  it('persists CHARGE_DOSSIER when creating a user', async () => {
    const { service, prisma } = makeService();

    await service.create({
      email: 'charge@example.test',
      password: 'Password1!',
      nom: 'Dupont',
      prenom: 'Jean',
      role: UserRole.SUPER_ADMIN,
      fonctions: [UserFonction.CHARGE_DOSSIER],
    });

    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fonctions: [UserFonction.CHARGE_DOSSIER],
        }),
      }),
    );
  });

  it('updates fonctions and returns them in list/detail projections', async () => {
    const { service, prisma } = makeService();
    prisma.user.findUnique.mockResolvedValueOnce({
      id: 'user-1',
      isActive: true,
    });

    await service.update('user-1', {
      fonctions: [UserFonction.CHARGE_DOSSIER],
    });

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { fonctions: [UserFonction.CHARGE_DOSSIER] },
        select: expect.objectContaining({ fonctions: true }),
      }),
    );

    await service.findAll();
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ fonctions: true }),
      }),
    );
  });
});
