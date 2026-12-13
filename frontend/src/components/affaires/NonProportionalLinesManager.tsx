import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Plus, Save, Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { traitesApi } from '../../api/traites.api';
import DecimalInput from '../ui/DecimalInput';
import ReferenceSelect from '../ui/ReferenceSelect';
import type {
  NonProportionalLineInput,
  NonProportionalPlacementInput,
} from '../../types/affaire.types';
import { CommissionMode } from '../../types/affaire.types';
import { formatCurrency } from '../../lib/currency';
import { nonProportionalPremiumBase } from '../../lib/affaire-calc';

interface LinesApi {
  getNonProportionalLines: typeof traitesApi.getNonProportionalLines;
  replaceNonProportionalLines: typeof traitesApi.replaceNonProportionalLines;
}

interface Props {
  affaireId: string;
  devise?: string;
  apiAdapter?: LinesApi;
}

const emptyLine = (): NonProportionalLineInput => ({
  priorite: 0,
  pmd: 0,
  portee: 0,
  epi: null,
  tauxPrime: null,
  primeAnnuelle: null,
  placements: [],
  installments: [],
});

const emptyPlacement = (): NonProportionalPlacementInput => ({
  reassureurId: '',
  partPct: 0,
  commissionMode: CommissionMode.CALCULABLE,
  tauxCommissionArs: 0,
});

