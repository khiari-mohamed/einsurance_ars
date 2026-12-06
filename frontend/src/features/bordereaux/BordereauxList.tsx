import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Plus, Filter, Eye, FileText, Zap, Download, CheckCircle, XCircle, Archive, AlertCircle, Clock, TrendingUp,
} from 'lucide-react';
import { bordereauxApi } from '../../api/bordereaux.api';
import type { Bordereau, BordereauFilters, BordereauStatus, BordereauType, BulkResult } from '../../types/bordereau.types';
import { formatAmount } from '../../lib/bordereau-money';
import BordereauCreateModal from './BordereauCreateModal';
import BordereauGenerateModal from './BordereauGenerateModal';
import BordereauErrorBanner from './BordereauErrorBanner';
import { Button } from '../../components/ui/button';
import { Badge } from '../../components/ui/badge';
import { Card } from '../../components/ui/card';
import { useAuthStore } from '../../lib/store';
import { STATUS_CONFIG, TYPE_LABELS, statusConfig, typeLabel } from './bordereau-constants';
import { formatDateFr, pdfFileName, saveBlob, toErrorMessages, useDebouncedValue } from './bordereau-helpers';

const PAGE_SIZE = 20;
const selectCls = 'rounded-2xl border border-border bg-background px-3 py-2 text-sm';

