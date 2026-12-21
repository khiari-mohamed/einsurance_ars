import { Injectable, BadRequestException, NotFoundException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ClosePeriodDto } from './dto/close-period.dto';
import { calendarDateInTimeZone } from '../../utils/calendar-date.util';

// PrismaService is structurally a TransactionClient: one type avoids the union-call typing problem of generated delegates.
type Db = Prisma.TransactionClient;
export interface PeriodRef { id: string; isClosed: boolean }

const ACCOUNTING_TZ = 'Africa/Tunis';

@Injectable()
export class FiscalPeriodService {
  constructor(private prisma: PrismaService) {}

  findAll() {
    return this.prisma.fiscalPeriod.findMany({ orderBy: [{ annee: 'desc' }, { mois: 'asc' }] });
  }

  /** Business "today" (Africa/Tunis calendar day, stored as UTC midnight). */
  today(): Date {
    return calendarDateInTimeZone(new Date(), ACCOUNTING_TZ);
  }

  /**
   * Creates the missing whole-year row (mois = null) and monthly row. ON CONFLICT DO NOTHING, so it is safe
   * inside a transaction (a caught P2002 would leave a PostgreSQL transaction aborted).
   * Both rows must exist before they can be locked.
   */
  private async ensureRows(db: Db, annee: number, mois: number | null): Promise<void> {
    const data: Prisma.FiscalPeriodCreateManyInput[] = [
      { annee, mois: null, dateDebut: new Date(Date.UTC(annee, 0, 1)), dateFin: new Date(Date.UTC(annee, 11, 31, 23, 59, 59, 999)) },
    ];
    if (mois !== null) {
      data.push({ annee, mois, dateDebut: new Date(Date.UTC(annee, mois - 1, 1)), dateFin: new Date(Date.UTC(annee, mois, 0, 23, 59, 59, 999)) });
    }
    await db.fiscalPeriod.createMany({ data, skipDuplicates: true });
  }

  /**
   * LOCK CONTRACT (every path that writes into or closes a period): whole-year row first, then the month.
   *   posting / validation : year FOR SHARE,  month FOR SHARE
   *   month close / reopen : year FOR SHARE,  month FOR UPDATE
   *   year close / reopen  : year FOR UPDATE
   * A year close therefore waits for every in-flight posting of that year, and blocks new ones until it commits.
   * isClosed is read from the locked rows, never from an earlier unlocked read.
   */
  private async lockRows(tx: Db, annee: number, mois: number | null, mode: 'POST' | 'CHANGE') {
    const yearRows = mode === 'CHANGE' && mois === null
      ? await tx.$queryRaw<Array<{ id: string; isClosed: boolean }>>`
          SELECT "id", "isClosed" FROM "FiscalPeriod" WHERE "annee" = ${annee} AND "mois" IS NULL FOR UPDATE`
      : await tx.$queryRaw<Array<{ id: string; isClosed: boolean }>>`
          SELECT "id", "isClosed" FROM "FiscalPeriod" WHERE "annee" = ${annee} AND "mois" IS NULL FOR SHARE`;
    if (!yearRows.length) throw new NotFoundException(`Exercice ${annee} introuvable`);
    if (mois === null) return { year: yearRows[0], month: null };
    const monthRows = mode === 'CHANGE'
      ? await tx.$queryRaw<Array<{ id: string; isClosed: boolean }>>`
          SELECT "id", "isClosed" FROM "FiscalPeriod" WHERE "annee" = ${annee} AND "mois" = ${mois} FOR UPDATE`
      : await tx.$queryRaw<Array<{ id: string; isClosed: boolean }>>`
          SELECT "id", "isClosed" FROM "FiscalPeriod" WHERE "annee" = ${annee} AND "mois" = ${mois} FOR SHARE`;
    if (!monthRows.length) throw new NotFoundException(`Période ${mois}/${annee} introuvable`);
    return { year: yearRows[0], month: monthRows[0] };
  }

  /**
   * Must be called INSIDE the transaction that writes or validates a journal entry. Locks the year and month of
   * `date` until commit, refuses a closed one, and returns the monthly period id to store on the entry.
   */
  async lockOpenPeriod(tx: Db, date: Date): Promise<string> {
    const annee = date.getUTCFullYear();
    const mois = date.getUTCMonth() + 1;
    await this.ensureRows(tx, annee, mois);
    const { year, month } = await this.lockRows(tx, annee, mois, 'POST');
    if (year.isClosed || month!.isClosed) {
      throw new ConflictException('La période comptable est clôturée : rouvrez-la avant de générer ou valider cette écriture');
    }
    return month!.id;
  }

