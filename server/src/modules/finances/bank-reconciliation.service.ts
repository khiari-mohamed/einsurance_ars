import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { FinancialMovementType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ImportBankMovementDto } from './dto/import-bank-movement.dto';
import { millimesToString, toMillimes } from '../../utils/money.util';
import { acquireContractMutationLock } from '../affaires/affaire-mutation-lock';

@Injectable()
export class BankReconciliationService {
  constructor(private prisma: PrismaService) {}

  /**
   * NEW (Reconciliation gap fix): there was previously no way to list
   * BankMovement rows at all — only getUnreconciled() (which returns
   * Encaissement/Decaissement rows, not BankMovement) existed. A real
   * reconciliation UI needs to browse the bank side (raw statement lines)
   * to pick one to match against, which this provides.
   */
  async listMovements(filters: {
    reconciled?: boolean;
    type?: FinancialMovementType;
    page?: number;
    limit?: number;
  }) {
    const { reconciled, type, page = 1, limit = 20 } = filters;
    const skip = (page - 1) * limit;
    const where: any = {};
    if (reconciled !== undefined) where.isReconciled = reconciled;
    if (type) where.type = type;

    const [data, total] = await Promise.all([
      this.prisma.bankMovement.findMany({
        where,
        include: {
          encaissements: { select: { id: true, reference: true, montant: true } },
          decaissements: { select: { id: true, reference: true, montant: true } },
        },
        skip, take: limit,
        orderBy: { dateValeur: 'desc' },
      }),
      this.prisma.bankMovement.count({ where }),
    ]);
    return { data, total, page, limit };
  }

  async getUnreconciled() {
    const [encaissements, decaissements] = await Promise.all([
      this.prisma.encaissement.findMany({
        where: { bankMovementId: null },
        include: { affaire: { select: { numero: true } } },
        orderBy: { dateEncaissement: 'desc' },
      }),
      this.prisma.decaissement.findMany({
        where: { bankMovementId: null },
        orderBy: { dateDecaissement: 'desc' },
      }),
    ]);
    return { unreconciled: { encaissements, decaissements } };
  }

  async reconcile(encaissementId: string, bankMovementId: string, userId?: string) {
    await this.prisma.$transaction(async (tx) => {
      await acquireContractMutationLock(tx);
      await tx.$queryRaw`SELECT "id" FROM "Encaissement" WHERE "id" = ${encaissementId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "BankMovement" WHERE "id" = ${bankMovementId} FOR UPDATE`;
      const enc = await tx.encaissement.findUnique({ where: { id: encaissementId } });
      const movement = await tx.bankMovement.findUnique({ where: { id: bankMovementId } });
      if (!enc) throw new NotFoundException('Encaissement introuvable');
      if (!movement) throw new NotFoundException('Mouvement bancaire introuvable');
      if (movement.type !== 'ENCAISSEMENT') throw new BadRequestException('Le mouvement bancaire n’est pas un encaissement');
      if (movement.currency !== enc.currency) throw new BadRequestException('Devise incompatible entre encaissement et mouvement bancaire');
      if (toMillimes(movement.montant) !== toMillimes(enc.montant)) {
        throw new BadRequestException('Montant incompatible entre encaissement et mouvement bancaire');
      }
      if (enc.bankMovementId && enc.bankMovementId !== bankMovementId) {
        throw new BadRequestException('Encaissement déjà rapproché avec un autre mouvement');
      }
      const alreadyLinked = await tx.encaissement.findFirst({
        where: { bankMovementId, id: { not: encaissementId } },
        select: { id: true },
      });
      if (alreadyLinked) throw new BadRequestException('Mouvement bancaire déjà rapproché avec un autre encaissement');
      await tx.encaissement.update({ where: { id: encaissementId }, data: { bankMovementId } });
      await tx.bankMovement.update({
        where: { id: bankMovementId },
        data: { isReconciled: true, reconciledAt: new Date(), reconciledByUserId: userId },
      });
    });
    return { message: 'Rapprochement effectué' };
  }

  async reconcileDecaissement(decaissementId: string, bankMovementId: string, userId?: string) {
    await this.prisma.$transaction(async (tx) => {
      await acquireContractMutationLock(tx);
      await tx.$queryRaw`SELECT "id" FROM "Decaissement" WHERE "id" = ${decaissementId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "BankMovement" WHERE "id" = ${bankMovementId} FOR UPDATE`;
      const dec = await tx.decaissement.findUnique({ where: { id: decaissementId } });
      const movement = await tx.bankMovement.findUnique({ where: { id: bankMovementId } });
      if (!dec) throw new NotFoundException('Décaissement introuvable');
      if (!movement) throw new NotFoundException('Mouvement bancaire introuvable');
      if (movement.type !== 'DECAISSEMENT') throw new BadRequestException('Le mouvement bancaire n’est pas un décaissement');
      if (movement.currency !== dec.currency) throw new BadRequestException('Devise incompatible entre décaissement et mouvement bancaire');
      if (toMillimes(movement.montant) !== toMillimes(dec.montant)) {
        throw new BadRequestException('Montant incompatible entre décaissement et mouvement bancaire');
      }
      if (dec.bankMovementId && dec.bankMovementId !== bankMovementId) {
        throw new BadRequestException('Décaissement déjà rapproché avec un autre mouvement');
      }
      const alreadyLinked = await tx.decaissement.findFirst({
        where: { bankMovementId, id: { not: decaissementId } },
        select: { id: true },
      });
      if (alreadyLinked) throw new BadRequestException('Mouvement bancaire déjà rapproché avec un autre décaissement');
      await tx.decaissement.update({ where: { id: decaissementId }, data: { bankMovementId } });
      await tx.bankMovement.update({
        where: { id: bankMovementId },
        data: { isReconciled: true, reconciledAt: new Date(), reconciledByUserId: userId },
      });
    });
    return { message: 'Rapprochement effectué' };
  }

