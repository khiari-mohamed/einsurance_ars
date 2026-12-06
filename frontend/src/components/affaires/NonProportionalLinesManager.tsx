import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Plus, Save, Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { traitesApi } from '../../api/traites.api';
import { affairesApi } from '../../api/affaires.api';
import type { NonProportionalLineInput, NonProportionalPlacementInput } from '../../types/traite.types';
import { formatCurrency } from '../../lib/currency';

interface LinesApi {
  getNonProportionalLines: typeof traitesApi.getNonProportionalLines;
  replaceNonProportionalLines: typeof traitesApi.replaceNonProportionalLines;
}

interface Props {
  affaireId: string;
  devise?: string;
  apiAdapter?: LinesApi;
}

const empty = (placements: NonProportionalPlacementInput[] = []): NonProportionalLineInput => ({
  priorite: 0,
  pmd: 0,
  portee: 0,
  epi: 0,
  tauxPrime: 0,
  tauxCommissionCedante: 0,
  tauxCommissionArs: 0,
  placements: placements.map((placement) => ({ ...placement })),
  installments: [],
});

const round3 = (value: number) => Math.round(value * 1000) / 1000;
const installmentAmount = (total: number, index: number, count: number) => {
  const regularAmount = round3(total / count);
  return index === count - 1
    ? round3(round3(total) - regularAmount * (count - 1))
    : regularAmount;
};

