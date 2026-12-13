import { CommissionMode } from '../../types/affaire.types';
import {
  computeNonProportionalRubriques,
  type NonProportionalLayerSummaryInput,
} from '../../lib/affaire-calc';

interface ReassureurOption {
  id: string;
  raisonSociale: string;
  code?: string;
}

interface Props {
  lines: NonProportionalLayerSummaryInput[];
  reassureurs?: ReassureurOption[];
  currency: string;
}

const money = new Intl.NumberFormat('fr-TN', {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
const percent = new Intl.NumberFormat('fr-TN', {
  maximumFractionDigits: 4,
});

export default function NonProportionalLayersSummary({
  lines,
  reassureurs = [],
  currency,
}: Props) {
  const layers = computeNonProportionalRubriques(lines);
  const formatMoney = (value: number) => `${money.format(value)} ${currency}`;

  if (layers.length === 0) {
    return <p className="text-[13px] text-muted-foreground">Aucune couche XOL.</p>;
  }

  return (
    <div className="space-y-4">
      {layers.map((layer, layerIndex) => {
        const source = lines[layerIndex];
        return (
          <section key={layer.key} className="overflow-hidden rounded-2xl border border-border">
            <header className="flex flex-wrap items-start justify-between gap-3 bg-secondary/40 p-3">
              <div>
                <h4 className="text-[13px] font-semibold text-foreground">Couche {layerIndex + 1}</h4>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Priorité {money.format(layer.priorite)} · PMD {formatMoney(layer.pmd)} · Portée {formatMoney(layer.portee)}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {layer.epi != null && layer.tauxPrime != null
                    ? `EPI ${formatMoney(Number(layer.epi))} × taux ${percent.format(Number(layer.tauxPrime))}%`
                    : 'Prime annuelle convenue'}
                </p>
              </div>
              <div className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-right">
                <p className="text-[10px] font-medium uppercase text-blue-800">Prime annuelle calculée</p>
                <p className="text-[13px] font-semibold text-blue-900">{formatMoney(layer.primeAnnuelle)}</p>
              </div>
            </header>

            {layer.placements.length === 0 ? (
              <p className="p-3 text-[12px] text-muted-foreground">Aucun réassureur affecté à cette couche.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1080px]">
                  <thead className="border-b border-border">
                    <tr>
                      <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase text-muted-foreground">Réassureur</th>
                      <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase text-muted-foreground">Part placée</th>
                      <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase text-muted-foreground">Prime cédée</th>
                      <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase text-muted-foreground">Commission cédante</th>
                      <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase text-muted-foreground">Courtage ARS</th>
                      <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase text-muted-foreground">Prime nette cédante</th>
                      <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase text-muted-foreground">Prime nette réassureur</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {layer.placements.map((placement, placementIndex) => {
                      const sourcePlacement = source.placements?.[placementIndex];
                      const option = reassureurs.find((item) => item.id === placement.reassureurId);
                      const name = sourcePlacement?.reassureur?.raisonSociale ?? option?.raisonSociale ?? '—';
                      const code = sourcePlacement?.reassureur?.code ?? option?.code;
                      return (
                        <tr key={placement.key}>
                          <td className="px-3 py-2 text-[12px] text-foreground">
                            {name}
                            {code && <span className="ml-1 font-mono text-muted-foreground">({code})</span>}
                            {placement.isLeader && <span className="ml-2 rounded-full border border-border px-1.5 py-0.5 text-[10px]">Leader</span>}
                          </td>
                          <td className="px-3 py-2 text-right text-[12px] tabular-nums">{percent.format(placement.partPct)}%</td>
                          <td className="px-3 py-2 text-right text-[12px] tabular-nums">{formatMoney(placement.primePourOrdre)}</td>
                          <td className="px-3 py-2 text-right text-[12px] tabular-nums">
                            {formatMoney(placement.commissionCedante)}
                            <span className="ml-1 text-muted-foreground">({percent.format(placement.tauxCommissionCedante)}%)</span>
                          </td>
                          <td className="px-3 py-2 text-right text-[12px] tabular-nums">
                            {formatMoney(placement.commissionArs)}
                            <span className="ml-1 text-muted-foreground">
                              ({placement.commissionMode === CommissionMode.FORFAITAIRE
                                ? 'Forfait'
                                : `${percent.format(placement.tauxCommissionArs ?? 0)}%`})
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right text-[12px] tabular-nums">{formatMoney(placement.primeNetteCedante)}</td>
                          <td className="px-3 py-2 text-right text-[12px] font-medium tabular-nums">{formatMoney(placement.primeNetteReassureur)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="border-t border-border bg-secondary/40 font-semibold">
                    <tr>
                      <td className="px-3 py-2 text-[12px]">Total couche</td>
                      <td className="px-3 py-2 text-right text-[12px] tabular-nums">{percent.format(layer.totals.partPct)}%</td>
                      <td className="px-3 py-2 text-right text-[12px] tabular-nums">{formatMoney(layer.totals.primePourOrdre)}</td>
                      <td className="px-3 py-2 text-right text-[12px] tabular-nums">{formatMoney(layer.totals.commissionCedante)}</td>
                      <td className="px-3 py-2 text-right text-[12px] tabular-nums">{formatMoney(layer.totals.commissionArs)}</td>
                      <td className="px-3 py-2 text-right text-[12px] tabular-nums">{formatMoney(layer.totals.primeNetteCedante)}</td>
                      <td className="px-3 py-2 text-right text-[12px] tabular-nums">{formatMoney(layer.totals.primeNetteReassureur)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
