import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class SinistreAnalyticsService {
  constructor(private prisma: PrismaService) {}

  async getKpis(cedanteId?: string, year?: number) {
    const targetYear = year ?? new Date().getFullYear();
    const dateFrom = new Date(Date.UTC(targetYear, 0, 1));
    const dateTo = new Date(Date.UTC(targetYear, 11, 31, 23, 59, 59, 999));

    const where: any = {
      dateSurvenance: { gte: dateFrom, lte: dateTo },
      ...(cedanteId && { affaire: { cedanteId } }),
    };

    const [total, parStatut, reservesByCurrency, sapByCurrency] =
      await Promise.all([
        this.prisma.sinistre.count({ where }),
        this.prisma.sinistre.groupBy({
          by: ["statut"],
          where,
          _count: { id: true },
        }),
        this.prisma.$queryRaw<
          Array<{
            currency: string;
            reserves: Prisma.Decimal;
            partReassureurs: Prisma.Decimal;
          }>
        >`
        SELECT a."currency" AS currency,
               COALESCE(sum(s."reserves"), 0) AS reserves,
               COALESCE(sum(s."partReassureurs"), 0) AS "partReassureurs"
        FROM "Sinistre" s
        JOIN "Affaire" a ON a."id" = s."affaireId"
        WHERE s."dateSurvenance" >= ${dateFrom}
          AND s."dateSurvenance" <= ${dateTo}
          ${cedanteId ? Prisma.sql`AND a."cedanteId" = ${cedanteId}` : Prisma.empty}
        GROUP BY a."currency"
      `,
        this.prisma.$queryRaw<Array<{ currency: string; sap: Prisma.Decimal }>>`
        SELECT a."currency" AS currency,
               COALESCE(sum(sap."sap"), 0) AS sap
        FROM "SinistreSap" sap
        JOIN "Sinistre" s ON s."id" = sap."sinistreId"
        JOIN "Affaire" a ON a."id" = s."affaireId"
        WHERE sap."exercice" = ${targetYear}
          ${cedanteId ? Prisma.sql`AND a."cedanteId" = ${cedanteId}` : Prisma.empty}
        GROUP BY a."currency"
      `,
      ]);

    return {
      totalSinistres: total,
      parStatut: parStatut.reduce(
        (acc, s) => ({ ...acc, [s.statut]: s._count.id }),
        {},
      ),
      reservesByCurrency: Object.fromEntries(
        reservesByCurrency.map((row) => [
          row.currency,
          {
            reserves: Number(row.reserves),
            partReassureurs: Number(row.partReassureurs),
          },
        ]),
      ),
      sapByCurrency: Object.fromEntries(
        sapByCurrency.map((row) => [row.currency, Number(row.sap)]),
      ),
      reservesTotales: reservesByCurrency.reduce(
        (sum, row) => sum + Number(row.reserves),
        0,
      ),
      partReassureursTotale: reservesByCurrency.reduce(
        (sum, row) => sum + Number(row.partReassureurs),
        0,
      ),
      sapTotal: sapByCurrency.reduce((sum, row) => sum + Number(row.sap), 0),
      year: targetYear,
    };
  }

  async getLossRatio(cedanteId?: string, year?: number) {
    const targetYear = year ?? new Date().getFullYear();
    const dateFrom = new Date(Date.UTC(targetYear, 0, 1));
    const dateTo = new Date(Date.UTC(targetYear, 11, 31, 23, 59, 59, 999));

    const totalPrimes = await this.prisma.encaissement.groupBy({
      by: ["currency"],
      where: {
        dateEncaissement: { gte: dateFrom, lte: dateTo },
        partyType: "CEDANTE",
        ...(cedanteId && { affaire: { cedanteId } }),
      },
      _sum: { montant: true },
    });

    const claimAmounts = await this.prisma.$queryRaw<
      Array<{ currency: string; montant: Prisma.Decimal | null }>
    >`
      SELECT a."currency" AS currency,
             COALESCE(sum(s."partReassureurs"), 0) AS montant
      FROM "Sinistre" s
      JOIN "Affaire" a ON a."id" = s."affaireId"
      WHERE s."dateSurvenance" >= ${dateFrom}
        AND s."dateSurvenance" <= ${dateTo}
        ${cedanteId ? Prisma.sql`AND a."cedanteId" = ${cedanteId}` : Prisma.empty}
      GROUP BY a."currency"
    `;

    const primesByCurrency = Object.fromEntries(
      totalPrimes.map((row) => [row.currency, Number(row._sum.montant ?? 0)]),
    );
    const sinistresByCurrency = Object.fromEntries(
      claimAmounts.map((row) => [row.currency, Number(row.montant ?? 0)]),
    );
    const currencies = [
      ...new Set([
        ...Object.keys(primesByCurrency),
        ...Object.keys(sinistresByCurrency),
      ]),
    ];
    const currency = currencies.length === 1 ? currencies[0] : null;
    const primes = currency ? (primesByCurrency[currency] ?? 0) : 0;
    const sinistres = currency ? (sinistresByCurrency[currency] ?? 0) : 0;
    const ratio = currency && primes > 0 ? (sinistres / primes) * 100 : null;

    return {
      primes,
      sinistres,
      lossRatioPct: ratio == null ? null : Math.round(ratio * 100) / 100,
      primesByCurrency,
      sinistresByCurrency,
      currency,
      year: targetYear,
    };
  }

  // ============================================================
  // NEW (Sinistres pass) — real implementations replacing the frontend's
  // hardcoded Promise.resolve({ data: [] }) stubs in sinistres.api.ts.
  // ============================================================

  /** Monthly count + ceded-amount evolution over the trailing N months. */
  async getEvolution(months = 12) {
    const since = new Date();
    since.setMonth(since.getMonth() - months);
    since.setDate(1);
    since.setHours(0, 0, 0, 0);

    const rows = await this.prisma.$queryRaw<
      Array<{
        period: string;
        currency: string;
        count: bigint;
        amount: Prisma.Decimal | null;
      }>
    >`
      SELECT to_char(date_trunc('month', s."dateSurvenance"), 'YYYY-MM') as period,
             a."currency" as currency,
             count(*)::bigint as count,
             COALESCE(sum(s."partReassureurs"), 0) as amount
      FROM "Sinistre" s
      JOIN "Affaire" a ON a."id" = s."affaireId"
      WHERE s."dateSurvenance" >= ${since}
      GROUP BY period, a."currency"
      ORDER BY period ASC, a."currency" ASC
    `;

    return rows.map((r) => ({
      period: r.period,
      currency: r.currency,
      count: Number(r.count),
      amount: Number(r.amount ?? 0),
    }));
  }

  /** Top cedantes by ceded claim amount. */
  async getByCedante(limit = 10) {
    const rows = await this.prisma.$queryRaw<
      Array<{
        cedante: string;
        currency: string;
        count: bigint;
        amount: Prisma.Decimal | null;
      }>
    >`
      SELECT c."raisonSociale" as cedante,
             a."currency" as currency,
             count(s.id)::bigint as count,
             COALESCE(sum(s."partReassureurs"), 0) as amount
      FROM "Sinistre" s
      JOIN "Affaire" a ON a.id = s."affaireId"
      JOIN "Cedante" c ON c.id = a."cedanteId"
      GROUP BY c."raisonSociale", a."currency"
      ORDER BY amount DESC
      LIMIT ${limit}
    `;

    return rows.map((r) => ({
      cedante: r.cedante,
      currency: r.currency,
      count: Number(r.count),
      amount: Number(r.amount ?? 0),
    }));
  }

  /** Distribution by SinistreStatut, with total ceded amount per status. */
  async getByStatus() {
    const rows = await this.prisma.$queryRaw<
      Array<{
        status: string;
        currency: string;
        count: bigint;
        amount: Prisma.Decimal | null;
      }>
    >`
      SELECT s."statut"::text as status,
             a."currency" as currency,
             count(s."id")::bigint as count,
             COALESCE(sum(s."partReassureurs"), 0) as amount
      FROM "Sinistre" s
      JOIN "Affaire" a ON a."id" = s."affaireId"
      GROUP BY s."statut", a."currency"
      ORDER BY s."statut", a."currency"
    `;
    return rows.map((r) => ({
      status: r.status,
      currency: r.currency,
      count: Number(r.count),
      amount: Number(r.amount ?? 0),
    }));
  }

  /**
   * Aging of open claims (excludes CLOS/REJETE) bucketed by days since
   * declaration, using `reserves` as the outstanding-exposure figure —
   * the amount still on the books for an open claim, as opposed to
   * partReassureurs (a settled/ceded figure) or sap (year-end specific).
   */
  async getAging() {
    const open = await this.prisma.sinistre.findMany({
      where: { statut: { notIn: ["CLOS", "REJETE"] } },
      select: {
        dateDeclaration: true,
        reserves: true,
        affaire: { select: { currency: true } },
      },
    });

    const now = Date.now();
    const buckets = {
      "0-30 jours": {
        count: 0,
        amount: 0,
        byCurrency: {} as Record<string, number>,
      },
      "31-60 jours": {
        count: 0,
        amount: 0,
        byCurrency: {} as Record<string, number>,
      },
      "61-90 jours": {
        count: 0,
        amount: 0,
        byCurrency: {} as Record<string, number>,
      },
      "+90 jours": {
        count: 0,
        amount: 0,
        byCurrency: {} as Record<string, number>,
      },
    };

    for (const s of open) {
      const days = Math.floor((now - s.dateDeclaration.getTime()) / 86_400_000);
      const amount = Number(s.reserves ?? 0);
      let bucket: keyof typeof buckets = "0-30 jours";
      if (days > 90) bucket = "+90 jours";
      else if (days > 60) bucket = "61-90 jours";
      else if (days > 30) bucket = "31-60 jours";
      buckets[bucket].count += 1;
      buckets[bucket].amount += amount;
      const currency = s.affaire.currency;
      buckets[bucket].byCurrency[currency] =
        (buckets[bucket].byCurrency[currency] ?? 0) + amount;
    }

    return buckets;
  }
}