  /**
   * Monthly period containing `date` (UTC calendar day). Created when missing. `isClosed` is true when the
   * month OR the whole year is closed. Informative only: writers must use lockOpenPeriod().
   */
  async getPeriodForDate(date: Date, db: Db = this.prisma): Promise<PeriodRef> {
    const annee = date.getUTCFullYear();
    const mois = date.getUTCMonth() + 1;
    await this.ensureRows(db, annee, mois);
    const period = await db.fiscalPeriod.findFirstOrThrow({ where: { annee, mois } });
    const yearRow = await db.fiscalPeriod.findFirst({ where: { annee, mois: null } });
    return { id: period.id, isClosed: period.isClosed || Boolean(yearRow?.isClosed) };
  }

  getOrCreateCurrent(): Promise<PeriodRef> {
    return this.getPeriodForDate(this.today());
  }

  async getCurrent() {
    const period = await this.getOrCreateCurrent();
    return this.prisma.fiscalPeriod.findUniqueOrThrow({ where: { id: period.id } });
  }

  async close(dto: ClosePeriodDto, userId: string) {
    const mois = dto.mois ?? null;
    return this.prisma.$transaction(async (tx) => {
      await this.ensureRows(tx, dto.annee, mois);
      const locked = await this.lockRows(tx, dto.annee, mois, 'CHANGE');
      const target = locked.month ?? locked.year;
      if (target.isClosed) throw new BadRequestException('Période déjà clôturée');

      // Counted AFTER the lock: every posting that was in flight has committed, no new one can start.
      // Matched on the accounting date so a draft without fiscalPeriodId cannot be missed.
      const from = new Date(Date.UTC(dto.annee, mois === null ? 0 : mois - 1, 1));
      const to = mois === null ? new Date(Date.UTC(dto.annee, 11, 31)) : new Date(Date.UTC(dto.annee, mois, 0));
      const unvalidated = await tx.journalEntry.count({
        where: { statut: 'BROUILLON', OR: [{ dateEcriture: { gte: from, lte: to } }, { fiscalPeriodId: target.id }] },
      });
      if (unvalidated > 0) {
        throw new BadRequestException(`${unvalidated} écriture(s) en brouillon doivent être validées avant clôture`);
      }

      const updated = await tx.fiscalPeriod.update({
        where: { id: target.id },
        data: { isClosed: true, closedAt: new Date(), closedByUserId: userId },
      });
      await tx.auditLog.create({
        data: {
          userId, action: 'FISCAL_PERIOD_CLOSED', entityType: 'FiscalPeriod', entityId: target.id,
          before: { isClosed: false }, after: { isClosed: true, annee: dto.annee, mois },
        },
      });
      return updated;
    });
  }

  async reopen(dto: ClosePeriodDto, userId: string) {
    const mois = dto.mois ?? null;
    return this.prisma.$transaction(async (tx) => {
      const locked = await this.lockRows(tx, dto.annee, mois, 'CHANGE');
      const target = locked.month ?? locked.year;
      if (!target.isClosed) throw new BadRequestException('Période déjà ouverte');
      const updated = await tx.fiscalPeriod.update({
        where: { id: target.id },
        data: { isClosed: false, closedAt: null, closedByUserId: null },
      });
      await tx.auditLog.create({
        data: {
          userId, action: 'FISCAL_PERIOD_REOPENED', entityType: 'FiscalPeriod', entityId: target.id,
          before: { isClosed: true }, after: { isClosed: false, annee: dto.annee, mois },
        },
      });
      return updated;
    });
  }

  /** Creates the whole-year row and the 12 months that are still missing (some may exist from earlier postings). */
  async initYear(annee: number) {
    if (!Number.isInteger(annee) || annee < 2000 || annee > 2100) throw new BadRequestException('Année invalide');
    const periods: Prisma.FiscalPeriodCreateManyInput[] = [
      { annee, mois: null, dateDebut: new Date(Date.UTC(annee, 0, 1)), dateFin: new Date(Date.UTC(annee, 11, 31, 23, 59, 59, 999)) },
      ...Array.from({ length: 12 }, (_, i) => ({
        annee, mois: i + 1,
        dateDebut: new Date(Date.UTC(annee, i, 1)),
        dateFin: new Date(Date.UTC(annee, i + 1, 0, 23, 59, 59, 999)),
      })),
    ];
    const { count } = await this.prisma.fiscalPeriod.createMany({ data: periods, skipDuplicates: true });
    if (count === 0) throw new ConflictException(`Périodes ${annee} déjà initialisées`);
    return { created: count, annee };
  }
}