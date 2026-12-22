import { useState } from 'react';
import { isAxiosError } from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, XCircle } from 'lucide-react';
import comptabiliteApi from '@/api/comptabilite.api';
import { formatDate } from '@/lib/currency';
import { useAuthStore } from '@/lib/store';
import { toast } from 'sonner';
import { ExportBatchDownload, ExportBatchSummary, IntegrationExportFormat } from '@/types/comptabilite.types';

function isIntegrationExportFormat(value: string): value is IntegrationExportFormat {
  return value === 'SAGE' || value === 'CSV_GENERIC' || value === 'EXCEL';
}

function decodeBase64(content: string): ArrayBuffer {
  const binary = window.atob(content);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return buffer;
}

function exportFileDetails(format: IntegrationExportFormat): { extension: string; mimeType: string } {
  if (format === 'EXCEL') {
    return {
      extension: 'xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }
  if (format === 'CSV_GENERIC') return { extension: 'csv', mimeType: 'text/csv;charset=utf-8' };
  return { extension: 'txt', mimeType: 'text/plain;charset=utf-8' };
}

function downloadBatch(batch: Pick<ExportBatchDownload, 'content' | 'reference' | 'format'>) {
  const { extension, mimeType } = exportFileDetails(batch.format);
  const blob = batch.format === 'EXCEL'
    ? new Blob([decodeBase64(batch.content)], { type: mimeType })
    : new Blob([batch.content], { type: mimeType });
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `export-${batch.reference}.${extension}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}

function formatExportPeriod(batch: Pick<ExportBatchSummary, 'dateFrom' | 'dateTo'>): string {
  if (batch.dateFrom && batch.dateTo) return `${formatDate(batch.dateFrom)} – ${formatDate(batch.dateTo)}`;
  if (batch.dateFrom) return `À partir du ${formatDate(batch.dateFrom)}`;
  if (batch.dateTo) return `Jusqu'au ${formatDate(batch.dateTo)}`;
  return 'Toutes les dates';
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (!isAxiosError<{ message?: string | string[] }>(error)) return fallback;
  const message = error.response?.data?.message;
  return Array.isArray(message) ? message.join(', ') : message || fallback;
}

export default function Export() {
  const queryClient = useQueryClient();
  const canVoidBatch = useAuthStore((state) => state.user?.role === 'SUPER_ADMIN');
  const [format, setFormat] = useState<IntegrationExportFormat>('SAGE');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [codeJournal, setCodeJournal] = useState('');

  const batchesQuery = useQuery({
    queryKey: ['export-batches'],
    queryFn: async () => (await comptabiliteApi.listExportBatches(1, 20)).data,
  });
  const batches = batchesQuery.data?.data ?? [];

  const generateMutation = useMutation({
    mutationFn: () => comptabiliteApi.generateIntegrationExport({
      format,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      codeJournal: codeJournal || undefined,
    }),
    onSuccess: ({ data }) => {
      downloadBatch(data);
      toast.success(`Lot ${data.reference} — ${data.entryCount} écriture(s) exportée(s)`);
      queryClient.invalidateQueries({ queryKey: ['export-batches'] });
    },
    onError: (error: unknown) => toast.error(getErrorMessage(error, "Erreur lors de l'export")),
  });

  const redownloadMutation = useMutation({
    mutationFn: (id: string) => comptabiliteApi.getExportBatch(id),
    onSuccess: ({ data }) => downloadBatch(data),
    onError: (error: unknown) => toast.error(getErrorMessage(error, 'Impossible de retélécharger ce lot')),
  });

  const voidMutation = useMutation({
    mutationFn: (id: string) => comptabiliteApi.voidExportBatch(id),
    onSuccess: () => {
      toast.success('Lot annulé — écritures libérées pour un nouvel export');
      queryClient.invalidateQueries({ queryKey: ['export-batches'] });
    },
    onError: (error: unknown) => toast.error(getErrorMessage(error, "Impossible d'annuler le lot")),
  });

  return (
    <div className="p-6 max-w-6xl">
      <h1 className="text-2xl font-bold mb-1">Fichier d'Intégration</h1>
      <p className="text-sm text-muted-foreground mb-6">
        Exporte les écritures validées non encore transmises. Une fois exportée, une écriture n'est plus reproposée
        dans un export ultérieur. Un lot annulé reste conservé dans l'historique d'audit.
      </p>

      <div className="bg-card rounded-[var(--radius)] border border-border p-4 space-y-3 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label htmlFor="integration-export-format" className="text-sm font-medium">Format</label>
            <select
              id="integration-export-format"
              value={format}
              onChange={(event) => {
                if (isIntegrationExportFormat(event.target.value)) setFormat(event.target.value);
              }}
              className="w-full border rounded-2xl px-3 py-2 text-sm"
            >
              <option value="SAGE">SAGE (TXT)</option>
              <option value="CSV_GENERIC">CSV générique</option>
              <option value="EXCEL">Classeur Excel (.xlsx)</option>
            </select>
          </div>
          <div>
            <label htmlFor="integration-export-journal" className="text-sm font-medium">Code journal (optionnel)</label>
            <input
              id="integration-export-journal"
              value={codeJournal}
              onChange={(event) => setCodeJournal(event.target.value)}
              className="w-full border rounded-2xl px-3 py-2 text-sm"
              placeholder="ex: ACH, VTE"
            />
          </div>
          <div>
            <label htmlFor="integration-export-date-from" className="text-sm font-medium">Date début</label>
            <input
              id="integration-export-date-from"
              type="date"
              value={dateFrom}
              onChange={(event) => setDateFrom(event.target.value)}
              className="w-full border rounded-2xl px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="integration-export-date-to" className="text-sm font-medium">Date fin</label>
            <input
              id="integration-export-date-to"
              type="date"
              value={dateTo}
              onChange={(event) => setDateTo(event.target.value)}
              className="w-full border rounded-2xl px-3 py-2 text-sm"
            />
          </div>
        </div>
        {dateFrom && dateTo && dateFrom > dateTo && (
          <p role="alert" className="text-sm text-red-600">La date de début doit précéder ou égaler la date de fin.</p>
        )}
        <button
          onClick={() => generateMutation.mutate()}
          disabled={generateMutation.isPending || Boolean(dateFrom && dateTo && dateFrom > dateTo)}
          className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-full text-sm hover:bg-primary/90 disabled:opacity-50"
        >
          <Download size={16} /> {generateMutation.isPending ? 'Génération...' : 'Générer et Télécharger'}
        </button>
      </div>

      <h2 className="font-semibold mb-2">Historique des exports</h2>
      <div className="bg-card rounded-[var(--radius)] border border-border overflow-x-auto">
        <table className="w-full min-w-[850px] text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-3 py-2 text-left">Référence</th>
              <th className="px-3 py-2 text-left">Format</th>
              <th className="px-3 py-2 text-left">Période exportée</th>
              <th className="px-3 py-2 text-left">Écritures</th>
              <th className="px-3 py-2 text-left">Généré le</th>
              <th className="px-3 py-2 text-left">Utilisateur</th>
              <th className="px-3 py-2 text-left">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {batchesQuery.isLoading ? (
              <tr><td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">Chargement de l'historique...</td></tr>
            ) : batchesQuery.isError ? (
              <tr><td colSpan={7} className="px-3 py-6 text-center text-red-600">Impossible de charger l'historique des exports.</td></tr>
            ) : batches.length === 0 ? (
              <tr><td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">Aucun export généré</td></tr>
            ) : batches.map((batch) => (
              <tr key={batch.id} className="hover:bg-gray-50">
                <td className="px-3 py-2 font-mono">{batch.reference}</td>
                <td className="px-3 py-2">
                  {batch.format === 'EXCEL' ? 'Excel (.xlsx)' : batch.format === 'CSV_GENERIC' ? 'CSV' : 'SAGE (TXT)'}
                </td>
                <td className="px-3 py-2">{formatExportPeriod(batch)}</td>
                <td className="px-3 py-2">{batch.entryCount}</td>
                <td className="px-3 py-2">{formatDate(batch.createdAt)}</td>
                <td className="px-3 py-2">
                  {batch.exportedByUser
                    ? `${batch.exportedByUser.prenom} ${batch.exportedByUser.nom}`.trim()
                    : batch.exportedByUserId ?? '—'}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <button
                    onClick={() => redownloadMutation.mutate(batch.id)}
                    disabled={redownloadMutation.isPending}
                    className="text-primary hover:underline inline-flex items-center gap-1 mr-3 disabled:opacity-50"
                  >
                    <Download size={13} /> Retélécharger
                  </button>
                  {canVoidBatch && (
                    <button
                      onClick={() => voidMutation.mutate(batch.id)}
                      disabled={voidMutation.isPending}
                      className="text-red-600 hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <XCircle size={13} /> Annuler le lot
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
