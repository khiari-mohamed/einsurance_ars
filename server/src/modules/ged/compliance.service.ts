import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DocumentEntityType, DocumentStatut, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationService } from '../../shared/services/notification.service';
import {
  getChecklistCompletionPct,
  getRequiredChecklistItems,
} from './document-checklist.utils';

type ChecklistWithItems = Prisma.DocumentChecklistGetPayload<{
  include: { items: true };
}>;

@Injectable()
export class ComplianceService {
  private readonly logger = new Logger(ComplianceService.name);

  constructor(private prisma: PrismaService, private notification: NotificationService) {}

  /** Daily: flag affaires with missing mandatory documents for their current stage */
  @Cron(CronExpression.EVERY_DAY_AT_8AM)
  async checkIncompleteChecklists() {
    const candidates = await this.prisma.documentChecklist.findMany({
      where: {
        items: { some: { isMandatory: true, statut: { not: 'RECU' } } },
      },
      include: {
        items: { where: { isMandatory: true }, orderBy: { ordre: 'asc' } },
      },
    });
    const evaluated = await this.evaluateChecklists(candidates);
    const incomplete = evaluated
      .filter((checklist) => checklist.completionPct < 100)
      .map((checklist) => ({
        ...checklist,
        items: checklist.items.filter((item) => item.statut !== DocumentStatut.RECU),
      }));

    for (const cl of incomplete) {
      const missing = cl.items.map((i) => i.libelle).join(', ');
      this.notification.notifyRole(
        'DIRECTION_REASSURANCE',
        'CHECKLIST_INCOMPLETE',
        `Dossier incomplet`,
        `Documents obligatoires manquants: ${missing}`,
        { affaireId: cl.affaireId },
      );
    }

    this.logger.log(`Compliance check: ${incomplete.length} dossiers incomplets`);
  }

  async getComplianceReport() {
    const checklists = await this.prisma.documentChecklist.findMany({
      include: { items: { where: { isMandatory: true }, orderBy: { ordre: 'asc' } } },
    });
    const evaluated = await this.evaluateChecklists(checklists);
    const incomplete = evaluated
      .filter((checklist) => checklist.completionPct < 100)
      .sort((left, right) => left.completionPct - right.completionPct)
      .slice(0, 20)
      .map((checklist) => ({
        ...checklist,
        items: checklist.items.filter((item) => item.statut !== DocumentStatut.RECU),
      }));
    const complete = evaluated.filter((checklist) => checklist.completionPct === 100).length;

    return {
      total: evaluated.length,
      complete,
      incompleteCount: evaluated.length - complete,
      topIncomplete: incomplete,
    };
  }

  // NEW: referenced by the frontend (gedApi.getMissingDocumentsReport) but
  // never implemented. Note DocumentChecklist has no Prisma relation to
  // Affaire (only a bare affaireId FK column) — `include: { affaire: true }`
  // would throw at runtime since no such relation is declared on the model.
  // Batch-fetching the affaire numbers separately instead.
  async getMissingDocumentsReport() {
    const candidates = await this.prisma.documentChecklist.findMany({
      where: { items: { some: { isMandatory: true, statut: { not: 'RECU' } } } },
      include: {
        items: { where: { isMandatory: true }, orderBy: { ordre: 'asc' } },
      },
    });
    const incomplete = (await this.evaluateChecklists(candidates))
      .filter((checklist) => checklist.completionPct < 100)
      .map((checklist) => ({
        ...checklist,
        items: checklist.items.filter((item) => item.statut !== DocumentStatut.RECU),
      }));

    if (!incomplete.length) return [];

    const affaires = await this.prisma.affaire.findMany({
      where: { id: { in: incomplete.map((c) => c.affaireId) } },
      select: { id: true, numero: true, statut: true, type: true },
    });
    const affaireById = new Map(affaires.map((a) => [a.id, a]));

    return incomplete.map((cl) => ({
      affaireId: cl.affaireId,
      affaireNumero: affaireById.get(cl.affaireId)?.numero ?? null,
      affaireStatut: affaireById.get(cl.affaireId)?.statut ?? null,
      completionPct: cl.completionPct,
      missingDocuments: cl.items.map((i) => ({ documentType: i.documentType, libelle: i.libelle })),
    }));
  }

  // NEW: also referenced by the frontend (gedApi.checkCompliance) but never
  // implemented. AFFAIRE compliance is checklist-driven (CDC §10.2);
  // CEDANTE/REASSUREUR/CO_COURTIER compliance is defined here as "has at
  // least one active signed Convention" (CDC §5.3, onglet 3 — "convention
  // signée obligatoire").
  async checkEntityCompliance(entityType: DocumentEntityType, entityId: string) {
    if (entityType === 'AFFAIRE') {
      const checklist = await this.prisma.documentChecklist.findUnique({
        where: { affaireId: entityId },
        include: { items: { orderBy: { ordre: 'asc' } } },
      });
      if (!checklist) {
        return {
          entityType, entityId, compliant: false,
          reason: 'Aucune checklist trouvée pour cette affaire',
          missingItems: [],
        };
      }
      const affaire = await this.prisma.affaire.findUnique({
        where: { id: entityId },
        select: { statut: true },
      });
      if (!affaire) {
        throw new NotFoundException(`Affaire introuvable pour la checklist ${checklist.id}`);
      }

      const requiredItems = getRequiredChecklistItems(checklist.items, affaire.statut);
      const missing = requiredItems.filter((i) => i.statut !== DocumentStatut.RECU);
      return {
        entityType, entityId,
        compliant: missing.length === 0,
        completionPct: getChecklistCompletionPct(checklist.items, affaire.statut),
        missingItems: missing.map((i) => ({ documentType: i.documentType, libelle: i.libelle, statut: i.statut })),
      };
    }

    if (entityType === 'CEDANTE' || entityType === 'REASSUREUR' || entityType === 'CO_COURTIER') {
      const where: Record<string, unknown> = { isActive: true };
      if (entityType === 'CEDANTE') where.cedanteId = entityId;
      if (entityType === 'REASSUREUR') where.reassureurId = entityId;
      if (entityType === 'CO_COURTIER') where.coCourtId = entityId;

      const convention = await this.prisma.convention.findFirst({ where });
      return {
        entityType, entityId,
        compliant: !!convention,
        missingItems: convention
          ? []
          : [{ documentType: 'CONVENTION', libelle: 'Convention signée (GED)', statut: 'MANQUANT' }],
      };
    }

    // Other entity types have no mandatory-document policy defined yet.
    return { entityType, entityId, compliant: true, missingItems: [] };
  }

  private async evaluateChecklists(checklists: ChecklistWithItems[]) {
    if (checklists.length === 0) return [];

    const affaires = await this.prisma.affaire.findMany({
      where: { id: { in: checklists.map((checklist) => checklist.affaireId) } },
      select: { id: true, statut: true },
    });
    const statusByAffaireId = new Map(affaires.map((affaire) => [affaire.id, affaire.statut]));

    return checklists.map((checklist) => {
      const statut = statusByAffaireId.get(checklist.affaireId);
      if (!statut) {
        throw new NotFoundException(`Affaire introuvable pour la checklist ${checklist.id}`);
      }
      const items = getRequiredChecklistItems(checklist.items, statut);
      return {
        ...checklist,
        completionPct: getChecklistCompletionPct(checklist.items, statut),
        items,
      };
    });
  }
}