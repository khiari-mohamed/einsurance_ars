import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ExchangeRatesService } from './exchange-rates.service';

export interface BctRate {
  currencyCode: string;
  taux: number;
  uniteCotation: number;
}

function parseBctNumber(value: unknown): number {
  return Number(String(value ?? '').replace(',', '.').trim());
}

function normalizeRate(quotedRate: number, uniteCotation: number): number {
  return Number((quotedRate / uniteCotation).toFixed(12));
}

export function extractBctRates(body: string): BctRate[] {
  try {
    const json = JSON.parse(body);
    const source = Array.isArray(json) ? json : json.rates ?? json.data ?? [];
    if (Array.isArray(source)) {
      return source.map((rate: any) => {
        const currencyCode = String(rate.currencyCode ?? rate.code ?? rate.currency ?? '').toUpperCase();
        const uniteCotation = parseBctNumber(rate.uniteCotation ?? rate.unit ?? rate.unite ?? 1);
        const quotedRate = parseBctNumber(rate.taux ?? rate.rate ?? rate.value);
        return {
          currencyCode,
          taux: normalizeRate(quotedRate, uniteCotation),
          uniteCotation,
        };
      }).filter((rate) =>
        /^[A-Z]{3}$/.test(rate.currencyCode) &&
        Number.isInteger(rate.uniteCotation) &&
        rate.uniteCotation > 0 &&
        Number.isFinite(rate.taux) &&
        rate.taux > 0,
      );
    }
  } catch {
    // The default BCT source is an HTML page, not JSON.
  }

  const html = body.replace(/\s+/g, ' ');
  const heading = /Cours\s+Moyens\s+des\s+Devises\s+Cot.{1,2}es\s+en\s+dinar\s+tunisien/i;
  const start = html.search(heading);
  if (start < 0) return [];
  const section = html.slice(start);
  const cashHeading = /Cours\s+Moyens\s+en\s+dinar\s+tunisien\s+pour\s+le\s+Change\s+Manuel/i;
  const end = section.search(cashHeading);
  const interbankSection = end < 0 ? section : section.slice(0, end);
  const rows = interbankSection.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
  const rates: BctRate[] = [];

  for (const row of rows) {
    const cells = Array.from(row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi), (match) =>
      match[1].replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ').trim(),
    );
    if (cells.length < 4) continue;

    const currencyCode = cells[1].toUpperCase();
    const uniteCotation = parseBctNumber(cells[2]);
    const quotedRate = parseBctNumber(cells[3]);
    const taux = normalizeRate(quotedRate, uniteCotation);
    if (
      /^[A-Z]{3}$/.test(currencyCode) &&
      Number.isInteger(uniteCotation) &&
      uniteCotation > 0 &&
      Number.isFinite(taux) &&
      taux > 0
    ) {
      rates.push({ currencyCode, taux, uniteCotation });
    }
  }
  return rates;
}

@Injectable()
export class BctSyncService {
  private readonly logger = new Logger(BctSyncService.name);
  constructor(private exchangeRates: ExchangeRatesService) {}

  // The business rule is one synchronization at the beginning of each month.
  @Cron('0 5 1 * *')
  async syncMonthlyRates() {
    try {
      await this.fetchBctRates();
    } catch (error) {
      this.logger.error(`BCT monthly synchronization failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async fetchBctRates(date?: Date) {
    const target = date ?? new Date();
    const url = process.env.BCT_RATES_URL || 'https://www.bct.gov.tn/bct/siteprod/cours.jsp';
    const response = await fetch(url);
    if (!response.ok) {
      throw new ServiceUnavailableException(`Source BCT indisponible (${response.status})`);
    }
    const body = await response.text();
    const rates = extractBctRates(body);
    if (rates.length === 0) {
      throw new ServiceUnavailableException('Aucun taux exploitable retourné par la source BCT');
    }
    const effectiveDate = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), 1));
    const stored = [];
    for (const rate of rates) {
      try {
        const previous = await this.exchangeRates.getLatestRate(rate.currencyCode);
        const change = Math.abs(rate.taux - previous.taux) / previous.taux;
        const previousUsedQuotedUnit =
          rate.uniteCotation > 1 &&
          Math.abs(previous.taux / rate.taux - rate.uniteCotation) / rate.uniteCotation < 0.001;
        if (change > 0.5 && !previousUsedQuotedUnit) {
          throw new ServiceUnavailableException(
            `Variation BCT suspecte pour ${rate.currencyCode}: ${previous.taux} -> ${rate.taux}`,
          );
        }
        if (previousUsedQuotedUnit) {
          this.logger.warn(`Correcting previously unnormalized BCT quote for ${rate.currencyCode}`);
        }
      } catch (error) {
        if (!(error instanceof NotFoundException)) throw error;
      }
      stored.push(await this.exchangeRates.createRate({
        currencyCode: rate.currencyCode,
        taux: rate.taux,
        dateEffet: effectiveDate.toISOString(),
        uniteCotation: rate.uniteCotation,
        source: 'BCT_INTERBANK_AVERAGE',
        isMonthly: true,
      }));
    }
    this.logger.log(`BCT monthly sync stored ${stored.length} rates for ${effectiveDate.toISOString().slice(0, 10)}`);
    return { dateEffet: effectiveDate, count: stored.length, rates: stored };
  }

}