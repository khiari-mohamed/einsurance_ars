import { ConfigService } from '@nestjs/config';
import { AffaireStatut, PrismaClient } from '@prisma/client';
import { NotificationService } from '../../shared/services/notification.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AffaireWorkflowService } from './workflow.service';

const databaseUrl = process.env.AFFAIRE_WORKFLOW_CONCURRENCY_TEST_DATABASE_URL;
const affaireId = process.env.AFFAIRE_WORKFLOW_CONCURRENCY_TEST_AFFAIRE_ID;
const integrationDescribe =
  databaseUrl && affaireId ? describe : describe.skip;

integrationDescribe('Affaire workflow PostgreSQL concurrency', () => {
  let first: PrismaClient;
  let second: PrismaClient;

  beforeAll(() => {
    if (!databaseUrl || !affaireId) {
      throw new Error(
        'Set AFFAIRE_WORKFLOW_CONCURRENCY_TEST_DATABASE_URL and AFFAIRE_WORKFLOW_CONCURRENCY_TEST_AFFAIRE_ID to run this opt-in suite.',
      );
    }

    const parsedUrl = new URL(databaseUrl);
    const databaseName = decodeURIComponent(parsedUrl.pathname.slice(1));
    if (!/(^|[_-])test([_-]|$)/i.test(databaseName)) {
      throw new Error(
        'The opt-in workflow concurrency database name must explicitly contain "test".',
      );
    }
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        parsedUrl.hostname.toLowerCase(),
      ) &&
      !parsedUrl.hostname.toLowerCase().includes('test')
    ) {
      throw new Error(
        'The opt-in workflow concurrency database host must be local or explicitly identify a test host.',
      );
    }

    first = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    second = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  });

  afterAll(async () => {
    if (first) await first.$disconnect();
    if (second) await second.$disconnect();
  });

  it('allows only one of two concurrent PREVISION-to-EN_COTATION transitions', async () => {
    const fixture = await first.affaire.findUnique({
      where: { id: affaireId! },
      select: { id: true, isActive: true, statut: true },
    });
    if (
      !fixture ||
      !fixture.isActive ||
      fixture.statut !== AffaireStatut.PREVISION
    ) {
      throw new Error(
        'The configured workflow fixture must be an active PREVISION affair.',
      );
    }

    const user = await first.user.findFirst({
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!user) throw new Error('The workflow test database must contain a user.');

    const action = `STATUT_CHANGED: ${AffaireStatut.PREVISION} → ${AffaireStatut.EN_COTATION}`;
    const startedAt = new Date();
    const firstService = new AffaireWorkflowService(
      first as unknown as PrismaService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
      { get: jest.fn().mockReturnValue(true) } as unknown as ConfigService,
    );
    const secondService = new AffaireWorkflowService(
      second as unknown as PrismaService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
      { get: jest.fn().mockReturnValue(true) } as unknown as ConfigService,
    );

    try {
      const results = await Promise.allSettled([
        firstService.transition(
          affaireId!,
          AffaireStatut.EN_COTATION,
          user.id,
        ),
        secondService.transition(
          affaireId!,
          AffaireStatut.EN_COTATION,
          user.id,
        ),
      ]);

      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);

      const updatedAffaire = await first.affaire.findUnique({
        where: { id: affaireId! },
        select: { statut: true },
      });
      expect(updatedAffaire?.statut).toBe(AffaireStatut.EN_COTATION);

      const transitionAudits = await first.auditLog.count({
        where: {
          entityId: affaireId!,
          action,
          createdAt: { gte: startedAt },
        },
      });
      expect(transitionAudits).toBe(1);
    } finally {
      await first.$transaction(async (tx) => {
        const testAudit = await tx.auditLog.findFirst({
          where: {
            entityId: affaireId!,
            action,
            createdAt: { gte: startedAt },
          },
          orderBy: { createdAt: 'desc' },
          select: { id: true },
        });
        if (testAudit) {
          await tx.auditLog.delete({ where: { id: testAudit.id } });
        }
        await tx.affaire.updateMany({
          where: {
            id: affaireId!,
            statut: AffaireStatut.EN_COTATION,
          },
          data: { statut: AffaireStatut.PREVISION },
        });
      });
    }
  }, 30000);
});
