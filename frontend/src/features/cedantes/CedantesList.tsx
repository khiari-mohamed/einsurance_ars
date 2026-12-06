import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Plus, Search, Edit2, Trash2, X, Eye, Shield, Globe, ChevronLeft, ChevronRight, AlertCircle,
  Upload, Download, RotateCcw,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { cedantesApi } from '../../api/master-data.api';
import {
  Cedante,
  CreateCedanteDto,
  UpdateCedanteDto,
  getCompteComptableError,
  getIdentifiantUniqueError,
} from '../../types/cedante.types';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';

type Statut = 'ACTIVE' | 'INACTIVE' | 'ALL';
const LIMIT = 20;

export default function CedantesList() {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statut, setStatut] = useState<Statut>('ACTIVE');
  const [page, setPage] = useState(1);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCedante, setEditingCedante] = useState<Cedante | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isBulkEditModalOpen, setIsBulkEditModalOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmState, setConfirmState] = useState<{ type: 'single' | 'bulk' | null; onConfirm?: () => void; message?: string }>({ type: null });
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  // FIX: debounce the search box so we don't fire a request on every keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [statut]);

  // Clear selection whenever the visible page/filters change so we never act
  // on rows the user can no longer see.
  useEffect(() => {
    setSelectedIds(new Set());
  }, [search, statut, page]);

  // FIX: was cedantesApi.getAll() with NO params — silently capped at the backend
  // default (page 1, limit 20) with no pagination UI to reach anything past that,
  // and `search` was never sent to the backend at all (only filtered client-side on
  // whatever 20 rows happened to load). Now sends search/page/limit/statut for real,
  // and keeps the previous page's data visible while the next page loads.
  const { data, isLoading, error } = useQuery({
    queryKey: ['cedantes', search, statut, page],
    queryFn: async () => {
      const { data } = await cedantesApi.getAll({
        search: search || undefined,
        page,
        limit: LIMIT,
        statut,
      });
      return data;
    },
    placeholderData: (prev) => prev,
  });

  const cedantes = data?.data ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 1;

  const deleteMutation = useMutation({
    mutationFn: (id: string) => cedantesApi.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cedantes'] });
    },
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: (ids: string[]) => cedantesApi.bulkDelete(ids),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['cedantes'] });
      setSelectedIds(new Set());
      const { deactivated, failed, results } = res.data;
      if (failed > 0) {
        const failedList = results
          .filter((r: any) => !r.success)
          .map((r: any) => `- ${r.error}`)
          .join('\n');
        window.alert(`${deactivated} compagnie(s) désactivée(s).\n${failed} échec(s) :\n${failedList}`);
      }
    },
  });

  // FIX (new): there was no way to reactivate a single INACTIVE cédante — the
  // "Inactifs" filter lets you find one, but only BulkEditModal (multi-select)
  // could flip isActive back to true. UpdateCedanteDto has no `isActive` field
  // at all (only BulkUpdateCedantesDataDto does) — bulkUpdate() with a
  // single-id array is the only real endpoint that can do this.
  const reactivateMutation = useMutation({
    mutationFn: (id: string) => cedantesApi.bulkUpdate([id], { isActive: true }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cedantes'] });
    },
  });

  const handleEdit = (cedante: Cedante) => {
    setEditingCedante(cedante);
    setIsModalOpen(true);
  };

  // FIX: "supprimer" was misleading — this is a soft deactivation (isActive: false,
  // guarded by active-affaire checks server-side), not a permanent delete. Copy now
  // matches actual behavior.
  const handleDeactivate = (id: string) => {
    setConfirmState({
      type: 'single',
      message: 'Désactiver cette compagnie d\'assurances ? Elle restera visible dans l\'historique mais ne sera plus sélectionnable pour de nouvelles affaires.',
      onConfirm: () => {
        deleteMutation.mutate(id);
        setConfirmState({ type: null });
      },
    });
  };

  const handleReactivate = (id: string) => {
    reactivateMutation.mutate(id);
  };

  const handleBulkDeactivate = () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setConfirmState({
      type: 'bulk',
      message: `Désactiver ${ids.length} compagnie(s) sélectionnée(s) ? Elles resteront visibles dans l'historique mais ne seront plus sélectionnables pour de nouvelles affaires.`,
      onConfirm: () => {
        bulkDeleteMutation.mutate(ids);
        setConfirmState({ type: null });
      },
    });
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setEditingCedante(null);
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected = cedantes.length > 0 && cedantes.every((c: Cedante) => selectedIds.has(c.id));
  const someSelected = cedantes.some((c: Cedante) => selectedIds.has(c.id));

  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        cedantes.forEach((c: Cedante) => next.delete(c.id));
      } else {
        cedantes.forEach((c: Cedante) => next.add(c.id));
      }
      return next;
    });
  };

  return (
    <div className="p-4 lg:p-6">
      <ConfirmDialog
        open={confirmState.type !== null}
        title="Désactivation"
        message={confirmState.message || ''}
        confirmLabel="Confirmer"
        confirmVariant="danger"
        onConfirm={() => confirmState.onConfirm?.()}
        onCancel={() => setConfirmState({ type: null })}
      />
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
        <div>
          <h1 className="font-display text-[24px] font-bold text-foreground">Compagnies d'assurances</h1>
          <p className="text-[13px] text-muted-foreground mt-1">Anciennement: Cédantes</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsImportModalOpen(true)}
            className="flex items-center gap-2 bg-card border border-border text-foreground px-4 py-2.5 rounded-full hover:bg-secondary/40 transition-colors text-[13px] font-medium"
          >
            <Upload size={18} />
            Importer Excel
          </button>
          <button
            onClick={() => setIsModalOpen(true)}
            className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2.5 rounded-full hover:bg-primary/90 transition-colors text-[13px] font-medium"
          >
            <Plus size={18} />
            Nouvelle compagnie
          </button>
        </div>
      </div>

      <div className="bg-card border border-border rounded-2xl">
        <div className="p-4 border-b border-border flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={18} />
            {/* FIX: placeholder claimed search-by-"pays" — CedantesService.findAll()'s
                `where.OR` only matches raisonSociale / code / compteComptable /
                identifiantUnique. Searching a country silently returned nothing,
                which reads as "no such company" rather than "unsupported filter". */}
            <input
              type="text"
              placeholder="Rechercher par raison sociale, code, compte comptable ou identifiant unique..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
            />
          </div>
          {/* FIX (new): statut filter was implemented on the backend but unreachable
              from any UI — deactivated cédantes had no way to be viewed at all. */}
          <div className="flex gap-1 bg-secondary rounded-full p-1 self-start sm:self-auto">
            {(['ACTIVE', 'INACTIVE', 'ALL'] as Statut[]).map((s) => (
              <button
                key={s}
                onClick={() => setStatut(s)}
                className={`px-3 py-1.5 text-[12px] font-medium rounded-full transition-colors ${
                  statut === s ? 'bg-card text-foreground' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {s === 'ACTIVE' ? 'Actifs' : s === 'INACTIVE' ? 'Inactifs' : 'Tous'}
              </button>
            ))}
          </div>
        </div>

        {selectedIds.size > 0 && (
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 px-4 py-3 bg-primary/10 border-b border-primary/20">
            <p className="text-[13px] font-medium text-primary">
              {selectedIds.size} compagnie{selectedIds.size !== 1 ? 's' : ''} sélectionnée{selectedIds.size !== 1 ? 's' : ''}
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsBulkEditModalOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-card border border-primary/30 text-primary rounded-full hover:bg-primary/15 transition-colors"
              >
                <Edit2 size={14} />
                Modifier en masse
              </button>
              <button
                onClick={handleBulkDeactivate}
                disabled={bulkDeleteMutation.isPending}
                className="flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-card border border-destructive/30 text-destructive rounded-full hover:bg-destructive/15 transition-colors disabled:opacity-50"
              >
                <Trash2 size={14} />
                {bulkDeleteMutation.isPending ? 'Désactivation...' : 'Désactiver la sélection'}
              </button>
              <button
                onClick={() => setSelectedIds(new Set())}
                className="px-3 py-1.5 text-[12px] font-medium text-primary hover:text-primary/80 transition-colors"
              >
                Annuler
              </button>
            </div>
          </div>
        )}

        {/* FIX (new): errors were only console.error'd — a failed request looked
            identical to "zero records" in the UI. */}
        {error ? (
          <div className="p-8 text-center">
            <AlertCircle className="mx-auto text-destructive/70 mb-2" size={24} />
            <p className="text-[13px] text-destructive">Erreur lors du chargement des compagnies. Veuillez réessayer.</p>
          </div>
        ) : isLoading ? (
          <div className="p-8 text-center text-muted-foreground">Chargement...</div>
        ) : cedantes.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground">Aucune compagnie trouvée</div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full">
                <thead className="bg-secondary/40 border-b border-border">
                  <tr>
                    <th className="px-4 py-3 text-left w-10">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someSelected && !allSelected;
                        }}
                        onChange={toggleSelectAll}
                        className="rounded-md border-border text-primary focus:ring-ring"
                      />
                    </th>
                    <th className="px-4 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Code</th>
                    <th className="px-4 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Raison Sociale</th>
                    <th className="px-4 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Compte</th>
                    <th className="px-4 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Identifiant Unique</th>
                    <th className="px-4 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Résident</th>
                    <th className="px-4 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Pays</th>
                    <th className="px-4 py-3 text-left text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Statut</th>
                    <th className="px-4 py-3 text-right text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {cedantes.map((cedante: Cedante) => (
                    <tr key={cedante.id} className={`hover:bg-secondary/40 transition-colors ${selectedIds.has(cedante.id) ? 'bg-primary/10' : ''}`}>
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(cedante.id)}
                          onChange={() => toggleSelectOne(cedante.id)}
                          className="rounded-md border-border text-primary focus:ring-ring"
                        />
                      </td>
                      <td className="px-4 py-3 text-[13px] font-medium text-foreground">{cedante.code}</td>
                      <td className="px-4 py-3 text-[13px] text-foreground">{cedante.raisonSociale}</td>
                      <td className="px-4 py-3 text-[13px] text-muted-foreground font-mono">{cedante.compteComptable || '-'}</td>
                      <td className="px-4 py-3 text-[13px] text-muted-foreground font-mono">{cedante.identifiantUnique || '-'}</td>
                      <td className="px-4 py-3 text-[13px] text-muted-foreground">
                        {cedante.resident ? (
                          <span className="flex items-center gap-1 text-success">
                            <Shield size={14} />
                            Oui
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-primary">
                            <Globe size={14} />
                            Non
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[13px] text-muted-foreground">{cedante.pays || '-'}</td>
                      <td className="px-4 py-3 text-[13px]">
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                          cedante.isActive === false ? 'bg-secondary text-muted-foreground border-secondary-border' : 'bg-success/15 text-success border-success/20'
                        }`}>
                          {cedante.isActive === false ? 'Inactif' : 'Actif'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => navigate(`/cedantes/${cedante.id}`)}
                            className="p-1.5 rounded-full hover:bg-secondary text-muted-foreground transition-colors"
                            title="Voir détails"
                          >
                            <Eye size={16} />
                          </button>
                          <button
                            onClick={() => handleEdit(cedante)}
                            className="p-1.5 rounded-full hover:bg-primary/15 text-primary transition-colors"
                            title="Modifier"
                          >
                            <Edit2 size={16} />
                          </button>
                          {/* FIX (new): was no way at all to reactivate a single
                              inactive cédante from the list. */}
                          {cedante.isActive === false ? (
                            <button
                              onClick={() => handleReactivate(cedante.id)}
                              disabled={reactivateMutation.isPending}
                              className="p-1.5 rounded-full hover:bg-success/15 text-success transition-colors disabled:opacity-50"
                              title="Réactiver"
                            >
                              <RotateCcw size={16} />
                            </button>
                          ) : (
                            <button
                              onClick={() => handleDeactivate(cedante.id)}
                              className="p-1.5 rounded-full hover:bg-destructive/15 text-destructive transition-colors"
                              title="Désactiver"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-border">
              {cedantes.map((cedante: Cedante) => (
                <div key={cedante.id} className={`p-4 hover:bg-secondary/40 transition-colors ${selectedIds.has(cedante.id) ? 'bg-primary/10' : ''}`}>
                  <div className="flex items-start justify-between mb-3">
                    <div className="flex items-start gap-3 flex-1">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(cedante.id)}
                        onChange={() => toggleSelectOne(cedante.id)}
                        className="mt-1 rounded-md border-border text-primary focus:ring-ring"
                      />
                      <div className="flex-1">
                        <p className="text-[11px] text-muted-foreground uppercase font-medium mb-1">Code</p>
                        <p className="text-[14px] font-semibold text-foreground">{cedante.code}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button onClick={() => navigate(`/cedantes/${cedante.id}`)} className="p-2 rounded-full hover:bg-secondary text-muted-foreground transition-colors">
                        <Eye size={18} />
                      </button>
                      <button onClick={() => handleEdit(cedante)} className="p-2 rounded-full hover:bg-primary/15 text-primary transition-colors">
                        <Edit2 size={18} />
                      </button>
                      {cedante.isActive === false ? (
                        <button
                          onClick={() => handleReactivate(cedante.id)}
                          disabled={reactivateMutation.isPending}
                          className="p-2 rounded-full hover:bg-success/15 text-success transition-colors disabled:opacity-50"
                        >
                          <RotateCcw size={18} />
                        </button>
                      ) : (
                        <button onClick={() => handleDeactivate(cedante.id)} className="p-2 rounded-full hover:bg-destructive/15 text-destructive transition-colors">
                          <Trash2 size={18} />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div>
                      <p className="text-[11px] text-muted-foreground uppercase font-medium">Raison Sociale</p>
                      <p className="text-[13px] text-foreground">{cedante.raisonSociale}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <p className="text-[11px] text-muted-foreground uppercase font-medium">Compte</p>
                        <p className="text-[13px] text-muted-foreground font-mono">{cedante.compteComptable || '-'}</p>
                      </div>
                      <div>
                        <p className="text-[11px] text-muted-foreground uppercase font-medium">Identifiant Unique</p>
                        <p className="text-[13px] text-muted-foreground font-mono">{cedante.identifiantUnique || '-'}</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <p className="text-[11px] text-muted-foreground uppercase font-medium">Résident</p>
                        <p className="text-[13px] text-muted-foreground">{cedante.resident ? 'Oui (Tunisien)' : 'Non (Étranger)'}</p>
                      </div>
                      <div>
                        <p className="text-[11px] text-muted-foreground uppercase font-medium">Pays</p>
                        <p className="text-[13px] text-muted-foreground">{cedante.pays || '-'}</p>
                      </div>
                    </div>
                    <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                      cedante.isActive === false ? 'bg-secondary text-muted-foreground border-secondary-border' : 'bg-success/15 text-success border-success/20'
                    }`}>
                      {cedante.isActive === false ? 'Inactif' : 'Actif'}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* FIX (new): real pagination controls — previously nonexistent, so
                anything past row 20 was unreachable. */}
            <div className="flex items-center justify-between px-4 py-3 border-t border-border">
              <p className="text-[12px] text-muted-foreground">
                {total} compagnie{total !== 1 ? 's' : ''} — page {page} / {totalPages}
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  className="p-1.5 rounded-full border border-border text-muted-foreground disabled:opacity-40 disabled:cursor-not-allowed hover:bg-secondary/40"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                  className="p-1.5 rounded-full border border-border text-muted-foreground disabled:opacity-40 disabled:cursor-not-allowed hover:bg-secondary/40"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {isModalOpen && (
        <CedanteModal cedante={editingCedante} onClose={handleCloseModal} />
      )}

      {isImportModalOpen && (
        <ImportModal onClose={() => setIsImportModalOpen(false)} />
      )}

      {isBulkEditModalOpen && (
        <BulkEditModal
          ids={Array.from(selectedIds)}
          onClose={() => setIsBulkEditModalOpen(false)}
          onDone={() => {
            setIsBulkEditModalOpen(false);
            setSelectedIds(new Set());
          }}
        />
      )}
    </div>
  );
}

interface CedanteModalProps {
  cedante: Cedante | null;
  onClose: () => void;
}

// FIX: form state is still seeded from the full Cedante object on edit (so every
// field is pre-filled), but submission NO LONGER spreads that object straight into
// the request — see handleSubmit below. Kept as Partial<Cedante> here purely for
// convenient two-way binding with the inputs.
function CedanteModal({ cedante, onClose }: CedanteModalProps) {
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState<Partial<Cedante>>(
    cedante || {
      raisonSociale: '',
      compteComptable: '',
      identifiantUnique: '',
      resident: true,
      formeJuridique: '',
      adresse: '',
      pays: 'Tunisie',
      capital: undefined,
      rne: '',
    }
  );

  const [errors, setErrors] = useState<Record<string, string>>({});

  const mutation = useMutation({
    mutationFn: (data: CreateCedanteDto | UpdateCedanteDto) => {
      if (cedante) {
        return cedantesApi.update(cedante.id, data as UpdateCedanteDto);
      }
      return cedantesApi.create(data as CreateCedanteDto);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cedantes'] });
      onClose();
    },
    onError: (error: any) => {
      if (error.response?.data?.message) {
        setErrors({ submit: error.response.data.message });
      }
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    // FIX: now uses the shared, already-corrected validators from cedante.types.ts
    // instead of a hardcoded inline regex — this was the exact broken /^401200.../
    // pattern reappearing a third time because validation logic kept getting
    // reimplemented locally instead of imported from one source of truth.
    const identifiantError = getIdentifiantUniqueError(formData.identifiantUnique, formData.resident);
    if (identifiantError) {
      setErrors({ identifiantUnique: identifiantError });
      return;
    }

    // FIX: compteComptable is locked/disabled on edit and excluded from
    // UpdateCedanteDto entirely — validating and submitting it on every edit
    // was pointless at best. Only validated (and only sent) on create.
    if (!isEdit) {
      const compteError = getCompteComptableError(formData.compteComptable);
      if (compteError) {
        setErrors({ compteComptable: compteError });
        return;
      }
    }

    // FIX: this used to be `mutation.mutate(formData)` — on edit, formData was a
    // spread of the ENTIRE Cedante object (id, code, isActive, isAccountLocked,
    // contacts, bankAccounts, compteComptable, createdAt, updatedAt...), none of
    // which belong in UpdateCedanteDto. If the backend's ValidationPipe uses
    // `forbidNonWhitelisted: true`, that made every single edit fail with a 400.
    // Now builds an explicit payload containing only the fields this form
    // actually edits, matching CreateCedanteDto / UpdateCedanteDto exactly.
    // contacts/bankAccounts are intentionally omitted (not `undefined`-spread) —
    // the service only touches those relations when the field is explicitly
    // present, so omitting them leaves existing contacts/bank accounts untouched.
    const capitalValue =
      formData.capital === undefined || formData.capital === null || (formData.capital as unknown) === ''
        ? undefined
        : Number(formData.capital);

    if (isEdit) {
      const payload: UpdateCedanteDto = {
        raisonSociale: formData.raisonSociale,
        rne: formData.rne || undefined,
        identifiantUnique: formData.identifiantUnique || undefined,
        resident: formData.resident,
        formeJuridique: formData.formeJuridique || undefined,
        adresse: formData.adresse || undefined,
        pays: formData.pays || undefined,
        capital: capitalValue,
      };
      mutation.mutate(payload);
    } else {
      const payload: CreateCedanteDto = {
        compteComptable: formData.compteComptable as string,
        raisonSociale: formData.raisonSociale as string,
        rne: formData.rne || undefined,
        identifiantUnique: formData.identifiantUnique || undefined,
        resident: formData.resident as boolean,
        formeJuridique: formData.formeJuridique || undefined,
        adresse: formData.adresse || undefined,
        pays: formData.pays || undefined,
        capital: capitalValue,
      };
      mutation.mutate(payload);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    if (type === 'checkbox') {
      const checked = (e.target as HTMLInputElement).checked;
      setFormData((prev) => ({ ...prev, [name]: checked }));
    } else if (name === 'capital') {
      // FIX: was stored as the raw string from the DOM event with no conversion —
      // `formData.capital` is typed `number | undefined` but at runtime held a
      // string, which the backend's `@IsNumber()` on capital could reject
      // depending on ValidationPipe transform settings. Parsed to a real number
      // here so state always matches its declared type.
      setFormData((prev) => ({ ...prev, capital: value === '' ? undefined : Number(value) }));
    } else {
      // FIX: was `value.toUpperCase()` applied to EVERY field — typing "Star
      // Assurances" into Raison Sociale silently became "STAR ASSURANCES" on every
      // keystroke. Now targeted only at identifiantUnique, where uppercase is
      // actually the correct format (7 digits + 1 uppercase letter).
      const nextValue = name === 'identifiantUnique' ? value.toUpperCase() : value;
      setFormData((prev) => ({ ...prev, [name]: nextValue }));
    }
    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: '' }));
    }
  };

  const isEdit = !!cedante;
  const isAccountLocked = cedante?.isAccountLocked || false;

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-card border border-border rounded-3xl shadow-[0_20px_60px_-20px_rgba(0,0,0,0.65)] w-full max-w-3xl max-h-[90vh] overflow-hidden">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <h2 className="font-display text-[18px] font-bold text-foreground">
            {cedante ? 'Modifier la compagnie' : 'Nouvelle compagnie d\'assurances'}
          </h2>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto max-h-[calc(90vh-140px)]">
          {errors.submit && (
            <div className="mb-4 p-3 bg-destructive/10 border border-destructive/20 rounded-2xl text-[13px] text-destructive">
              {errors.submit}
            </div>
          )}

          {/* NOTE: this modal (Onglet 1 — Informations Générales) is intentionally
              the only tab implemented here. Onglets 2-5 (Contacts, Conventions/GED,
              Coordonnées Bancaires, Champs Libres) aren't collected at creation time
              — no bank-account fields exist in this create/edit flow at all. Contacts
              and bank accounts are managed from CedanteDetail after creation. */}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-[12px] font-medium text-foreground mb-1.5">
                Raison Sociale <span className="text-destructive">*</span>
              </label>
              <input
                type="text"
                name="raisonSociale"
                value={formData.raisonSociale || ''}
                onChange={handleChange}
                required
                className="w-full px-3 py-2 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-foreground mb-1.5">
                Compte Comptable <span className="text-destructive">*</span>
              </label>
              <input
                type="text"
                name="compteComptable"
                value={formData.compteComptable || ''}
                onChange={handleChange}
                required
                disabled={isEdit && isAccountLocked}
                placeholder="4012xxxx"
                className={`w-full px-3 py-2 border ${errors.compteComptable ? 'border-destructive' : 'border-input'} bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent ${isEdit && isAccountLocked ? 'bg-secondary/40 text-muted-foreground' : ''}`}
              />
              {errors.compteComptable && <p className="mt-1 text-[11px] text-destructive">{errors.compteComptable}</p>}
              {isEdit && isAccountLocked && <p className="mt-1 text-[11px] text-muted-foreground">Verrouillé après création</p>}
            </div>

            <div>
              <label className="block text-[12px] font-medium text-foreground mb-1.5">Forme Juridique</label>
              <input
                type="text"
                name="formeJuridique"
                value={formData.formeJuridique || ''}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-foreground mb-1.5">Résident Tunisien</label>
              <div className="flex items-center gap-4 mt-1.5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    name="resident"
                    checked={formData.resident === true}
                    onChange={handleChange}
                    className="w-4 h-4 text-primary rounded-md border-border focus:ring-ring"
                  />
                  <span className="text-[13px] text-foreground">Oui</span>
                </label>
                {formData.resident && <span className="text-[11px] text-muted-foreground">(Identifiant Unique requis)</span>}
              </div>
            </div>

            <div>
              <label className="block text-[12px] font-medium text-foreground mb-1.5">
                Identifiant Unique
                {formData.resident && <span className="text-destructive ml-1">*</span>}
              </label>
              <input
                type="text"
                name="identifiantUnique"
                value={formData.identifiantUnique || ''}
                onChange={handleChange}
                placeholder="1234567A"
                className={`w-full px-3 py-2 border ${errors.identifiantUnique ? 'border-destructive' : 'border-input'} bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent`}
              />
              {errors.identifiantUnique && <p className="mt-1 text-[11px] text-destructive">{errors.identifiantUnique}</p>}
              {formData.resident && !errors.identifiantUnique && (
                <p className="mt-1 text-[11px] text-muted-foreground">7 chiffres + 1 lettre (ex: 1234567A)</p>
              )}
            </div>

            <div>
              <label className="block text-[12px] font-medium text-foreground mb-1.5">RNE (legacy)</label>
              <input
                type="text"
                name="rne"
                value={formData.rne || ''}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
              <p className="mt-1 text-[11px] text-muted-foreground">Ancien format — remplacé par Identifiant Unique</p>
            </div>

            <div className="md:col-span-2">
              <label className="block text-[12px] font-medium text-foreground mb-1.5">Adresse</label>
              <input
                type="text"
                name="adresse"
                value={formData.adresse || ''}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-foreground mb-1.5">Pays</label>
              <input
                type="text"
                name="pays"
                value={formData.pays || ''}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-foreground mb-1.5">Capital (TND)</label>
              {/* FIX: was `formData.capital || ''` — a capital of exactly 0 is
                  falsy in JS, so it displayed as a blank field instead of "0". */}
              <input
                type="number"
                name="capital"
                value={formData.capital ?? ''}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 mt-6 pt-6 border-t border-border">
            <button type="button" onClick={onClose} className="px-4 py-2 text-[13px] font-medium text-foreground hover:bg-secondary rounded-full transition-colors">
              Annuler
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="px-4 py-2 text-[13px] font-medium bg-primary text-primary-foreground rounded-full hover:bg-primary/90 transition-colors disabled:opacity-50"
            >
              {mutation.isPending ? 'Enregistrement...' : 'Enregistrer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ============================================================
// BULK IMPORT (Excel/CSV)
// ============================================================

interface ParsedRow {
  rowNumber: number;
  raisonSociale: string;
  compteComptable: string;
  identifiantUnique: string;
  resident: boolean;
  formeJuridique: string;
  adresse: string;
  pays: string;
  capital: string;
  rne: string;
  isValid: boolean;
  errorMsg?: string;
}

function normalizeKey(key: string): string {
  return key
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const HEADER_ALIASES: Record<string, string> = {
  raisonsociale: 'raisonSociale',
  raisonsocial: 'raisonSociale',
  nom: 'raisonSociale',
  comptecomptable: 'compteComptable',
  compte: 'compteComptable',
  identifiantunique: 'identifiantUnique',
  identifiant: 'identifiantUnique',
  resident: 'resident',
  residenttunisien: 'resident',
  formejuridique: 'formeJuridique',
  forme: 'formeJuridique',
  adresse: 'adresse',
  pays: 'pays',
  capital: 'capital',
  capitaltnd: 'capital',
  rne: 'rne',
};

function parseResident(raw: string): boolean {
  const v = raw.trim().toLowerCase();
  return v === 'oui' || v === 'true' || v === '1' || v === 'yes' || v === 'x';
}

interface ImportModalProps {
  onClose: () => void;
}

function ImportModal({ onClose }: ImportModalProps) {
  const queryClient = useQueryClient();
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [step, setStep] = useState<'upload' | 'preview' | 'result'>('upload');
  const [parseError, setParseError] = useState('');
  const [result, setResult] = useState<{ total: number; created: number; failed: number; results: any[] } | null>(null);

  const importMutation = useMutation({
    mutationFn: (items: any[]) => cedantesApi.bulkImport(items),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['cedantes'] });
      setResult(res.data);
      setStep('result');
    },
    onError: (err: any) => {
      setParseError(err.response?.data?.message || "Erreur lors de l'import.");
    },
  });

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError('');
    setFileName(file.name);

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      const rawRows: Record<string, any>[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });

      if (rawRows.length === 0) {
        setParseError('Le fichier ne contient aucune ligne de données.');
        return;
      }

      // Reject at the parse stage if compteComptable/identifiantUnique repeat
      // within the same file — cheaper to catch here than to let every
      // duplicate silently fail one-by-one server-side.
      const seenComptes = new Map<string, number>();
      const seenIdentifiants = new Map<string, number>();

      const parsed: ParsedRow[] = rawRows.map((raw, idx) => {
        const mapped: Record<string, string> = {};
        Object.entries(raw).forEach(([key, value]) => {
          const field = HEADER_ALIASES[normalizeKey(key)];
          if (field) {
            mapped[field] = String(value ?? '').trim();
          }
        });

        const rowNumber = idx + 2;
        const raisonSociale = mapped.raisonSociale || '';
        const compteComptable = mapped.compteComptable || '';
        const identifiantUnique = (mapped.identifiantUnique || '').toUpperCase();
        const resident = parseResident(mapped.resident || '');

        let errorMsg: string | undefined;

        if (!raisonSociale) {
          errorMsg = 'Raison sociale manquante';
        } else if (!compteComptable) {
          errorMsg = 'Compte comptable manquant';
        } else {
          const compteError = getCompteComptableError(compteComptable);
          if (compteError) {
            errorMsg = compteError;
          } else if (seenComptes.has(compteComptable)) {
            errorMsg = `Compte comptable en doublon avec la ligne ${seenComptes.get(compteComptable)}`;
          }
        }

        if (!errorMsg) {
          const identifiantError = getIdentifiantUniqueError(identifiantUnique || undefined, resident);
          if (identifiantError) {
            errorMsg = identifiantError;
          } else if (identifiantUnique && seenIdentifiants.has(identifiantUnique)) {
            errorMsg = `Identifiant unique en doublon avec la ligne ${seenIdentifiants.get(identifiantUnique)}`;
          }
        }

        if (!errorMsg) {
          if (compteComptable) seenComptes.set(compteComptable, rowNumber);
          if (identifiantUnique) seenIdentifiants.set(identifiantUnique, rowNumber);
        }

        return {
          rowNumber,
          raisonSociale,
          compteComptable,
          identifiantUnique,
          resident,
          formeJuridique: mapped.formeJuridique || '',
          adresse: mapped.adresse || '',
          pays: mapped.pays || '',
          capital: mapped.capital || '',
          rne: mapped.rne || '',
          isValid: !errorMsg,
          errorMsg,
        };
      });

      setRows(parsed);
      setStep('preview');
    } catch {
      setParseError('Impossible de lire ce fichier. Formats acceptés : .xlsx, .xls, .csv');
    }
  };

  const handleDownloadTemplate = () => {
    const template = [
      {
        'Raison Sociale': 'STAR ASSURANCES',
        'Compte Comptable': '40124000',
        'Identifiant Unique': '1234567A',
        Resident: 'Oui',
        'Forme Juridique': 'SA',
        Adresse: '',
        Pays: 'Tunisie',
        Capital: '',
        RNE: '',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(template);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Compagnies');
    XLSX.writeFile(wb, 'modele_import_cedantes.xlsx');
  };

  const validRows = rows.filter((r) => r.isValid);
  const invalidRows = rows.filter((r) => !r.isValid);

  const handleConfirmImport = () => {
    const items = validRows.map((r) => ({
      raisonSociale: r.raisonSociale,
      compteComptable: r.compteComptable,
      identifiantUnique: r.identifiantUnique || undefined,
      resident: r.resident,
      formeJuridique: r.formeJuridique || undefined,
      adresse: r.adresse || undefined,
      pays: r.pays || undefined,
      capital: r.capital ? Number(r.capital) : undefined,
      rne: r.rne || undefined,
    }));
    importMutation.mutate(items);
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-card border border-border rounded-3xl shadow-[0_20px_60px_-20px_rgba(0,0,0,0.65)] w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <h2 className="font-display text-[18px] font-bold text-foreground">Importer des compagnies (Excel)</h2>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors">
            <X size={20} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1">
          {parseError && (
            <div className="mb-4 p-3 bg-destructive/10 border border-destructive/20 rounded-2xl text-[13px] text-destructive">
              {parseError}
            </div>
          )}

          {step === 'upload' && (
            <div>
              <div className="border-2 border-dashed border-border rounded-2xl p-8 text-center">
                <Upload className="mx-auto text-muted-foreground mb-3" size={32} />
                <p className="text-[13px] text-foreground mb-1">Sélectionnez un fichier Excel ou CSV</p>
                <p className="text-[11px] text-muted-foreground mb-4">
                  Colonnes attendues : Raison Sociale et Compte Comptable (obligatoires), Identifiant Unique
                  (obligatoire si Résident = Oui), Résident, Forme Juridique, Adresse, Pays, Capital, RNE
                </p>
                <label className="inline-flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-full text-[13px] font-medium cursor-pointer hover:bg-primary/90 transition-colors">
                  <Upload size={16} />
                  Choisir un fichier
                  <input type="file" accept=".xlsx,.xls,.csv" onChange={handleFile} className="hidden" />
                </label>
              </div>
              <button
                onClick={handleDownloadTemplate}
                className="mt-4 flex items-center gap-2 text-[12px] text-primary hover:text-primary/80 font-medium"
              >
                <Download size={14} />
                Télécharger un modèle vide
              </button>
            </div>
          )}

          {step === 'preview' && (
            <div>
              <div className="flex items-center justify-between mb-3">
                <p className="text-[13px] text-muted-foreground">
                  <span className="font-medium text-foreground">{fileName}</span> — {rows.length} ligne(s) détectée(s)
                </p>
                <button onClick={() => setStep('upload')} className="text-[12px] text-primary hover:text-primary/80 font-medium">
                  Changer de fichier
                </button>
              </div>

              <div className="flex gap-3 mb-3">
                <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-success/15 text-success border border-success/20">
                  {validRows.length} valide(s)
                </span>
                {invalidRows.length > 0 && (
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-destructive/15 text-destructive border border-destructive/20">
                    {invalidRows.length} invalide(s)
                  </span>
                )}
              </div>

              <div className="border border-border rounded-2xl overflow-hidden">
                <div className="max-h-80 overflow-y-auto">
                  <table className="w-full">
                    <thead className="bg-secondary/40 border-b border-border sticky top-0">
                      <tr>
                        <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground uppercase">Ligne</th>
                        <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground uppercase">Raison Sociale</th>
                        <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground uppercase">Compte</th>
                        <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground uppercase">Identifiant</th>
                        <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground uppercase">Résident</th>
                        <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground uppercase">Statut</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {rows.map((r) => (
                        <tr key={r.rowNumber} className={r.isValid ? '' : 'bg-destructive/10'}>
                          <td className="px-3 py-2 text-[12px] text-muted-foreground">{r.rowNumber}</td>
                          <td className="px-3 py-2 text-[12px] text-foreground">{r.raisonSociale || '-'}</td>
                          <td className="px-3 py-2 text-[12px] text-muted-foreground font-mono">{r.compteComptable || '-'}</td>
                          <td className="px-3 py-2 text-[12px] text-muted-foreground font-mono">{r.identifiantUnique || '-'}</td>
                          <td className="px-3 py-2 text-[12px] text-muted-foreground">{r.resident ? 'Oui' : 'Non'}</td>
                          <td className="px-3 py-2 text-[12px]">
                            {r.isValid ? (
                              <span className="text-success">OK</span>
                            ) : (
                              <span className="text-destructive">{r.errorMsg}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {step === 'result' && result && (
            <div>
              <div className="flex items-center gap-3 mb-4">
                <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-success/15 text-success border border-success/20">
                  {result.created} créée(s)
                </span>
                {result.failed > 0 && (
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-destructive/15 text-destructive border border-destructive/20">
                    {result.failed} échec(s)
                  </span>
                )}
              </div>
              {result.failed > 0 && (
                <div className="border border-border rounded-2xl overflow-hidden">
                  <div className="max-h-64 overflow-y-auto divide-y divide-border">
                    {result.results
                      .filter((r: any) => !r.success)
                      .map((r: any, idx: number) => (
                        <div key={idx} className="px-3 py-2 text-[12px]">
                          <span className="font-medium text-foreground">{r.raisonSociale || `Ligne ${r.row}`}</span>
                          <span className="text-destructive"> — {r.error}</span>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 p-6 border-t border-border">
          {step === 'result' ? (
            <button onClick={onClose} className="px-4 py-2 text-[13px] font-medium bg-primary text-primary-foreground rounded-full hover:bg-primary/90 transition-colors">
              Fermer
            </button>
          ) : (
            <>
              <button type="button" onClick={onClose} className="px-4 py-2 text-[13px] font-medium text-foreground hover:bg-secondary rounded-full transition-colors">
                Annuler
              </button>
              {step === 'preview' && (
                <button
                  onClick={handleConfirmImport}
                  disabled={validRows.length === 0 || importMutation.isPending}
                  className="px-4 py-2 text-[13px] font-medium bg-primary text-primary-foreground rounded-full hover:bg-primary/90 transition-colors disabled:opacity-50"
                >
                  {importMutation.isPending ? 'Import en cours...' : `Importer ${validRows.length} compagnie(s)`}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================
// BULK EDIT
// ============================================================
// NOTE: intentionally limited to Pays / Forme Juridique / Statut, same as
// AssuresList — compteComptable is permanently locked, and identifiantUnique/
// resident/rne carry per-row uniqueness + cross-field business rules that
// aren't safe to blanket-apply across an arbitrary multi-select.

interface BulkEditModalProps {
  ids: string[];
  onClose: () => void;
  onDone: () => void;
}

function BulkEditModal({ ids, onClose, onDone }: BulkEditModalProps) {
  const [pays, setPays] = useState('');
  const [formeJuridique, setFormeJuridique] = useState('');
  const [applyPays, setApplyPays] = useState(false);
  const [applyForme, setApplyForme] = useState(false);
  const [statutAction, setStatutAction] = useState<'NONE' | 'ACTIVATE' | 'DEACTIVATE'>('NONE');
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: (data: any) => cedantesApi.bulkUpdate(ids, data),
    onSuccess: () => {
      onDone();
    },
    onError: (err: any) => {
      setError(err.response?.data?.message || 'Erreur lors de la mise à jour en masse.');
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const data: any = {};
    if (applyPays) data.pays = pays;
    if (applyForme) data.formeJuridique = formeJuridique;
    if (statutAction === 'ACTIVATE') data.isActive = true;
    if (statutAction === 'DEACTIVATE') data.isActive = false;

    if (Object.keys(data).length === 0) {
      setError('Sélectionnez au moins un champ à modifier.');
      return;
    }
    mutation.mutate(data);
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-card border border-border rounded-3xl shadow-[0_20px_60px_-20px_rgba(0,0,0,0.65)] w-full max-w-lg overflow-hidden">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <div>
            <h2 className="font-display text-[18px] font-bold text-foreground">Modification en masse</h2>
            <p className="text-[12px] text-muted-foreground mt-0.5">{ids.length} compagnie(s) sélectionnée(s)</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6">
          {error && (
            <div className="mb-4 p-3 bg-destructive/10 border border-destructive/20 rounded-2xl text-[13px] text-destructive">
              {error}
            </div>
          )}

          <p className="text-[12px] text-muted-foreground mb-4">
            Cochez les champs à modifier. Les champs non cochés resteront inchangés. Le compte comptable,
            l'identifiant unique et le statut résident ne sont pas modifiables en masse.
          </p>

          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={applyPays}
                onChange={(e) => setApplyPays(e.target.checked)}
                className="mt-2.5 rounded-md border-border text-primary focus:ring-ring"
              />
              <div className="flex-1">
                <label className="block text-[12px] font-medium text-foreground mb-1.5">Pays</label>
                <input
                  type="text"
                  value={pays}
                  onChange={(e) => setPays(e.target.value)}
                  disabled={!applyPays}
                  className="w-full px-3 py-2 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent disabled:bg-secondary/30 disabled:text-muted-foreground"
                />
              </div>
            </div>

            <div className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={applyForme}
                onChange={(e) => setApplyForme(e.target.checked)}
                className="mt-2.5 rounded-md border-border text-primary focus:ring-ring"
              />
              <div className="flex-1">
                <label className="block text-[12px] font-medium text-foreground mb-1.5">Forme Juridique</label>
                <input
                  type="text"
                  value={formeJuridique}
                  onChange={(e) => setFormeJuridique(e.target.value)}
                  disabled={!applyForme}
                  className="w-full px-3 py-2 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent disabled:bg-secondary/30 disabled:text-muted-foreground"
                />
              </div>
            </div>

            <div>
              <label className="block text-[12px] font-medium text-foreground mb-1.5">Statut</label>
              <div className="flex gap-1 bg-secondary rounded-full p-1">
                {(
                  [
                    { key: 'NONE', label: 'Ne pas changer' },
                    { key: 'ACTIVATE', label: 'Activer' },
                    { key: 'DEACTIVATE', label: 'Désactiver' },
                  ] as { key: typeof statutAction; label: string }[]
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setStatutAction(opt.key)}
                    className={`flex-1 px-3 py-1.5 text-[12px] font-medium rounded-full transition-colors ${
                      statutAction === opt.key ? 'bg-card text-foreground' : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 mt-6 pt-6 border-t border-border">
            <button type="button" onClick={onClose} className="px-4 py-2 text-[13px] font-medium text-foreground hover:bg-secondary rounded-full transition-colors">
              Annuler
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="px-4 py-2 text-[13px] font-medium bg-primary text-primary-foreground rounded-full hover:bg-primary/90 transition-colors disabled:opacity-50"
            >
              {mutation.isPending ? 'Application...' : `Appliquer à ${ids.length} compagnie(s)`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}