  async unreconcile(bankMovementId: string) {
    await this.prisma.$transaction(async (tx) => {
      await acquireContractMutationLock(tx);
      await tx.$queryRaw`SELECT "id" FROM "BankMovement" WHERE "id" = ${bankMovementId} FOR UPDATE`;
      const movement = await tx.bankMovement.findUnique({
        where: { id: bankMovementId },
        include: { encaissements: true, decaissements: true },
      });
      if (!movement) throw new NotFoundException('Mouvement bancaire introuvable');
      for (const enc of movement.encaissements) {
        await tx.$queryRaw`SELECT "id" FROM "Encaissement" WHERE "id" = ${enc.id} FOR UPDATE`;
      }
      for (const dec of movement.decaissements) {
        await tx.$queryRaw`SELECT "id" FROM "Decaissement" WHERE "id" = ${dec.id} FOR UPDATE`;
      }
      const allocated = await tx.bordereauPayment.findMany({
        where: {
          OR: [
            { encaissementId: { in: movement.encaissements.map((e) => e.id) } },
            { decaissementId: { in: movement.decaissements.map((d) => d.id) } },
            { lettrageItem: {
                OR: [
                  { encaissementId: { in: movement.encaissements.map((e) => e.id) } },
                  { decaissementId: { in: movement.decaissements.map((d) => d.id) } },
                ],
              },
            },
          ],
        },
        select: { id: true },
      });
      const historicalItems = await tx.lettrageItem.findMany({
        where: {
          OR: [
            { encaissementId: { in: movement.encaissements.map((e) => e.id) } },
            { decaissementId: { in: movement.decaissements.map((d) => d.id) } },
          ],
          bordereauPayments: { none: {} },
        },
        select: { id: true },
      });
      if (historicalItems.length > 0) {
        throw new BadRequestException(
          'Impossible d’annuler un rapprochement avec des allocations LettrageItem historiques non projetées',
        );
      }
      if (allocated.length > 0) {
        throw new BadRequestException('Impossible d’annuler un rapprochement avec des allocations de bordereaux actives');
      }
      await tx.encaissement.updateMany({
        where: { id: { in: movement.encaissements.map((e) => e.id) } },
        data: { bankMovementId: null },
      });
      await tx.decaissement.updateMany({
        where: { id: { in: movement.decaissements.map((d) => d.id) } },
        data: { bankMovementId: null },
      });
      await tx.bankMovement.update({
        where: { id: bankMovementId },
        data: { isReconciled: false, reconciledAt: null, reconciledByUserId: null },
      });
    });

    return { message: 'Rapprochement annulé' };
  }

  async importBankMovements(movements: ImportBankMovementDto[], userId?: string) {
    const results: { reference?: string; success: boolean; error?: string }[] = [];

    for (const m of movements) {
      try {
        const amountMillimes = toMillimes(m.montant);
        if (amountMillimes <= 0n) throw new Error('Le montant du mouvement bancaire doit être strictement positif');
        if (m.reference) {
          const dup = await this.prisma.bankMovement.findFirst({
            where: {
              reference: m.reference,
              companyBankAccountId: m.companyBankAccountId ?? null,
            },
          });
          if (dup) throw new Error(`Référence ${m.reference} déjà importée`);
        }
        if (m.companyBankAccountId) {
          const account = await this.prisma.companyBankAccount.findUnique({
            where: { id: m.companyBankAccountId },
            select: { id: true, currency: true },
          });
          if (!account) throw new Error('Compte bancaire ARS introuvable');
          if (account.currency !== m.currency) throw new Error('Devise du compte bancaire ARS incompatible');
        }
        await this.prisma.bankMovement.create({
          data: {
            type: m.type,
            montant: millimesToString(amountMillimes),
            currency: m.currency,
            dateValeur: new Date(m.dateValeur),
            reference: m.reference,
            description: m.description,
            createdByUserId: userId,
            companyBankAccountId: m.companyBankAccountId,
          },
        });
        results.push({ reference: m.reference, success: true });
      } catch (err: any) {
        if (err?.code === 'P2002') {
          results.push({
            reference: m.reference,
            success: false,
            error: 'Référence bancaire déjà importée pour ce compte',
          });
          continue;
        }
        results.push({ reference: m.reference, success: false, error: err?.message || 'Erreur inconnue' });
      }
    }

    return {
      total: movements.length,
      imported: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
      results,
    };
  }
}