export default function BordereauxList() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const hasPermission = useAuthStore((s) => s.hasPermission);

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isGenerateModalOpen, setIsGenerateModalOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [bulkReport, setBulkReport] = useState<{ label: string; result: BulkResult } | null>(null);
  const [searchText, setSearchText] = useState('');
  const search = useDebouncedValue(searchText.trim(), 350);

  const [filters, setFilters] = useState<BordereauFilters>({ page: 1, limit: PAGE_SIZE, sortBy: 'createdAt', sortOrder: 'desc' });
  const effectiveFilters: BordereauFilters = { ...filters, search: search || undefined };

  // a new search term restarts at page 1
  useEffect(() => { setFilters((f) => (f.page === 1 ? f : { ...f, page: 1 })); }, [search]);
  // a selection never survives a page / filter change (it would silently act on rows that are no longer visible)
  useEffect(() => { setSelectedIds([]); }, [filters.page, filters.type, filters.statut, filters.overdue, search]);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['bordereaux', effectiveFilters],
    queryFn: () => bordereauxApi.getAll(effectiveFilters),
    placeholderData: (previous) => previous,
  });
  const { data: stats } = useQuery({
    queryKey: ['bordereaux-stats', filters.cedanteId, filters.reassureurCode],
    queryFn: () => bordereauxApi.getStatistics({ cedanteId: filters.cedanteId, reassureurCode: filters.reassureurCode }),
  });
  const { data: dueSoon } = useQuery({
    queryKey: ['bordereaux-due-soon'],
    queryFn: () => bordereauxApi.getDueSoon(7),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['bordereaux'] });
    queryClient.invalidateQueries({ queryKey: ['bordereaux-stats'] });
    queryClient.invalidateQueries({ queryKey: ['bordereaux-overdue'] });
    queryClient.invalidateQueries({ queryKey: ['bordereaux-due-soon'] });
    setSelectedIds([]);
  };

  const rows: Bordereau[] = data?.data?.data ?? [];
  const total = data?.data?.total ?? 0;
  const numeroOf = (id: string) => rows.find((r) => r.id === id)?.numero ?? id;

  const bulkMutation = useMutation({
    mutationFn: async ({ kind, ids }: { kind: 'validate' | 'archive'; ids: string[] }) => ({
      label: kind === 'validate' ? 'Validation' : 'Archivage',
      result: (kind === 'validate' ? await bordereauxApi.bulkValidate(ids) : await bordereauxApi.bulkArchive(ids)).data,
    }),
    onMutate: () => { setErrors([]); setBulkReport(null); },
    onSuccess: (report) => { setBulkReport(report); invalidate(); },
    onError: async (err) => setErrors(await toErrorMessages(err)),
  });

  const downloadPdfMutation = useMutation({
    mutationFn: async (b: Bordereau) => {
      const response = await bordereauxApi.generatePdf(b.id);
      saveBlob(response.data as Blob, pdfFileName(b.numero, b.id));
    },
    onMutate: () => setErrors([]),
    onError: async (err) => setErrors(await toErrorMessages(err, 'Téléchargement impossible.')),
  });

  const allSelected = rows.length > 0 && selectedIds.length === rows.length;
  const handleSelectAll = () => setSelectedIds(allSelected ? [] : rows.map((b) => b.id));
  const handleSelectOne = (id: string) => setSelectedIds((prev) => (prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]));

  const page = filters.page ?? 1;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currencyTotals = stats?.data?.byCurrency ?? [];

  return (
    <div className="space-y-6 p-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Bordereaux</h1>
          <p className="mt-1 text-muted-foreground">Cession, réassureur, sinistre — brouillon → validation → envoi → paiement → archivage</p>
        </div>
        <div className="flex gap-3">
          {hasPermission('bordereaux:create') && (
            <>
              <Button onClick={() => setIsGenerateModalOpen(true)} variant="outline" className="gap-2"><Zap size={18} /> Générer auto</Button>
              <Button onClick={() => setIsCreateModalOpen(true)} className="gap-2"><Plus size={18} /> Nouveau bordereau</Button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="p-6">
          <div className="flex items-center justify-between">
            <div><p className="text-sm text-muted-foreground">Total bordereaux</p><p className="mt-1 text-3xl font-bold">{stats?.data?.total ?? 0}</p></div>
            <FileText className="text-primary" size={32} />
          </div>
        </Card>
        <Card className="p-6">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm text-muted-foreground">Solde à encaisser / régler</p>
              {currencyTotals.length > 0 ? (
                <div className="mt-1 space-y-0.5">
                  {currencyTotals.map((c) => (
                    <p key={c.currency} className="truncate text-lg font-bold tabular-nums">{formatAmount(c.totalSolde, c.currency)}</p>
                  ))}
                </div>
              ) : <p className="mt-1 text-2xl font-bold">—</p>}
            </div>
            <TrendingUp className="flex-shrink-0 text-success" size={32} />
          </div>
        </Card>
        <Card className="p-6">
          <div className="flex items-center justify-between">
            <div><p className="text-sm text-muted-foreground">En retard</p><p className="mt-1 text-3xl font-bold text-destructive">{stats?.data?.overdue ?? 0}</p></div>
            <AlertCircle className="text-destructive" size={32} />
          </div>
        </Card>
        <Card className="p-6">
          <div className="flex items-center justify-between">
            <div><p className="text-sm text-muted-foreground">À échoir (7 j)</p><p className="mt-1 text-3xl font-bold text-warning">{dueSoon?.data?.length ?? 0}</p></div>
            <Clock className="text-warning" size={32} />
          </div>
        </Card>
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-4">
          <Filter size={20} className="text-muted-foreground" />
          <select aria-label="Type" value={filters.type || ''} onChange={(e) => setFilters({ ...filters, type: (e.target.value || undefined) as BordereauType, page: 1 })} className={selectCls}>
            <option value="">Tous les types</option>
            {Object.entries(TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select aria-label="Statut" value={filters.statut || ''} onChange={(e) => setFilters({ ...filters, statut: (e.target.value || undefined) as BordereauStatus, page: 1 })} className={selectCls}>
            <option value="">Tous les statuts</option>
            {Object.entries(STATUS_CONFIG).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <input
            type="search" aria-label="Rechercher" placeholder="Rechercher (numéro, cédante, réassureur)…" maxLength={100}
            value={searchText} onChange={(e) => setSearchText(e.target.value)}
            className={`${selectCls} min-w-[200px] flex-1`}
          />
          <select aria-label="Retard" value={filters.overdue || ''} onChange={(e) => setFilters({ ...filters, overdue: e.target.value || undefined, page: 1 })} className={selectCls}>
            <option value="">Tous</option>
            <option value="true">En retard uniquement</option>
          </select>
        </div>
      </Card>

      <BordereauErrorBanner errors={errors} onDismiss={() => setErrors([])} />

      {bulkReport && (
        <Card className={`p-4 ${bulkReport.result.failed.length > 0 ? 'border-warning/30 bg-warning/10' : 'border-success/30 bg-success/10'}`} role="status">
          <div className="flex items-start justify-between gap-4">
            <div className="text-sm">
              <p className="font-semibold">{bulkReport.label} : {bulkReport.result.success.length} réussi(s), {bulkReport.result.failed.length} échec(s)</p>
              {bulkReport.result.failed.length > 0 && (
                <ul className="mt-2 list-disc space-y-0.5 pl-5">
                  {bulkReport.result.failed.map((f) => <li key={f.id}><span className="font-medium">{numeroOf(f.id)}</span> — {f.error}</li>)}
                </ul>
              )}
            </div>
            <Button size="sm" variant="ghost" onClick={() => setBulkReport(null)} aria-label="Fermer"><XCircle size={16} /></Button>
          </div>
        </Card>
      )}

      {selectedIds.length > 0 && (
        <Card className="border-primary/30 bg-primary/10 p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">{selectedIds.length} bordereau(x) sélectionné(s)</span>
            <div className="flex gap-2">
              {hasPermission('bordereaux:validate') && (
                <Button size="sm" variant="outline" onClick={() => bulkMutation.mutate({ kind: 'validate', ids: selectedIds })} disabled={bulkMutation.isPending}>
                  <CheckCircle size={16} className="mr-1" /> Valider
                </Button>
              )}
              {hasPermission('bordereaux:pay') && (
                <Button size="sm" variant="outline" onClick={() => bulkMutation.mutate({ kind: 'archive', ids: selectedIds })} disabled={bulkMutation.isPending}>
                  <Archive size={16} className="mr-1" /> Archiver
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => setSelectedIds([])}><XCircle size={16} className="mr-1" /> Désélectionner</Button>
            </div>
          </div>
        </Card>
      )}

      {isLoading ? (
        <Card className="p-12 text-center"><div className="mx-auto h-12 w-12 animate-spin rounded-full border-b-2 border-primary" /><p className="mt-4 text-muted-foreground">Chargement…</p></Card>
      ) : isError ? (
        <Card className="p-12 text-center text-destructive">Impossible de charger les bordereaux. Réessayez plus tard.</Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b bg-muted/40">
                <tr>
                  <th className="px-4 py-3 text-left"><input type="checkbox" aria-label="Tout sélectionner" checked={allSelected} onChange={handleSelectAll} className="rounded-2xl" /></th>
                  <th className="px-6 py-3 text-left text-xs font-medium uppercase text-muted-foreground">N° bordereau</th>
                  <th className="px-6 py-3 text-left text-xs font-medium uppercase text-muted-foreground">Type</th>
                  <th className="px-6 py-3 text-left text-xs font-medium uppercase text-muted-foreground">Cédante / réassureur</th>
                  <th className="px-6 py-3 text-left text-xs font-medium uppercase text-muted-foreground">Statut</th>
                  <th className="px-6 py-3 text-right text-xs font-medium uppercase text-muted-foreground">Montant / solde</th>
                  <th className="px-6 py-3 text-center text-xs font-medium uppercase text-muted-foreground">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((b) => {
                  const status = statusConfig(b.statut);
                  const StatusIcon = status.icon;
                  const settled = Number(b.montantRegle) > 0;
                  return (
                    <tr key={b.id} className="transition-colors hover:bg-muted/20">
                      <td className="px-4 py-4"><input type="checkbox" aria-label={`Sélectionner ${b.numero}`} checked={selectedIds.includes(b.id)} onChange={() => handleSelectOne(b.id)} className="rounded-2xl" /></td>
                      <td className="px-6 py-4">
                        <button type="button" onClick={() => navigate(`/bordereaux/${b.id}`)} className="text-sm font-medium hover:underline">
                          {b.numero}{(b.versionNumber ?? 1) > 1 && <span className="ml-1 text-xs text-muted-foreground">v{b.versionNumber}</span>}
                        </button>
                        <div className="text-xs text-muted-foreground">{formatDateFr(b.dateEmission)}</div>
                      </td>
                      <td className="px-6 py-4"><Badge className="bg-muted text-foreground">{typeLabel(b.type)}</Badge></td>
                      <td className="px-6 py-4 text-sm">{b.cedante?.raisonSociale || b.reassureur?.raisonSociale || b.reassureurCode || '—'}</td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2">
                          <StatusIcon size={16} />
                          <span className={`rounded-full px-2 py-1 text-xs font-medium ${status.color}`}>{status.label}</span>
                          {b.isOverdue && <Badge className="bg-destructive/15 text-xs text-destructive">Retard</Badge>}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right tabular-nums">
                        <div className="text-sm font-semibold">{formatAmount(b.montantTotal, b.currency)}</div>
                        {b.statut === 'EMIS' || settled ? (
                          <div className="text-xs text-muted-foreground">
                            Solde {formatAmount(b.soldeExact ?? b.solde, b.currency)}{settled && <span className="text-success"> · réglé {formatAmount(b.montantRegle)}</span>}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex justify-center gap-2">
                          <Button size="sm" variant="ghost" onClick={() => navigate(`/bordereaux/${b.id}`)} title="Voir le détail" aria-label={`Voir ${b.numero}`}><Eye size={16} /></Button>
                          <Button size="sm" variant="ghost" onClick={() => downloadPdfMutation.mutate(b)} disabled={downloadPdfMutation.isPending} title="Télécharger le PDF" aria-label={`PDF ${b.numero}`}><Download size={16} /></Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && <tr><td colSpan={7} className="px-6 py-12 text-center text-muted-foreground">Aucun bordereau trouvé</td></tr>}
              </tbody>
            </table>
          </div>

          {total > 0 && (
            <div className="flex items-center justify-between border-t px-6 py-4">
              <div className="text-sm text-muted-foreground">
                Affichage de {(page - 1) * PAGE_SIZE + 1} à {Math.min(page * PAGE_SIZE, total)} sur {total} résultats — page {page}/{pageCount}
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setFilters({ ...filters, page: page - 1 })} disabled={page <= 1}>Précédent</Button>
                <Button size="sm" variant="outline" onClick={() => setFilters({ ...filters, page: page + 1 })} disabled={page >= pageCount}>Suivant</Button>
              </div>
            </div>
          )}
        </Card>
      )}

      <BordereauCreateModal isOpen={isCreateModalOpen} onClose={() => setIsCreateModalOpen(false)} />
      <BordereauGenerateModal isOpen={isGenerateModalOpen} onClose={() => setIsGenerateModalOpen(false)} />
    </div>
  );
}
