import { Injectable, NotFoundException } from '@nestjs/common';
import { DocumentStatut } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { getChecklistCompletionPct } from './document-checklist.utils';

@Injectable()
export class DocumentChecklistService {
  constructor(private prisma: PrismaService) {}

  async getForAffaire(affaireId: string) {
    const checklist = await this.prisma.documentChecklist.findUnique({
      where: { affaireId },
      include: { items: { orderBy: { ordre: 'asc' } } },
    });
    if (!checklist) throw new NotFoundException('Checklist introuvable pour cette affaire');
    const affaire = await this.prisma.affaire.findUnique({
      where: { id: affaireId },
      select: { statut: true },
    });
    if (!affaire) throw new NotFoundException('Affaire introuvable pour cette checklist');

    return {
      ...checklist,
      affaireStatut: affaire.statut,
      completionPct: getChecklistCompletionPct(checklist.items, affaire.statut),
    };
  }

  async markItemReceived(checklistId: string, itemId: string, documentId: string) {
    await this.prisma.documentChecklistItem.update({
      where: { id: itemId },
      data: { statut: DocumentStatut.RECU, documentId, receivedAt: new Date() },
    });
    return this.updateCompletionPct(checklistId);
  }

  async markItemPending(checklistId: string, itemId: string) {
    await this.prisma.documentChecklistItem.update({
      where: { id: itemId },
      data: { statut: DocumentStatut.EN_ATTENTE },
    });
    return this.updateCompletionPct(checklistId);
  }

  async markItemRejected(checklistId: string, itemId: string) {
    await this.prisma.documentChecklistItem.update({
      where: { id: itemId },
      data: { statut: DocumentStatut.REJETE, documentId: null, receivedAt: null },
    });
    return this.updateCompletionPct(checklistId);
  }

  private async updateCompletionPct(checklistId: string) {
    const checklist = await this.prisma.documentChecklist.findUnique({
      where: { id: checklistId },
      include: { items: true },
    });
    if (!checklist) throw new NotFoundException('Checklist introuvable');

    const affaire = await this.prisma.affaire.findUnique({
      where: { id: checklist.affaireId },
      select: { statut: true },
    });
    if (!affaire) throw new NotFoundException('Affaire introuvable pour cette checklist');

    return this.prisma.documentChecklist.update({
      where: { id: checklistId },
      data: {
        completionPct: getChecklistCompletionPct(checklist.items, affaire.statut),
      },
      include: { items: { orderBy: { ordre: 'asc' } } },
    });
  }
}