export default function NonProportionalLinesManager({
  affaireId,
  devise = 'TND',
  apiAdapter = traitesApi,
}: Props) {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<NonProportionalLineInput[]>([]);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);

  const affairQuery = useQuery({
    queryKey: ['affaire', affaireId],
    queryFn: async () => (await affairesApi.getOne(affaireId)).data,
  });
  const linesQuery = useQuery({
    queryKey: ['non-proportional-lines', affaireId],
    queryFn: () => apiAdapter.getNonProportionalLines(affaireId),
  });
  const reassureurs = affairQuery.data?.reassureurs ?? [];

  useEffect(() => {
    if (!linesQuery.data || dirty) return;
    setRows(linesQuery.data.data.map((line) => ({
      priorite: Number(line.priorite),
      pmd: Number(line.pmd),
      portee: Number(line.portee),
      epi: Number(line.epi),
      tauxPrime: Number(line.tauxPrime),
      tauxCommissionCedante: Number(line.tauxCommissionCedante),
      tauxCommissionArs: Number(line.tauxCommissionArs),
      ordre: line.ordre,
      installments: line.placements?.[0]?.installments.map((installment) => ({
        dateEcheance: installment.dateEcheance.slice(0, 10),
      })) ?? [],
      placements: reassureurs.map((reassureur) => {
        const saved = line.placements?.find((placement) => placement.reassureurId === reassureur.reassureurId);
        return {
          reassureurId: reassureur.reassureurId,
          partPct: Number(saved?.partPct ?? 0),
          tauxCommissionCedante: Number(saved?.tauxCommissionCedante ?? 0),
          tauxCommissionArs: Number(saved?.tauxCommissionArs ?? 0),
        };
      }),
    })));
  }, [linesQuery.data, dirty, reassureurs]);

  const calculations = useMemo(() => rows.map((line) => {
    const prime100 = Number(line.pmd);
    const placements = (line.placements ?? []).map((placement) => {
      const prime = prime100 * Number(placement.partPct) / 100;
      const commissionCedante = prime * Number(placement.tauxCommissionCedante ?? 0) / 100;
      const commissionArs = prime * Number(placement.tauxCommissionArs ?? 0) / 100;
      return {
        ...placement,
        prime,
        commissionCedante,
        commissionArs,
        totalDeduction: commissionCedante + commissionArs,
        netReassureur: prime - commissionCedante - commissionArs,
      };
    });
    return { prime100, placements };
  }), [rows]);

  const totals = useMemo(() => {
    const byReassureur = new Map<string, {
      prime: number;
      commissionCedante: number;
      commissionArs: number;
      totalDeduction: number;
      netReassureur: number;
    }>();
    let prime100 = 0;
    let epi = 0;
    let pmd = 0;

    calculations.forEach((calculation, index) => {
      prime100 += calculation.prime100;
      epi += Number(rows[index].epi);
      pmd += Number(rows[index].pmd);
      calculation.placements.forEach((placement) => {
        const previous = byReassureur.get(placement.reassureurId) ?? {
          prime: 0, commissionCedante: 0, commissionArs: 0, totalDeduction: 0, netReassureur: 0,
        };
        byReassureur.set(placement.reassureurId, {
          prime: previous.prime + placement.prime,
          commissionCedante: previous.commissionCedante + placement.commissionCedante,
          commissionArs: previous.commissionArs + placement.commissionArs,
          totalDeduction: previous.totalDeduction + placement.totalDeduction,
          netReassureur: previous.netReassureur + placement.netReassureur,
        });
      });
    });
    return { prime100, epi, pmd, byReassureur };
  }, [calculations, rows]);
  const missingPmd = rows.some((line) => !Number.isFinite(Number(line.pmd)) || Number(line.pmd) <= 0);

  const save = useMutation({
    mutationFn: () => {
      if (missingPmd) throw new Error('Un PMD positif est obligatoire pour chaque couche XOL.');
      return apiAdapter.replaceNonProportionalLines(affaireId, rows.map((row, index) => ({
        ...row,
        ordre: index + 1,
        placements: row.placements?.filter((placement) => placement.partPct > 0),
      })));
    },
    onSuccess: () => {
      setDirty(false);
      setError('');
      queryClient.invalidateQueries({ queryKey: ['non-proportional-lines', affaireId] });
      queryClient.invalidateQueries({ queryKey: ['affaire', affaireId] });
    },
    onError: (e: any) => setError(e.response?.data?.message || 'Erreur lors de l’enregistrement'),
  });

  const updateLine = (lineIndex: number, patch: Partial<NonProportionalLineInput>) => {
    setRows((current) => current.map((line, index) => index === lineIndex ? { ...line, ...patch } : line));
    setDirty(true);
  };
  const updatePlacement = (
    lineIndex: number,
    reassureurId: string,
    patch: Partial<NonProportionalPlacementInput>,
  ) => {
    setRows((current) => current.map((line, index) => index === lineIndex ? {
      ...line,
      placements: line.placements?.map((placement) => placement.reassureurId === reassureurId
        ? { ...placement, ...patch }
        : placement),
    } : line));
    setDirty(true);
  };

  if (linesQuery.isLoading || affairQuery.isLoading) {
    return <p className="text-[13px] text-muted-foreground">Chargement du tableau non proportionnel…</p>;
  }
  if (linesQuery.isError || affairQuery.isError) {
    return <p role="alert" className="text-[13px] text-destructive">Impossible de charger les lignes et les réassureurs de l'affaire.</p>;
  }

  const groupedColumns = 7;
  const columnsPerReinsurer = 7;
  const actionColumns = 1;
  const columnCount = groupedColumns + reassureurs.length * columnsPerReinsurer + actionColumns;

  return (
    <section className="space-y-4 rounded-2xl border border-border p-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-[14px] font-semibold">Tableau des couches non proportionnelles</h4>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Une ligne par couche et un groupe de calculs par réassureur. Un PMD positif est obligatoire pour chaque couche.
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => {
            setRows((current) => [...current, empty(reassureurs.map((reassureur) => ({
              reassureurId: reassureur.reassureurId,
              partPct: Number(reassureur.partPct),
              tauxCommissionCedante: 0,
              tauxCommissionArs: 0,
            })))]);
            setDirty(true);
          }} className="inline-flex items-center gap-1 rounded-2xl border border-border px-3 py-2 text-[12px] text-primary">
            <Plus size={14} /> Ajouter une couche
          </button>
          {dirty && (
            <button type="button" onClick={() => save.mutate()} disabled={save.isPending || missingPmd}
              className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-2 text-[12px] text-primary-foreground disabled:opacity-50">
              <Save size={13} /> {save.isPending ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          )}
        </div>
      </header>

      {error && <p role="alert" className="flex items-center gap-1 text-[12px] text-destructive"><AlertCircle size={13} />{error}</p>}
      {missingPmd && (
        <p role="alert" className="flex items-center gap-1 text-[12px] text-destructive">
          <AlertCircle size={13} /> Chaque couche XOL doit avoir un PMD strictement positif avant l’enregistrement.
        </p>
      )}

      {reassureurs.length === 0 && (
        <p className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-[12px] text-amber-900">
          Ajoutez d'abord un réassureur à l'affaire pour saisir sa part et calculer ses commissions.
        </p>
      )}

      <div className="overflow-x-auto rounded-2xl border border-border">
        <table className="min-w-max border-collapse text-[11px]">
          <thead>
            <tr className="bg-muted/70">
              <th colSpan={groupedColumns} className="border-b border-r border-border px-2 py-2 text-left">Couche / prime 100%</th>
              {reassureurs.map((reassureur) => (
                <th key={reassureur.reassureurId} colSpan={columnsPerReinsurer}
                  className="border-b border-r border-border px-2 py-2 text-center">
                  {reassureur.reassureur.code} — {reassureur.reassureur.raisonSociale}
                </th>
              ))}
              <th rowSpan={2} className="border-b border-border px-2 py-2">Actions</th>
            </tr>
            <tr className="bg-muted/40">
              <th className="border-r border-border px-2 py-2 text-left">Couche</th>
              <th className="px-2 py-2 text-right">Priorité</th>
              <th className="px-2 py-2 text-right">PMD</th>
              <th className="px-2 py-2 text-right">Portée</th>
              <th className="px-2 py-2 text-right">EPI</th>
              <th className="px-2 py-2 text-right">Taux prime %</th>
              <th className="border-r border-border px-2 py-2 text-right">Prime 100%</th>
              {reassureurs.map((reassureur) => (
                ['Ordre %', 'Cédante %', 'Com. cédante', 'ARS %', 'Com. courtage', 'Total déduction', 'Net réassureur']
                  .map((label) => (
                    <th key={`${reassureur.reassureurId}-${label}`} className="border-r border-border px-2 py-2 text-right whitespace-nowrap">
                      {label}
                    </th>
                  ))
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((line, lineIndex) => {
              const calculatedLine = calculations[lineIndex];
              return (
                <tr key={lineIndex} className="border-t border-border align-top hover:bg-muted/20">
                  <th className="border-r border-border px-2 py-2 text-left font-semibold">Couche {lineIndex + 1}</th>
                  {([
                    ['priorite', 'Priorité'],
                    ['pmd', 'PMD'],
                    ['portee', 'Portée'],
                    ['epi', 'EPI'],
                    ['tauxPrime', 'Taux prime'],
                  ] as const).map(([field, label]) => (
                    <td key={field} className="px-1 py-2">
                      <label className="sr-only">{label}, couche {lineIndex + 1}</label>
                      <input type="number" min={field === 'pmd' ? '0.001' : '0'} max={field === 'tauxPrime' ? 100 : undefined}
                        required={field === 'pmd'} aria-invalid={field === 'pmd' && Number(line.pmd) <= 0}
                        step="0.001" value={line[field] ?? 0}
                        onChange={(event) => updateLine(lineIndex, { [field]: Number(event.target.value) || 0 })}
                        className="w-24 rounded-xl border border-border bg-background px-2 py-1.5 text-right" />
                    </td>
                  ))}
                  <td className="border-r border-border px-2 py-2 text-right font-medium whitespace-nowrap">
                    {formatCurrency(calculatedLine.prime100, devise)}
                  </td>
                  {reassureurs.map((reassureur) => {
                    const placement = line.placements?.find((item) => item.reassureurId === reassureur.reassureurId);
                    const computed = calculatedLine.placements.find((item) => item.reassureurId === reassureur.reassureurId);
                    if (!placement || !computed) {
                      return Array.from({ length: columnsPerReinsurer }, (_, index) => (
                        <td key={`${reassureur.reassureurId}-${index}`} className="border-r border-border px-2 py-2 text-center text-muted-foreground">—</td>
                      ));
                    }
                    return (
                      [
                        <td key={`${reassureur.reassureurId}-share`} className="border-r border-border p-1">
                          <input aria-label={`Part d'ordre ${reassureur.reassureur.code}, couche ${lineIndex + 1}`}
                            type="number" min="0" max="100" step="0.001" value={placement.partPct}
                            onChange={(event) => updatePlacement(lineIndex, reassureur.reassureurId, { partPct: Number(event.target.value) || 0 })}
                            className="w-20 rounded-xl border border-border bg-background px-2 py-1.5 text-right" />
                        </td>,
                        <td key={`${reassureur.reassureurId}-cedante-rate`} className="border-r border-border p-1">
                          <input aria-label={`Taux cédante ${reassureur.reassureur.code}, couche ${lineIndex + 1}`}
                            type="number" min="0" max="100" step="0.001" value={placement.tauxCommissionCedante ?? 0}
                            onChange={(event) => updatePlacement(lineIndex, reassureur.reassureurId, { tauxCommissionCedante: Number(event.target.value) || 0 })}
                            className="w-20 rounded-xl border border-border bg-background px-2 py-1.5 text-right" />
                        </td>,
                        <td key={`${reassureur.reassureurId}-cedante-commission`} className="border-r border-border px-2 py-2 text-right whitespace-nowrap">
                          {formatCurrency(computed.commissionCedante, devise)}
                        </td>,
                        <td key={`${reassureur.reassureurId}-ars-rate`} className="border-r border-border p-1">
                          <input aria-label={`Taux ARS ${reassureur.reassureur.code}, couche ${lineIndex + 1}`}
                            type="number" min="0" max="100" step="0.001" value={placement.tauxCommissionArs ?? 0}
                            onChange={(event) => updatePlacement(lineIndex, reassureur.reassureurId, { tauxCommissionArs: Number(event.target.value) || 0 })}
                            className="w-20 rounded-xl border border-border bg-background px-2 py-1.5 text-right" />
                        </td>,
                        <td key={`${reassureur.reassureurId}-ars-commission`} className="border-r border-border px-2 py-2 text-right whitespace-nowrap">
                          {formatCurrency(computed.commissionArs, devise)}
                        </td>,
                        <td key={`${reassureur.reassureurId}-deduction`} className="border-r border-border px-2 py-2 text-right whitespace-nowrap font-medium">
                          {formatCurrency(computed.totalDeduction, devise)}
                        </td>,
                        <td key={`${reassureur.reassureurId}-net`} className="border-r border-border px-2 py-2 text-right whitespace-nowrap font-semibold text-primary">
                          {formatCurrency(computed.netReassureur, devise)}
                        </td>,
                      ]
                    );
                  })}
                  <td className="px-2 py-2 text-center">
                    <button type="button" aria-label={`Supprimer la couche ${lineIndex + 1}`}
                      onClick={() => {
                        setRows((current) => current.filter((_, index) => index !== lineIndex));
                        setDirty(true);
                      }} className="text-destructive">
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr><td colSpan={columnCount} className="px-4 py-8 text-center text-muted-foreground">
                Aucune couche. Cliquez sur « Ajouter une couche » pour commencer.
              </td></tr>
            )}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-border bg-muted/60 font-semibold">
                <td colSpan={4} className="px-2 py-2 text-left">TOTAL / GLOBAL</td>
                <td className="px-2 py-2 text-right">{formatCurrency(totals.epi, devise)}</td>
                <td className="px-2 py-2 text-right">—</td>
                <td className="border-r border-border px-2 py-2 text-right">{formatCurrency(totals.prime100, devise)}</td>
                {reassureurs.map((reassureur) => {
                  const total = totals.byReassureur.get(reassureur.reassureurId);
                  return (
                    [
                      <td key={`${reassureur.reassureurId}-total-share`} className="border-r border-border px-2 py-2 text-right">—</td>,
                      <td key={`${reassureur.reassureurId}-total-cedante-rate`} className="border-r border-border px-2 py-2 text-right">—</td>,
                      <td key={`${reassureur.reassureurId}-total-cedante`} className="border-r border-border px-2 py-2 text-right whitespace-nowrap">{formatCurrency(total?.commissionCedante ?? 0, devise)}</td>,
                      <td key={`${reassureur.reassureurId}-total-ars-rate`} className="border-r border-border px-2 py-2 text-right">—</td>,
                      <td key={`${reassureur.reassureurId}-total-ars`} className="border-r border-border px-2 py-2 text-right whitespace-nowrap">{formatCurrency(total?.commissionArs ?? 0, devise)}</td>,
                      <td key={`${reassureur.reassureurId}-total-deduction`} className="border-r border-border px-2 py-2 text-right whitespace-nowrap">{formatCurrency(total?.totalDeduction ?? 0, devise)}</td>,
                      <td key={`${reassureur.reassureurId}-total-net`} className="border-r border-border px-2 py-2 text-right whitespace-nowrap text-primary">{formatCurrency(total?.netReassureur ?? 0, devise)}</td>,
                    ]
                  );
                })}
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {rows.map((line, lineIndex) => (
        <div key={`installments-${lineIndex}`} className="space-y-2 rounded-2xl border border-border px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-[11px]">Tranches — couche {lineIndex + 1}</strong>
            <button type="button" onClick={() => updateLine(lineIndex, {
              installments: [...(line.installments ?? []), { dateEcheance: '' }],
            })} className="inline-flex items-center gap-1 text-[11px] text-primary">
              <Plus size={12} /> Ajouter tranche
            </button>
          </div>
          {(line.installments ?? []).map((installment, installmentIndex) => {
            const installmentCount = line.installments?.length ?? 1;
            return (
              <div key={installmentIndex} className="flex flex-wrap items-center gap-3 rounded-2xl bg-muted/30 px-2 py-2">
                <label className="text-[11px] text-muted-foreground">Échéance {installmentIndex + 1}</label>
                <input aria-label={`Date d'échéance, tranche ${installmentIndex + 1}, couche ${lineIndex + 1}`}
                  type="date" value={installment.dateEcheance}
                  onChange={(event) => updateLine(lineIndex, {
                    installments: line.installments?.map((item, index) => index === installmentIndex
                      ? { dateEcheance: event.target.value }
                      : item),
                  })}
                  className="rounded-full border border-border bg-background px-2 py-1 text-[11px]" />
                <button type="button" aria-label={`Supprimer la tranche ${installmentIndex + 1} de la couche ${lineIndex + 1}`}
                  onClick={() => updateLine(lineIndex, {
                    installments: line.installments?.filter((_, index) => index !== installmentIndex),
                  })} className="text-destructive"><Trash2 size={12} /></button>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {calculations[lineIndex].placements.map((placement) => {
                    const reinsurer = reassureurs.find((item) => item.reassureurId === placement.reassureurId);
                    const premium = installmentAmount(placement.prime, installmentIndex, installmentCount);
                    const cedante = installmentAmount(placement.commissionCedante, installmentIndex, installmentCount);
                    const ars = installmentAmount(placement.commissionArs, installmentIndex, installmentCount);
                    return (
                      <span key={placement.reassureurId} className="text-[10px] text-muted-foreground whitespace-nowrap">
                        {reinsurer?.reassureur.code ?? 'Réassureur'}: prime {formatCurrency(premium, devise)}
                        {' · '}déduction {formatCurrency(cedante + ars, devise)}
                        {' · '}net {formatCurrency(premium - cedante - ars, devise)}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {line.installments?.length === 0 && (
            <p className="text-[10px] text-muted-foreground">Ajoutez des échéances pour afficher le calcul de chaque tranche.</p>
          )}
        </div>
      ))}
    </section>
  );
}
