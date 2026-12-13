import { Plus, Trash2 } from 'lucide-react';
import DecimalInput from '../ui/DecimalInput';
import ReferenceSelect from '../ui/ReferenceSelect';
import {
  CommissionMode,
  type NonProportionalLineInput,
  type NonProportionalPlacementInput,
} from '../../types/affaire.types';
import { nonProportionalPremiumBase } from '../../lib/affaire-calc';

interface Props {
  value: NonProportionalLineInput[];
  onChange: (value: NonProportionalLineInput[]) => void;
  currency?: string;
}

const emptyPlacement = (): NonProportionalPlacementInput => ({
  reassureurId: '',
  partPct: 0,
  commissionMode: CommissionMode.CALCULABLE,
  tauxCommissionArs: 0,
});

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

export default function NonProportionalLinesEditor({ value, onChange, currency = 'TND' }: Props) {
  const updateLine = (index: number, patch: Partial<NonProportionalLineInput>) =>
    onChange(value.map((line, lineIndex) => lineIndex === index ? { ...line, ...patch } : line));

  const updatePlacement = (
    lineIndex: number,
    placementIndex: number,
    patch: Partial<NonProportionalPlacementInput>,
  ) => {
    const lines = value.map((line, index) => {
      if (index !== lineIndex) return line;
      return {
        ...line,
        placements: (line.placements ?? []).map((placement, placementIdx) =>
          placementIdx === placementIndex ? { ...placement, ...patch } : placement
        ),
      };
    });
    onChange(lines);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h4 className="text-[13px] font-semibold text-foreground">Couches non proportionnelles</h4>
          <p className="text-[11px] text-muted-foreground">
            Chaque couche possède sa prime annuelle, son PMD, sa portée et ses réassureurs.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onChange([...value, emptyLine()])}
          className="inline-flex items-center gap-1 text-[12px] font-medium text-primary"
        >
          <Plus size={14} /> Ajouter une couche
        </button>
      </div>

      {value.map((line, lineIndex) => {
        const premium = nonProportionalPremiumBase(line);
        return (
          <section key={lineIndex} className="space-y-3 rounded-2xl border border-border p-4">
            <div className="flex items-center justify-between">
              <strong className="text-[13px]">Couche {lineIndex + 1}</strong>
              <button
                type="button"
                aria-label={`Supprimer la couche ${lineIndex + 1}`}
                onClick={() => onChange(value.filter((_, index) => index !== lineIndex))}
                className="rounded-full p-2 text-destructive hover:bg-destructive/10"
              >
                <Trash2 size={14} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="text-[12px] text-muted-foreground">
                Priorité
                <DecimalInput value={line.priorite}
                  onChange={(amount) => updateLine(lineIndex, { priorite: amount ?? 0 })}
                  className="mt-1 w-full rounded-2xl border border-border bg-background px-3 py-2" />
              </label>
              <label className="text-[12px] text-muted-foreground">
                PMD *
                <DecimalInput value={line.pmd || undefined}
                  onChange={(amount) => updateLine(lineIndex, { pmd: amount ?? 0 })}
                  className="mt-1 w-full rounded-2xl border border-border bg-background px-3 py-2" />
              </label>
              <label className="text-[12px] text-muted-foreground">
                Portée *
                <DecimalInput value={line.portee || undefined}
                  onChange={(amount) => updateLine(lineIndex, { portee: amount ?? 0 })}
                  className="mt-1 w-full rounded-2xl border border-border bg-background px-3 py-2" />
              </label>
              <label className="text-[12px] text-muted-foreground">
                EPI
                <DecimalInput value={line.epi ?? undefined}
                  onChange={(amount) => updateLine(lineIndex, { epi: amount ?? null })}
                  className="mt-1 w-full rounded-2xl border border-border bg-background px-3 py-2" />
              </label>
              <label className="text-[12px] text-muted-foreground">
                Taux de prime (%)
                <DecimalInput value={line.tauxPrime ?? undefined}
                  onChange={(amount) => updateLine(lineIndex, { tauxPrime: amount ?? null })}
                  className="mt-1 w-full rounded-2xl border border-border bg-background px-3 py-2" />
              </label>
              <label className="col-span-2 text-[12px] text-muted-foreground">
                Prime annuelle convenue (alternative à EPI × taux)
                <DecimalInput value={line.primeAnnuelle ?? undefined}
                  onChange={(amount) => updateLine(lineIndex, { primeAnnuelle: amount ?? null })}
                  className="mt-1 w-full rounded-2xl border border-border bg-background px-3 py-2" />
              </label>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <strong className="text-[12px]">Réassureurs de la couche</strong>
                <button type="button"
                  onClick={() => updateLine(lineIndex, {
                    placements: [...(line.placements ?? []), emptyPlacement()],
                  })}
                  className="inline-flex items-center gap-1 text-[12px] text-primary">
                  <Plus size={13} /> Ajouter
                </button>
              </div>
              {(line.placements ?? []).map((placement, placementIndex) => (
                <div key={placementIndex} className="grid grid-cols-1 gap-2 rounded-xl bg-muted/30 p-2 md:grid-cols-2">
                  <div className="md:col-span-2">
                    <ReferenceSelect kind="reassureur" value={placement.reassureurId}
                      onChange={(id) => updatePlacement(lineIndex, placementIndex, { reassureurId: id })} />
                  </div>
                  <div>
                    <DecimalInput value={placement.partPct || undefined}
                      onChange={(amount) => updatePlacement(lineIndex, placementIndex, { partPct: amount ?? 0 })}
                      placeholder="Part %" />
                  </div>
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
                  <button type="button"
                    onClick={() => updateLine(lineIndex, {
                      placements: (line.placements ?? []).filter((_, index) => index !== placementIndex),
                    })}
                    className="justify-self-end rounded-full p-2 text-destructive hover:bg-destructive/10">
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <strong className="text-[12px]">Échéancier de la couche</strong>
                <button type="button"
                  onClick={() => updateLine(lineIndex, {
                    installments: [
                      ...(line.installments ?? []),
                      { dateEcheance: '' },
                    ],
                  })}
                  className="inline-flex items-center gap-1 text-[12px] text-primary">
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
                  <button type="button"
                    onClick={() => updateLine(lineIndex, {
                      installments: (line.installments ?? []).filter((_, index) => index !== installmentIndex),
                    })}
                    className="col-span-1 rounded-full p-2 text-destructive hover:bg-destructive/10">
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
            <div className="rounded-2xl border border-blue-200 bg-blue-50 px-3 py-2">
              <p className="text-[11px] font-medium text-blue-800">Prime annuelle calculée</p>
              <p className="mt-1 text-[14px] font-semibold text-blue-900">{premium.toFixed(3)} {currency}</p>
            </div>
          </section>
        );
      })}
    </div>
  );
}