export default function NonProportionalLinesManager({
  affaireId,
  devise = 'TND',
  apiAdapter = traitesApi,
}: Props) {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<NonProportionalLineInput[]>([]);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');

  const linesQuery = useQuery({
    queryKey: ['non-proportional-lines', affaireId],
    queryFn: () => apiAdapter.getNonProportionalLines(affaireId),
  });

  useEffect(() => {
    if (!linesQuery.data || dirty) return;
    setRows(linesQuery.data.data.map((line) => ({
      priorite: Number(line.priorite),
      pmd: Number(line.pmd),
      portee: Number(line.portee),
      epi: line.epi == null ? null : Number(line.epi),
      tauxPrime: line.tauxPrime == null ? null : Number(line.tauxPrime),
      primeAnnuelle: line.primeAnnuelle == null ? null : Number(line.primeAnnuelle),
      ordre: line.ordre,
      installments: (() => {
        const placements = line.placements ?? [];
        const totalPlacedPremium = placements.reduce(
          (sum, placement) => sum + Number(placement.primePourOrdre ?? 0),
          0,
        );
        return placements[0]?.installments?.map((installment) => {
          const tranchePremium = placements.reduce((sum, placement) => {
            const matchingInstallment = placement.installments?.find(
              (candidate) => candidate.numeroTranche === installment.numeroTranche,
            );
            return sum + Number(matchingInstallment?.primeBrute ?? 0);
          }, 0);
          return {
            dateEcheance: installment.dateEcheance.slice(0, 10),
            tauxTranche: totalPlacedPremium > 0
              ? tranchePremium / totalPlacedPremium * 100
              : undefined,
          };
        }) ?? [];
      })(),
      placements: line.placements?.map((placement) => ({
        reassureurId: placement.reassureurId,
        partPct: Number(placement.partPct),
        isLeader: placement.isLeader,
        commissionMode: placement.commissionMode ?? CommissionMode.CALCULABLE,
        commissionForfait: placement.commissionForfait == null
          ? undefined
          : Number(placement.commissionForfait),
        tauxCommissionCedante: placement.tauxCommissionCedante == null
          ? undefined
          : Number(placement.tauxCommissionCedante),
        tauxCommissionArs: placement.tauxCommissionArs == null
          ? undefined
          : Number(placement.tauxCommissionArs),
      })) ?? [],
    })));
  }, [linesQuery.data, dirty]);

  const calculations = useMemo(() => rows.map((line) => {
    const premium = nonProportionalPremiumBase(line);
    return {
      premium,
      placements: (line.placements ?? []).map((placement) => {
        const prime = premium * Number(placement.partPct) / 100;
        const commissionCedante = placement.tauxCommissionCedante == null
          ? 0
          : prime * Number(placement.tauxCommissionCedante) / 100;
        const commissionArs = placement.commissionMode === CommissionMode.FORFAITAIRE
          ? Number(placement.commissionForfait ?? 0)
          : prime * Number(placement.tauxCommissionArs ?? 0) / 100;
        return {
          ...placement,
          prime,
          commissionCedante,
          commissionArs,
          netReassureur: prime - commissionCedante - commissionArs,
        };
      }),
    };
  }), [rows]);

  const totals = useMemo(() => calculations.reduce((result, calculation) => ({
    premium: result.premium + calculation.premium,
    commissionCedante: result.commissionCedante + calculation.placements.reduce(
      (sum, placement) => sum + placement.commissionCedante,
      0,
    ),
    commissionArs: result.commissionArs + calculation.placements.reduce(
      (sum, placement) => sum + placement.commissionArs,
      0,
    ),
    netReassureur: result.netReassureur + calculation.placements.reduce(
      (sum, placement) => sum + placement.netReassureur,
      0,
    ),
  }), { premium: 0, commissionCedante: 0, commissionArs: 0, netReassureur: 0 }), [calculations]);

  const validationError = useMemo(() => {
    for (const [lineIndex, line] of rows.entries()) {
      if (!(line.pmd > 0)) return `La couche ${lineIndex + 1} doit avoir un PMD positif.`;
      if (!(line.portee > 0)) return `La couche ${lineIndex + 1} doit avoir une portée positive.`;
      const hasEpiRate = line.epi != null && line.tauxPrime != null;
      if (!hasEpiRate && !(Number(line.primeAnnuelle) > 0)) {
        return `La couche ${lineIndex + 1} doit avoir EPI + taux ou une prime annuelle convenue.`;
      }
      if (hasEpiRate && line.primeAnnuelle != null
        && Math.abs(Number(line.primeAnnuelle) - Number(line.epi) * Number(line.tauxPrime) / 100) > 0.001) {
        return `La prime annuelle de la couche ${lineIndex + 1} ne correspond pas à EPI × taux.`;
      }
      const placements = line.placements ?? [];
      if (placements.reduce((sum, placement) => sum + placement.partPct, 0) > 100.0001) {
        return `La somme des parts de la couche ${lineIndex + 1} ne peut pas dépasser 100%.`;
      }
      if (placements.some((placement) => !placement.reassureurId)) {
        return `Chaque placement de la couche ${lineIndex + 1} doit avoir un réassureur.`;
      }
      const installments = line.installments ?? [];
      if (installments.some((installment, index) =>
        index > 0 && installment.dateEcheance <= installments[index - 1].dateEcheance
      )) {
        return `Les dates de tranche de la couche ${lineIndex + 1} doivent être strictement croissantes.`;
      }
      const rates = installments.filter((installment) => installment.tauxTranche != null);
      if (rates.length > 0 && rates.length !== installments.length) {
        return `Les taux de tranche de la couche ${lineIndex + 1} doivent être renseignés sur toutes les tranches.`;
      }
      if (rates.length === installments.length && installments.length > 0
        && Math.abs(rates.reduce((sum, installment) => sum + Number(installment.tauxTranche), 0) - 100) > 0.0001) {
        return `La somme des taux de tranche de la couche ${lineIndex + 1} doit être 100%.`;
      }
    }
    return '';
  }, [rows]);

  const save = useMutation({
    mutationFn: () => {
      if (validationError) throw new Error(validationError);
      return apiAdapter.replaceNonProportionalLines(affaireId, rows.map((line, index) => ({
        ...line,
        ordre: index + 1,
        placements: (line.placements ?? []).filter((placement) => placement.reassureurId),
      })));
    },
    onSuccess: () => {
      setDirty(false);
      setError('');
      queryClient.invalidateQueries({ queryKey: ['non-proportional-lines', affaireId] });
      queryClient.invalidateQueries({ queryKey: ['affaire', affaireId] });
    },
    onError: (mutationError: any) =>
      setError(mutationError.response?.data?.message || mutationError.message || 'Erreur lors de l’enregistrement'),
  });

  const updateLine = (index: number, patch: Partial<NonProportionalLineInput>) => {
    setRows((current) => current.map((line, lineIndex) =>
      lineIndex === index ? { ...line, ...patch } : line
    ));
    setDirty(true);
  };

  const updatePlacement = (
    lineIndex: number,
    placementIndex: number,
    patch: Partial<NonProportionalPlacementInput>,
  ) => {
    setRows((current) => current.map((line, index) => index === lineIndex
      ? {
          ...line,
          placements: (line.placements ?? []).map((placement, placementIdx) =>
            placementIdx === placementIndex ? { ...placement, ...patch } : placement
          ),
        }
      : line
    ));
    setDirty(true);
  };

  if (linesQuery.isLoading) {
    return <p className="text-[13px] text-muted-foreground">Chargement des couches non proportionnelles…</p>;
  }
  if (linesQuery.isError) {
    return <p role="alert" className="text-[13px] text-destructive">Impossible de charger les couches XOL.</p>;
  }

  return (
    <section className="space-y-4 rounded-2xl border border-border p-4">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h4 className="text-[14px] font-semibold">Couches non proportionnelles</h4>
          <p className="text-[11px] text-muted-foreground">
            Prime annuelle = EPI × taux, ou prime annuelle convenue. Le PMD reste distinct.
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => {
            setRows((current) => [...current, emptyLine()]);
            setDirty(true);
          }} className="inline-flex items-center gap-1 rounded-2xl border border-border px-3 py-2 text-[12px] text-primary">
            <Plus size={14} /> Ajouter une couche
          </button>
          {dirty && (
            <button type="button" onClick={() => save.mutate()} disabled={save.isPending || !!validationError}
              className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-2 text-[12px] text-primary-foreground disabled:opacity-50">
              <Save size={13} /> {save.isPending ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          )}
        </div>
      </header>

      {(error || validationError) && (
        <p role="alert" className="flex items-center gap-1 text-[12px] text-destructive">
          <AlertCircle size={13} /> {error || validationError}
        </p>
      )}

      {rows.map((line, lineIndex) => (
        <section key={lineIndex} className="space-y-3 rounded-2xl border border-border p-4">
          <div className="flex items-center justify-between">
            <strong className="text-[13px]">Couche {lineIndex + 1}</strong>
            <button type="button" onClick={() => {
              setRows((current) => current.filter((_, index) => index !== lineIndex));
              setDirty(true);
            }} className="rounded-full p-2 text-destructive hover:bg-destructive/10">
              <Trash2 size={14} />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-[12px] text-muted-foreground">Priorité
              <DecimalInput value={line.priorite}
                onChange={(amount) => updateLine(lineIndex, { priorite: amount ?? 0 })}
                className="mt-1 w-full rounded-2xl border border-border px-3 py-2" />
            </label>
            <label className="text-[12px] text-muted-foreground">PMD *
              <DecimalInput value={line.pmd || undefined}
                onChange={(amount) => updateLine(lineIndex, { pmd: amount ?? 0 })}
                className="mt-1 w-full rounded-2xl border border-border px-3 py-2" />
            </label>
            <label className="text-[12px] text-muted-foreground">Portée *
              <DecimalInput value={line.portee || undefined}
                onChange={(amount) => updateLine(lineIndex, { portee: amount ?? 0 })}
                className="mt-1 w-full rounded-2xl border border-border px-3 py-2" />
            </label>
            <label className="text-[12px] text-muted-foreground">EPI
              <DecimalInput value={line.epi ?? undefined}
                onChange={(amount) => updateLine(lineIndex, { epi: amount ?? null })}
                className="mt-1 w-full rounded-2xl border border-border px-3 py-2" />
            </label>
            <label className="text-[12px] text-muted-foreground">Taux prime (%)
              <DecimalInput value={line.tauxPrime ?? undefined}
                onChange={(amount) => updateLine(lineIndex, { tauxPrime: amount ?? null })}
                className="mt-1 w-full rounded-2xl border border-border px-3 py-2" />
            </label>
            <label className="col-span-2 text-[12px] text-muted-foreground">Prime annuelle convenue (alternative)
              <DecimalInput value={line.primeAnnuelle ?? undefined}
                onChange={(amount) => updateLine(lineIndex, { primeAnnuelle: amount ?? null })}
                className="mt-1 w-full rounded-2xl border border-border px-3 py-2" />
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <strong className="text-[12px]">Réassureurs de la couche</strong>
              <button type="button" onClick={() => updateLine(lineIndex, {
                placements: [...(line.placements ?? []), emptyPlacement()],
              })} className="inline-flex items-center gap-1 text-[12px] text-primary">
                <Plus size={13} /> Ajouter
              </button>
            </div>
            {(line.placements ?? []).map((placement, placementIndex) => (
              <div key={placementIndex} className="grid grid-cols-1 gap-2 rounded-xl bg-muted/30 p-2 md:grid-cols-2">
                <div className="md:col-span-2">
                  <ReferenceSelect kind="reassureur" value={placement.reassureurId}
                    onChange={(id) => updatePlacement(lineIndex, placementIndex, { reassureurId: id })} />
                </div>
                <DecimalInput value={placement.partPct || undefined}
                  onChange={(amount) => updatePlacement(lineIndex, placementIndex, { partPct: amount ?? 0 })}
                  placeholder="Part %" />
                <DecimalInput value={placement.tauxCommissionCedante ?? undefined}
                  onChange={(amount) => updatePlacement(lineIndex, placementIndex, { tauxCommissionCedante: amount ?? 0 })}
                  placeholder="Cédante %" />
                <select value={placement.commissionMode ?? CommissionMode.CALCULABLE}
                  onChange={(event) => updatePlacement(lineIndex, placementIndex, {
                    commissionMode: event.target.value as CommissionMode,
                  })}
                  className="rounded-xl border border-border bg-background px-2 py-1">
                  <option value={CommissionMode.CALCULABLE}>Calculable</option>
                  <option value={CommissionMode.FORFAITAIRE}>Forfaitaire</option>
                </select>
                {placement.commissionMode === CommissionMode.FORFAITAIRE ? (
                  <DecimalInput value={placement.commissionForfait ?? undefined}
                    onChange={(amount) => updatePlacement(lineIndex, placementIndex, { commissionForfait: amount ?? null })}
                    placeholder="Courtage forfait" />
                ) : (
                  <DecimalInput value={placement.tauxCommissionArs ?? undefined}
                    onChange={(amount) => updatePlacement(lineIndex, placementIndex, { tauxCommissionArs: amount ?? 0 })}
                    placeholder="Taux ARS %" />
                )}
                <label className="flex items-center gap-2 px-2" title="Leader">
                  <input type="checkbox" checked={placement.isLeader ?? false}
                    onChange={(event) => updatePlacement(lineIndex, placementIndex, {
                      isLeader: event.target.checked,
                    })}
                    aria-label="Leader de la couche" />
                  <span className="text-[11px] text-muted-foreground">Leader</span>
                </label>
                <button type="button" onClick={() => updateLine(lineIndex, {
                  placements: (line.placements ?? []).filter((_, index) => index !== placementIndex),
                })} className="justify-self-end rounded-full p-2 text-destructive hover:bg-destructive/10">
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <strong className="text-[12px]">Échéancier de la couche</strong>
              <button type="button" onClick={() => updateLine(lineIndex, {
                installments: [...(line.installments ?? []), { dateEcheance: '' }],
              })} className="inline-flex items-center gap-1 text-[12px] text-primary">
                <Plus size={13} /> Ajouter une tranche
              </button>
            </div>
            {(line.installments ?? []).map((installment, installmentIndex) => (
              <div key={installmentIndex} className="grid grid-cols-12 gap-2 rounded-xl bg-muted/30 p-2">
                <input type="date" value={installment.dateEcheance}
                  onChange={(event) => updateLine(lineIndex, {
                    installments: (line.installments ?? []).map((item, index) =>
                      index === installmentIndex
                        ? { ...item, dateEcheance: event.target.value }
                        : item
                    ),
                  })}
                  className="col-span-6 rounded-xl border border-border bg-background px-2 py-1" />
                <DecimalInput value={installment.tauxTranche ?? undefined}
                  onChange={(amount) => updateLine(lineIndex, {
                    installments: (line.installments ?? []).map((item, index) =>
                      index === installmentIndex
                        ? { ...item, tauxTranche: amount ?? undefined }
                        : item
                    ),
                  })}
                  placeholder="Taux tranche %" className="col-span-5" />
                <button type="button" onClick={() => updateLine(lineIndex, {
                  installments: (line.installments ?? []).filter((_, index) => index !== installmentIndex),
                })} className="col-span-1 rounded-full p-2 text-destructive hover:bg-destructive/10">
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          <div className="rounded-2xl border border-blue-200 bg-blue-50 px-3 py-2">
            <p className="text-[11px] font-medium text-blue-800">Prime annuelle calculée</p>
            <p className="mt-1 text-[14px] font-semibold text-blue-900">{nonProportionalPremiumBase(line).toFixed(3)} {devise}</p>
          </div>
        </section>
      ))}

      {rows.length > 0 && (
        <div className="grid grid-cols-4 gap-2 rounded-2xl bg-muted/40 p-3 text-[12px]">
          <div><span className="text-muted-foreground">Prime annuelle</span><strong className="block">{formatCurrency(totals.premium, devise)}</strong></div>
          <div><span className="text-muted-foreground">Commission cédante</span><strong className="block">{formatCurrency(totals.commissionCedante, devise)}</strong></div>
          <div><span className="text-muted-foreground">Commission ARS</span><strong className="block">{formatCurrency(totals.commissionArs, devise)}</strong></div>
          <div><span className="text-muted-foreground">Net réassureurs</span><strong className="block">{formatCurrency(totals.netReassureur, devise)}</strong></div>
        </div>
      )}
    </section>
  );
}
