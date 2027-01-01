import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { OrdreVirementStatut } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';
import { PdfService } from '../../shared/services/pdf.service';
import { CreateOrdrePaiementDto } from './dto/create-ordre-paiement.dto';
import { millimesToString, toMillimes } from '../../utils/money.util';

@Injectable()
export class OrdrePaiementService {
  constructor(
    private prisma: PrismaService,
    private sequence: SequenceService,
    private pdf: PdfService,
  ) {}

  async findAll(page = 1, limit = 20, statut?: OrdreVirementStatut) {
    const skip = (page - 1) * limit;
    const where: any = {};
    if (statut) where.statut = statut;
    const [data, total] = await Promise.all([
      this.prisma.ordrePaiement.findMany({
        where,
        include: { bankAccount: { include: { reassureur: true } } },
        skip, take: limit, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.ordrePaiement.count({ where }),
    ]);
    return { data, total, page, limit };
  }

  async findOne(id: string) {
    const op = await this.prisma.ordrePaiement.findUnique({
      where: { id },
      include: {
        bankAccount: { include: { reassureur: true } },
        decaissements: true,
        documents: { include: { document: true } },
      },
    });
    if (!op) throw new NotFoundException('Ordre de paiement introuvable');
    return op;
  }

  async create(dto: CreateOrdrePaiementDto, userId?: string) {
    const amountMillimes = toMillimes(dto.montant);
    if (amountMillimes <= 0n) throw new BadRequestException('Le montant de l’ordre doit être strictement positif');
    const reference = await this.sequence.next('ORDRE_PAIEMENT');

    const partyIds = [dto.assureId, dto.cedanteId, dto.reassureurId, dto.coCourtId].filter(Boolean);
    if (partyIds.length > 1) {
      throw new BadRequestException('Un ordre ne peut avoir qu’une seule partie bénéficiaire');
    }

    let snapshot: Record<string, unknown> = {};
    if (dto.bankAccountId) {
      const bank = await this.prisma.bankAccount.findUnique({
        where: { id: dto.bankAccountId },
        include: { reassureur: true, cedante: true, coCourtier: true },
      });
      if (!bank) throw new NotFoundException('Compte bancaire bénéficiaire introuvable');
      if ((dto.currency ?? 'TND') !== 'TND' && !bank.swift) {
        throw new BadRequestException('Code SWIFT obligatoire pour les virements en devises étrangères');
      }
      if (bank.currency !== (dto.currency ?? 'TND')) {
        throw new BadRequestException('Devise du compte bancaire incompatible avec la devise de l’ordre');
      }
      if (dto.reassureurId && bank.reassureurId !== dto.reassureurId) throw new BadRequestException('Le compte bancaire n’appartient pas au réassureur sélectionné');
      if (dto.cedanteId && bank.cedanteId !== dto.cedanteId) throw new BadRequestException('Le compte bancaire n’appartient pas à la cédante sélectionnée');
      if (dto.coCourtId && bank.coCourtId !== dto.coCourtId) throw new BadRequestException('Le compte bancaire n’appartient pas au co-courtier sélectionné');
      snapshot = {
        beneficiaireBanque: bank.banque,
        beneficiaireAgence: bank.agence,
        beneficiaireRib: bank.rib,
        beneficiaireIban: bank.iban,
        beneficiaireSwift: bank.swift,
      };
    }
    const hasSnapshot = Boolean(
      dto.beneficiaireBanque || dto.beneficiaireRib || dto.beneficiaireIban || dto.beneficiaireSwift,
    );
    if (!dto.bankAccountId && !hasSnapshot) {
      throw new BadRequestException('bankAccountId ou coordonnées bancaires historiques requis');
    }
    if (!dto.bankAccountId && hasSnapshot) {
      snapshot = {
        beneficiaireBanque: dto.beneficiaireBanque,
        beneficiaireAgence: dto.beneficiaireAgence,
        beneficiaireRib: dto.beneficiaireRib,
        beneficiaireIban: dto.beneficiaireIban,
        beneficiaireSwift: dto.beneficiaireSwift,
      };
    }

    return this.prisma.ordrePaiement.create({
      data: {
        reference,
        statut: OrdreVirementStatut.BROUILLON,
        beneficiaire: dto.beneficiaire,
        bankAccountId: dto.bankAccountId,
        reassureurId: dto.reassureurId,
        cedanteId: dto.cedanteId,
        coCourtId: dto.coCourtId,
        assureId: dto.assureId,
        ...snapshot,
        montant: millimesToString(amountMillimes),
        currency: dto.currency ?? 'TND',
        referenceAffaire: dto.referenceAffaire,
        referenceBordereau: dto.referenceBordereau,
        dateExecution: dto.dateExecution ? new Date(dto.dateExecution) : undefined,
        signataires: dto.signataires ?? [],
        createdByUserId: userId,
      },
      include: { bankAccount: true },
    });
  }

  async validate(id: string, userId: string) {
    const op = await this.findOne(id);
    if (op.statut !== OrdreVirementStatut.BROUILLON) {
      throw new BadRequestException('Seul un ordre BROUILLON peut être validé');
    }

    const updated = await this.prisma.ordrePaiement.update({
      where: { id },
      // FIX (Finances pass): userId was accepted as a param but discarded —
      // no field existed to store it. Now recorded, matching the pattern
      // already used on Bordereau/Settlement/FiscalPeriod.
      data: { statut: OrdreVirementStatut.VALIDE, dateValidation: new Date(), validatedByUserId: userId },
    });

    await this.prisma.auditLog.create({
      data: {
        userId, action: 'ORDRE_PAIEMENT_VALIDATED', entityType: 'OrdrePaiement', entityId: id,
        before: { statut: op.statut }, after: { statut: OrdreVirementStatut.VALIDE },
      },
    });

    return updated;
  }

  async markExecuted(id: string, userId?: string) {
    if (!userId) throw new BadRequestException('Utilisateur authentifié requis pour exécuter l’ordre');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "OrdrePaiement" WHERE "id" = ${id} FOR UPDATE`;
      const op = await tx.ordrePaiement.findUnique({ where: { id } });
      if (!op) throw new NotFoundException('Ordre de paiement introuvable');
      if (op.statut !== OrdreVirementStatut.VALIDE) {
        throw new BadRequestException('L\'ordre doit être VALIDE avant exécution');
      }
      const updated = await tx.ordrePaiement.update({
        where: { id },
        data: {
          statut: OrdreVirementStatut.EXECUTE,
          dateExecution: new Date(),
          executedByUserId: userId,
        },
      });
      await tx.auditLog.create({
        data: {
          userId, action: 'ORDRE_PAIEMENT_EXECUTED', entityType: 'OrdrePaiement', entityId: id,
          before: { statut: op.statut }, after: { statut: OrdreVirementStatut.EXECUTE },
        },
      });
      return updated;
    });
  }

  async attachSwift(id: string, swiftDocumentId: string, userId?: string) {
    const op = await this.findOne(id);
    if (op.statut !== OrdreVirementStatut.EXECUTE) {
      throw new BadRequestException('Le SWIFT ne peut être attaché qu\'après exécution');
    }

    const updated = await this.prisma.ordrePaiement.update({
      where: { id },
      data: { statut: OrdreVirementStatut.SWIFT_RECU, swiftReceived: true, swiftDocumentId },
    });

    if (userId) {
      await this.prisma.auditLog.create({
        data: {
          userId, action: 'ORDRE_PAIEMENT_SWIFT_ATTACHED', entityType: 'OrdrePaiement', entityId: id,
          after: { swiftDocumentId },
        },
      });
    }

    return updated;
  }

  async generatePdf(id: string): Promise<Buffer> {
    const op = await this.findOne(id);
    const company = await this.prisma.companyProfile.findFirst();

    return this.pdf.generateFromTemplate('payment-order', {
      ordre: op,
      company,
      date: new Date().toLocaleDateString('fr-TN'),
    });
  }
}