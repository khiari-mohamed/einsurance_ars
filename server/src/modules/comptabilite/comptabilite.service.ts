import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { JournalEntryStatut } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { FiscalPeriodService } from './fiscal-period.service';
import { ValidateEntryDto } from './dto/validate-entry.dto';
import { ExportEntriesDto } from './dto/export-entries.dto';
import { assertJournalBalanced, sumDecimals, toCalendarDay } from './journal-integrity.util';
import { millimesToString, toMillimes } from '../../utils/money.util';
import { serializeCsvRow } from './csv.util';

@Injectable()
export class ComptabiliteService {
  constructor(private prisma: PrismaService, private fiscalPeriod: FiscalPeriodService) {}

  async findAll(filters: { statut?: JournalEntryStatut; type?: string; affaireId?: string; fiscalPeriodId?: string; page?: number; limit?: number }) {
    const { statut, type, affaireId, fiscalPeriodId, page = 1, limit = 20 } = filters;
    const skip = (page - 1) * limit;
    const where: any = {};
    if (statut) where.statut = statut;
    if (type) where.type = type;
    if (affaireId) where.affaireId = affaireId;
    if (fiscalPeriodId) where.fiscalPeriodId = fiscalPeriodId;

    const [data, total] = await Promise.all([
      this.prisma.journalEntry.findMany({
        where, include: { lines: { include: { planComptable: true } }, affaire: { select: { numero: true } } },
        skip, take: limit, orderBy: [{ dateEcriture: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.journalEntry.count({ where }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findOne(id: string) {
    const entry = await this.prisma.journalEntry.findUnique({
      where: { id },
      include: {
        lines: { include: { planComptable: true, auxiliary: true, cedante: true, reassureur: true }, orderBy: { ordre: 'asc' } },
        affaire: { select: { numero: true } },
      },
    });
    if (!entry) throw new NotFoundException('Écriture introuvable');
    return entry;
  }

  /**
   * Validation = one transaction: row lock -> exact balance check -> open-period check -> conditional
   * BROUILLON->VALIDE update -> audit. A second concurrent request fails on the conditional update.
   */
  async validate(id: string, dto: ValidateEntryDto, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ statut: string }>>`
        SELECT "statut" FROM "JournalEntry" WHERE "id" = ${id} FOR UPDATE`;
      if (!locked.length) throw new NotFoundException('Écriture introuvable');
      if (locked[0].statut === JournalEntryStatut.VALIDE) throw new BadRequestException('Écriture déjà validée');

      const entry = await tx.journalEntry.findUniqueOrThrow({ where: { id }, include: { lines: true } });
      const totals = assertJournalBalanced(entry.lines);

      const periodId = await this.fiscalPeriod.lockOpenPeriod(tx, entry.dateEcriture);

      const claimed = await tx.journalEntry.updateMany({
        where: { id, statut: JournalEntryStatut.BROUILLON },
        data: {
          statut: JournalEntryStatut.VALIDE,
          validatedAt: new Date(),
          validatedByUserId: userId,
          fiscalPeriodId: periodId,
          pieceComptable: dto.pieceComptable,
          codeJournal: dto.codeJournal,
        },
      });
      if (claimed.count !== 1) throw new ConflictException('Écriture modifiée par une autre opération — réessayez');

      await tx.auditLog.create({
        data: {
          userId, action: 'JOURNAL_ENTRY_VALIDATED', entityType: 'JournalEntry', entityId: id,
          before: { statut: 'BROUILLON' },
          after: {
            statut: 'VALIDE', numero: entry.numero, fiscalPeriodId: periodId,
            totalDebit: millimesToString(totals.debit), totalCredit: millimesToString(totals.credit),
            ...(dto.note ? { note: dto.note } : {}),
          },
        },
      });
      return tx.journalEntry.findUniqueOrThrow({ where: { id } });
    });
  }

  async delete(id: string, userId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ statut: string; exportedAt: Date | null; numero: string; type: string }>>`
        SELECT "statut", "exportedAt", "numero", "type" FROM "JournalEntry" WHERE "id" = ${id} FOR UPDATE`;
      if (!locked.length) throw new NotFoundException('Écriture introuvable');
      if (locked[0].statut === JournalEntryStatut.VALIDE) throw new BadRequestException('Impossible de supprimer une écriture validée');
      if (locked[0].exportedAt) throw new BadRequestException('Impossible de supprimer une écriture déjà exportée');
      // Deleting the reversal of a bordereau replacement would leave the original AND its replacement booked.
      if (locked[0].type === 'EXTOURNE') {
        throw new BadRequestException('Une écriture d\'extourne ne peut pas être supprimée : validez-la avec l\'écriture de remplacement');
      }
      await tx.journalLine.deleteMany({ where: { journalEntryId: id } });
      const deleted = await tx.journalEntry.delete({ where: { id } });
      await tx.auditLog.create({
        data: { userId, action: 'JOURNAL_ENTRY_DELETED', entityType: 'JournalEntry', entityId: id, before: { numero: locked[0].numero, statut: locked[0].statut } },
      });
      return deleted;
    });
  }

  /**
   * General ledger. Validated entries only by default (same population as the trial balance);
   * drafts are an explicit preview. Filtered on the accounting date, not on createdAt.
   */
  async getLedger(filters: { compte?: string; cedanteId?: string; reassureurId?: string; year?: number; includeDrafts?: boolean }) {
    const { compte, cedanteId, reassureurId, year, includeDrafts } = filters;
    const where: any = {
      journalEntry: {
        ...(includeDrafts ? {} : { statut: JournalEntryStatut.VALIDE }),
        ...(year ? { dateEcriture: { gte: new Date(Date.UTC(year, 0, 1)), lte: new Date(Date.UTC(year, 11, 31)) } } : {}),
      },
    };
    if (compte) where.planComptable = { compte: { startsWith: compte } };
    if (cedanteId) where.cedanteId = cedanteId;
    if (reassureurId) where.reassureurId = reassureurId;

    const lines = await this.prisma.journalLine.findMany({
      where,
      include: {
        planComptable: true,
        journalEntry: { select: { numero: true, statut: true, type: true, description: true, codeJournal: true, pieceComptable: true, createdAt: true, dateEcriture: true } },
        cedante: { select: { code: true, raisonSociale: true } },
        reassureur: { select: { code: true, raisonSociale: true } },
      },
      orderBy: [{ journalEntry: { dateEcriture: 'desc' } }, { journalEntry: { createdAt: 'desc' } }, { ordre: 'asc' }],
    });

    const debit = sumDecimals(lines.map((l) => l.debit));
    const credit = sumDecimals(lines.map((l) => l.credit));
    return { lines, includeDrafts: Boolean(includeDrafts), totalDebit: millimesToString(debit), totalCredit: millimesToString(credit), solde: millimesToString(debit - credit) };
  }

  async getTrialBalance(year?: number, mois?: number) {
    const targetYear = year ?? this.fiscalPeriod.today().getUTCFullYear();
    const from = new Date(Date.UTC(targetYear, mois ? mois - 1 : 0, 1));
    const to = mois ? new Date(Date.UTC(targetYear, mois, 0)) : new Date(Date.UTC(targetYear, 11, 31));

    const lines = await this.prisma.journalLine.findMany({
      where: { journalEntry: { statut: JournalEntryStatut.VALIDE, dateEcriture: { gte: from, lte: to } } },
      include: { planComptable: true },
    });

    const grouped = new Map<string, { compte: string; libelle: string; debit: bigint; credit: bigint }>();
    for (const l of lines) {
      const key = l.planComptable.compte;
      if (!grouped.has(key)) grouped.set(key, { compte: key, libelle: l.planComptable.libelle, debit: 0n, credit: 0n });
      const g = grouped.get(key)!;
      g.debit += toMillimes(l.debit);
      g.credit += toMillimes(l.credit);
    }
    return Array.from(grouped.values())
      .map((g) => ({ compte: g.compte, libelle: g.libelle, debit: millimesToString(g.debit), credit: millimesToString(g.credit), solde: millimesToString(g.debit - g.credit) }))
      .sort((a, b) => a.compte.localeCompare(b.compte));
  }

  async getProfitLoss(year?: number) {
    const balance = await this.getTrialBalance(year);
    const charges = balance.filter((b) => b.compte.startsWith('6'));
    const produits = balance.filter((b) => b.compte.startsWith('7'));
    const totalCharges = charges.reduce((s, c) => s + toMillimes(c.debit) - toMillimes(c.credit), 0n);
    const totalProduits = produits.reduce((s, p) => s + toMillimes(p.credit) - toMillimes(p.debit), 0n);
    return {
      year: year ?? this.fiscalPeriod.today().getUTCFullYear(), charges, produits,
      totalCharges: millimesToString(totalCharges), totalProduits: millimesToString(totalProduits),
      resultatNet: millimesToString(totalProduits - totalCharges),
    };
  }

  /**
   * Ad-hoc download of validated entries. Filtered on the accounting date (inclusive calendar days).
   * TXT = semicolon text. EXCEL = same columns with a UTF-8 BOM so Excel opens it directly
   * (a true .xlsx writer is not part of this module; the external accounting format is still OPEN with ARS).
   */
  async exportEntries(dto: ExportEntriesDto) {
    const where: any = { statut: JournalEntryStatut.VALIDE };
    if (dto.dateFrom || dto.dateTo) {
      where.dateEcriture = {};
      if (dto.dateFrom) where.dateEcriture.gte = toCalendarDay(dto.dateFrom);
      if (dto.dateTo) where.dateEcriture.lte = toCalendarDay(dto.dateTo);
      if (dto.dateFrom && dto.dateTo && toCalendarDay(dto.dateFrom) > toCalendarDay(dto.dateTo)) {
        throw new BadRequestException('dateFrom doit être antérieure ou égale à dateTo');
      }
    }
    if (dto.codeJournal) where.codeJournal = dto.codeJournal;
    if (dto.entryIds?.length) where.id = { in: dto.entryIds };

    const entries = await this.prisma.journalEntry.findMany({
      where, include: { lines: { include: { planComptable: true }, orderBy: { ordre: 'asc' } } },
      orderBy: [{ dateEcriture: 'asc' }, { createdAt: 'asc' }],
    });

    const rows: string[] = [serializeCsvRow(['JournalCode', 'PieceNumero', 'Date', 'Compte', 'Libelle', 'Debit', 'Credit', 'Devise'], ';')];
    for (const e of entries) {
      for (const l of e.lines) {
        rows.push(serializeCsvRow([
          e.codeJournal ?? '', e.pieceComptable ?? e.numero, e.dateEcriture.toISOString().split('T')[0],
          l.planComptable.compte, l.libelle ?? '',
          millimesToString(toMillimes(l.debit)), millimesToString(toMillimes(l.credit)), e.currency,
        ], ';'));
      }
    }
    const body = rows.join('\r\n');
    const isExcel = dto.format === 'EXCEL';
    return { format: dto.format, content: isExcel ? `\uFEFF${body}` : body, count: entries.length, mimeType: isExcel ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8' };
  }
}