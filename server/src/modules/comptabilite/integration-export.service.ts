import { Injectable, Logger, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';
import { GenerateExportDto } from './dto/generate-export.dto';
import { toCalendarDay } from './journal-integrity.util';
import { millimesToString, toMillimes } from '../../utils/money.util';
import { serializeCsvRow } from './csv.util';
import * as XLSX from 'xlsx';

interface ExportLine {
  journalCode: string;
  pieceNumero: string;
  dateEcriture: Date;
  compte: string;
  compteAuxiliaire?: string;
  libelle: string;
  debit: string; // exact, 3 decimals
  credit: string;
  devise: string;
}

/**
 * IntegrationExportService — builds the "fichier d'intégration" that hands
 * off validated journal entries to ARS's external accounting system.
 *
 * Design note: this is deliberately separate from
 * ComptabiliteService.exportEntries() (the simple, stateless CSV download
 * used by the Grand Livre / ad-hoc reporting screens). This service is for
 * the REAL handoff to accounting: it only ever exports VALIDE entries that
 * have never been exported before, records exactly what was sent as an
 * immutable ExportBatch, and marks those entries as exported so a second
 * run of the same export doesn't resend them. If ARS needs to re-download
 * a specific past batch (e.g. the accountant lost the file), that's
 * getBatch()/reexportBatch() below — replaying the ORIGINAL stored content,
 * not regenerating from current (possibly since-changed) data.
 *
 * Formats: SAGE by default, CSV_GENERIC, and a real XLSX workbook. Monetary
 * workbook cells are serialized as exact decimal strings, not floating-point numbers.
 * The SAGE column layout below (JournalCode;NumeroPiece;DateEcriture;
 * CompteGeneral;CompteAuxiliaire;Libelle;Debit;Credit;Devise) matches
 * SAGE's standard "import d'écritures" delimited-text format — if ARS's
 * actual SAGE tenant expects a different column order or a fixed-width
 * layout instead, that's a one-line change to formatSageLine() below,
 * everything else (batching, idempotency, audit) is format-independent.
 */
@Injectable()
export class IntegrationExportService {
  private readonly logger = new Logger(IntegrationExportService.name);

  constructor(
    private prisma: PrismaService,
    private sequence: SequenceService,
  ) {}

  async generate(dto: GenerateExportDto, userId?: string) {
    const format = dto.format ?? 'SAGE';

    const where: any = {
      statut: 'VALIDE',
      exportedAt: null, // idempotency: never re-export an already-exported entry
    };
    if (dto.dateFrom || dto.dateTo) {
      // Accounting date (DATE column), inclusive calendar days: no end-of-day / timezone boundary problem.
      const from = dto.dateFrom ? toCalendarDay(dto.dateFrom) : undefined;
      const to = dto.dateTo ? toCalendarDay(dto.dateTo) : undefined;
      if (from && to && from > to) throw new BadRequestException('dateFrom doit être antérieure ou égale à dateTo');
      where.dateEcriture = {};
      if (from) where.dateEcriture.gte = from;
      if (to) where.dateEcriture.lte = to;
    }
    if (dto.codeJournal) where.codeJournal = dto.codeJournal;

    const entries = await this.prisma.journalEntry.findMany({
      where,
      include: { lines: { include: { planComptable: true, auxiliary: true }, orderBy: { ordre: 'asc' } } },
      orderBy: [{ dateEcriture: 'asc' }, { createdAt: 'asc' }],
    });

    if (entries.length === 0) {
      throw new BadRequestException('Aucune écriture validée à exporter (soit aucune écriture ne correspond aux filtres, soit tout a déjà été exporté).');
    }

    const exportLines: ExportLine[] = [];
    for (const entry of entries) {
      for (const line of entry.lines) {
        exportLines.push({
          journalCode: entry.codeJournal ?? this.inferJournalCode(entry.type),
          pieceNumero: entry.pieceComptable ?? entry.numero,
          dateEcriture: entry.dateEcriture,
          compte: line.planComptable.compte,
          compteAuxiliaire: line.auxiliary?.code,
          libelle: (line.libelle ?? entry.description ?? '').slice(0, 60), // SAGE libellé field is conventionally capped
          debit: millimesToString(toMillimes(line.debit)),
          credit: millimesToString(toMillimes(line.credit)),
          devise: entry.currency,
        });
      }
    }

    const content = format === 'SAGE'
      ? this.formatSage(exportLines)
      : format === 'EXCEL'
        ? this.formatExcel(exportLines)
        : this.formatCsvGeneric(exportLines);
    const reference = await this.sequence.next('EXPORT_BATCH');
    const exportedAt = new Date();

    const batch = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.journalEntry.updateMany({
        where: {
          id: { in: entries.map((entry) => entry.id) },
          statut: 'VALIDE',
          exportedAt: null,
          exportBatchId: null,
        },
        data: { exportedAt },
      });
      if (claimed.count !== entries.length) {
        throw new ConflictException(
          'Certaines écritures ont déjà été exportées par une autre opération. Relancez l’export.',
        );
      }

      const created = await tx.exportBatch.create({
        data: {
          reference,
          format,
          dateFrom: dto.dateFrom ? new Date(dto.dateFrom) : undefined,
          dateTo: dto.dateTo ? new Date(dto.dateTo) : undefined,
          codeJournal: dto.codeJournal,
          entryCount: entries.length,
          content,
          exportedByUserId: userId,
        },
      });

      const linked = await tx.journalEntry.updateMany({
        where: {
          id: { in: entries.map((entry) => entry.id) },
          statut: 'VALIDE',
          exportedAt,
          exportBatchId: null,
        },
        data: { exportBatchId: created.id },
      });
      if (linked.count !== entries.length) {
        throw new ConflictException(
          'Impossible de rattacher toutes les écritures au lot d’export. L’opération a été annulée.',
        );
      }

      if (userId) {
        await tx.auditLog.create({
          data: {
            userId, action: 'EXPORT_BATCH_GENERATED', entityType: 'ExportBatch', entityId: created.id,
            after: { reference: created.reference, format, entryCount: created.entryCount },
          },
        });
      }
      return created;
    });

    this.logger.log(`Export batch ${reference} generated: ${entries.length} entries, format ${format}`);
    return batch;
  }

  async listBatches(page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      this.prisma.exportBatch.findMany({
        select: {
          id: true,
          reference: true,
          format: true,
          dateFrom: true,
          dateTo: true,
          codeJournal: true,
          entryCount: true,
          exportedByUserId: true,
          exportedByUser: { select: { prenom: true, nom: true } },
          createdAt: true,
        },
        skip, take: limit, orderBy: { createdAt: 'desc' },
      }),
      this.prisma.exportBatch.count(),
    ]);
    return { data, total, page, limit };
  }

  async getBatch(id: string) {
    const batch = await this.prisma.exportBatch.findUnique({ where: { id } });
    if (!batch) throw new NotFoundException('Lot d\'export introuvable');
    return batch;
  }

  /** Re-download the exact content of a past batch — not a regeneration. */
  async reexportBatch(id: string) {
    return this.getBatch(id);
  }

  /**
   * Admin-only escape hatch: unmark entries from a batch as exported, e.g.
   * if the batch failed to import into SAGE and needs to be regenerated
   * with fresh data instead of just re-downloaded verbatim. Does NOT
   * delete the batch record itself (audit trail stays intact) — just frees
   * the entries to be picked up by the next generate() call.
   */
  async voidBatch(id: string, userId: string) {
    const batch = await this.getBatch(id);
    // One transaction: entries are released only if the audit record is written with them.
    const freed = await this.prisma.$transaction(async (tx) => {
      const released = await tx.journalEntry.updateMany({
        where: { exportBatchId: id },
        data: { exportBatchId: null, exportedAt: null },
      });
      await tx.auditLog.create({
        data: { userId, action: 'EXPORT_BATCH_VOIDED', entityType: 'ExportBatch', entityId: id, before: { reference: batch.reference, entryCount: batch.entryCount }, after: { entriesFreed: released.count } },
      });
      return released.count;
    });
    return { voided: true, entriesFreed: freed };
  }

  // ── Formatters ───────────────────────────────────────────────────

  private formatSage(lines: ExportLine[]): string {
    const header = 'JournalCode;NumeroPiece;DateEcriture;CompteGeneral;CompteAuxiliaire;Libelle;Debit;Credit;Devise';
    const rows = lines.map((l) => serializeCsvRow([
      l.journalCode,
      l.pieceNumero,
      this.formatDateSage(l.dateEcriture),
      l.compte,
      l.compteAuxiliaire ?? '',
      l.libelle,
      l.debit,
      l.credit,
      l.devise,
    ], ';'));
    return [header, ...rows].join('\r\n'); // SAGE import expects CRLF line endings
  }

  private formatCsvGeneric(lines: ExportLine[]): string {
    const header = 'Journal;Piece;Date;Compte;Auxiliaire;Libelle;Debit;Credit;Devise';
    const rows = lines.map((l) => serializeCsvRow([
      l.journalCode, l.pieceNumero, l.dateEcriture.toISOString().split('T')[0],
      l.compte, l.compteAuxiliaire ?? '', l.libelle,
      l.debit, l.credit, l.devise,
    ], ';'));
    return [header, ...rows].join('\n');
  }

  private formatExcel(lines: ExportLine[]): string {
    const rows = [
      ['Journal', 'Pièce', 'Date comptable', 'Compte général', 'Compte auxiliaire', 'Libellé', 'Débit TND', 'Crédit TND', 'Devise'],
      ...lines.map((line) => [
        line.journalCode,
        line.pieceNumero,
        line.dateEcriture.toISOString().split('T')[0],
        line.compte,
        line.compteAuxiliaire ?? '',
        line.libelle,
        line.debit,
        line.credit,
        line.devise,
      ]),
    ];
    const worksheet = XLSX.utils.aoa_to_sheet(rows);
    worksheet['!cols'] = [
      { wch: 12 }, { wch: 20 }, { wch: 16 }, { wch: 18 }, { wch: 20 },
      { wch: 60 }, { wch: 18 }, { wch: 18 }, { wch: 10 },
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Écritures');
    return XLSX.write(workbook, { bookType: 'xlsx', type: 'base64' });
  }

  private formatDateSage(d: Date): string {
    // SAGE's standard import date format is DDMMYYYY.
    // dateEcriture is a DATE (UTC midnight): UTC getters avoid the local-timezone day shift.
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    return `${dd}${mm}${d.getUTCFullYear()}`;
  }

  /**
   * Fallback journal code when none was set at validation. One code per ENTRY: inferring it per line split one
   * balanced entry across several journals, each of them unbalanced for the receiving software.
   */
  private inferJournalCode(type: string): string {
    if (type === 'PASSATION_CA_FACULTATIVE' || type === 'PASSATION_CA_TRAITE') return 'VTE';
    if (type === 'ENCAISSEMENT_PRIME_CEDEE' || type === 'REGLEMENT_REASSUREUR') return 'BQ';
    return 'OD';
  }
}
