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
   * Monthly period containing `date` (UTC calendar day). Created when missing. `isClosed` is true when the
   * month OR the whole-year row (mois = null) is closed, so a closed year cannot receive entries.
   */
  async getPeriodForDate(date: Date, db: Db = this.prisma): Promise<PeriodRef> {
    const annee = date.getUTCFullYear();
    const mois = date.getUTCMonth() + 1;
    let period = await db.fiscalPeriod.findFirst({ where: { annee, mois } });
    if (!period) {
      try {
        period = await db.fiscalPeriod.create({
          data: {
            annee, mois,
            dateDebut: new Date(Date.UTC(annee, mois - 1, 1)),
            dateFin: new Date(Date.UTC(annee, mois, 0, 23, 59, 59, 999)),
          },
        });
      } catch (e) {
        if ((e as { code?: string }).code !== 'P2002') throw e;
        period = await db.fiscalPeriod.findFirstOrThrow({ where: { annee, mois } });
      }
    }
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

  private async findByDto(dto: ClosePeriodDto, db: Db) {
    const period = await db.fiscalPeriod.findFirst({ where: { annee: dto.annee, mois: dto.mois ?? null } });
    if (!period) throw new NotFoundException('Période introuvable');
    return period;
  }

  /**
   * Close = lock the period row, then count drafts. Entry generators take FOR SHARE on the same row
   * (see AccountingEngineService.lockOpenPeriod), so a draft cannot slip in between the count and the close.
   */
  async close(dto: ClosePeriodDto, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const period = await this.findByDto(dto, tx);
      await tx.$queryRaw`SELECT "id" FROM "FiscalPeriod" WHERE "id" = ${period.id} FOR UPDATE`;
      const fresh = await tx.fiscalPeriod.findUniqueOrThrow({ where: { id: period.id } });
      if (fresh.isClosed) throw new BadRequestException('Période déjà clôturée');

      const unvalidated = await tx.journalEntry.count({
        where: {
          statut: 'BROUILLON',
          fiscalPeriod: fresh.mois === null ? { annee: fresh.annee } : { id: fresh.id },
        },
      });
      if (unvalidated > 0) {
        throw new BadRequestException(`${unvalidated} écriture(s) en brouillon doivent être validées avant clôture`);
      }

      const updated = await tx.fiscalPeriod.update({
        where: { id: fresh.id },
        data: { isClosed: true, closedAt: new Date(), closedByUserId: userId },
      });
      await tx.auditLog.create({
        data: {
          userId, action: 'FISCAL_PERIOD_CLOSED', entityType: 'FiscalPeriod', entityId: fresh.id,
          before: { isClosed: false }, after: { isClosed: true, annee: fresh.annee, mois: fresh.mois },
        },
      });
      return updated;
    });
  }

  async reopen(dto: ClosePeriodDto, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      const period = await this.findByDto(dto, tx);
      await tx.$queryRaw`SELECT "id" FROM "FiscalPeriod" WHERE "id" = ${period.id} FOR UPDATE`;
      const fresh = await tx.fiscalPeriod.findUniqueOrThrow({ where: { id: period.id } });
      if (!fresh.isClosed) throw new BadRequestException('Période déjà ouverte');
      const updated = await tx.fiscalPeriod.update({
        where: { id: fresh.id },
        data: { isClosed: false, closedAt: null, closedByUserId: null },
      });
      await tx.auditLog.create({
        data: {
          userId, action: 'FISCAL_PERIOD_REOPENED', entityType: 'FiscalPeriod', entityId: fresh.id,
          before: { isClosed: true }, after: { isClosed: false, annee: fresh.annee, mois: fresh.mois },
        },
      });
      return updated;
    });
  }

  async initYear(annee: number) {
    const existing = await this.prisma.fiscalPeriod.count({ where: { annee } });
    if (existing > 0) throw new ConflictException(`Périodes ${annee} déjà initialisées`);
    const periods = Array.from({ length: 12 }, (_, i) => ({
      annee,
      mois: i + 1,
      dateDebut: new Date(Date.UTC(annee, i, 1)),
      dateFin: new Date(Date.UTC(annee, i + 1, 0, 23, 59, 59, 999)),
    }));
    await this.prisma.fiscalPeriod.createMany({ data: periods, skipDuplicates: true });
    return { created: 12, annee };
  }
}