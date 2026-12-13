import { Plus, Trash2 } from 'lucide-react';
import DecimalInput from '../ui/DecimalInput';
import ReferenceSelect from '../ui/ReferenceSelect';
import {
  FormeCouverture,
  formeCouvertureLabels,
  type TraiteSectionInput,
  type TraiteSectionPlacementInput,
} from '../../types/affaire.types';

interface Props {
  value: TraiteSectionInput[];
  onChange: (value: TraiteSectionInput[]) => void;
  rubriques: string[];
}

const emptyPlacement = (): TraiteSectionPlacementInput => ({
  reassureurId: '',
  partPct: 0,
  tauxCommissionCedante: 0,
  tauxCommissionArs: 0,
});

const emptySection = (year: number): TraiteSectionInput => ({
  libelle: '',
  formeCouverture: FormeCouverture.QUOTA_PART,
  anneeSouscription: year,
  primePrevisionnelle: 0,
  placements: [],
});

export default function TraiteSectionsEditor({ value, onChange, rubriques }: Props) {
  const updateSection = (index: number, patch: Partial<TraiteSectionInput>) =>
    onChange(value.map((section, sectionIndex) =>
      sectionIndex === index ? { ...section, ...patch } : section
    ));

  const updatePlacement = (
    sectionIndex: number,
    placementIndex: number,
    patch: Partial<TraiteSectionPlacementInput>,
  ) => {
    onChange(value.map((section, index) => index === sectionIndex
      ? {
          ...section,
          placements: (section.placements ?? []).map((placement, placementIdx) =>
            placementIdx === placementIndex ? { ...placement, ...patch } : placement
          ),
        }
      : section
    ));
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h4 className="text-[13px] font-semibold">Sections du traité</h4>
          <p className="text-[11px] text-muted-foreground">
            Chaque section porte sa prime, sa rubrique et ses placements.
          </p>
        </div>
        <button type="button"
          onClick={() => onChange([...value, emptySection(new Date().getUTCFullYear())])}
          className="inline-flex items-center gap-1 text-[12px] font-medium text-primary">
          <Plus size={14} /> Ajouter une section
        </button>
      </div>

      {value.map((section, sectionIndex) => (
        <section key={sectionIndex} className="space-y-3 rounded-2xl border border-border p-4">
          <div className="flex items-center justify-between">
            <strong className="text-[13px]">Section {sectionIndex + 1}</strong>
            <button type="button" onClick={() => onChange(value.filter((_, index) => index !== sectionIndex))}
              className="rounded-full p-2 text-destructive hover:bg-destructive/10">
              <Trash2 size={14} />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-[12px] text-muted-foreground">
              Libellé *
              <input value={section.libelle}
                onChange={(event) => updateSection(sectionIndex, { libelle: event.target.value })}
                className="mt-1 w-full rounded-2xl border border-border bg-background px-3 py-2" />
            </label>
            <label className="text-[12px] text-muted-foreground">
              Forme de couverture *
              <select value={section.formeCouverture}
                onChange={(event) => updateSection(sectionIndex, {
                  formeCouverture: event.target.value as FormeCouverture,
                })}
                className="mt-1 w-full rounded-2xl border border-border bg-background px-3 py-2">
                {Object.entries(formeCouvertureLabels).map(([key, label]) =>
                  <option key={key} value={key}>{label}</option>
                )}
              </select>
            </label>
            <label className="text-[12px] text-muted-foreground">
              Année de souscription *
              <input type="number" min="1900" max="2200" value={section.anneeSouscription}
                onChange={(event) => updateSection(sectionIndex, {
                  anneeSouscription: Number(event.target.value) || new Date().getUTCFullYear(),
                })}
                className="mt-1 w-full rounded-2xl border border-border bg-background px-3 py-2" />
            </label>
            <label className="text-[12px] text-muted-foreground">
              Prime prévisionnelle *
              <DecimalInput value={section.primePrevisionnelle || undefined}
                onChange={(amount) => updateSection(sectionIndex, { primePrevisionnelle: amount ?? 0 })}
                className="mt-1 w-full rounded-2xl border border-border bg-background px-3 py-2" />
            </label>
            <label className="text-[12px] text-muted-foreground">
              Rétention
              <DecimalInput value={section.retention ?? undefined}
                onChange={(amount) => updateSection(sectionIndex, { retention: amount ?? undefined })}
                className="mt-1 w-full rounded-2xl border border-border bg-background px-3 py-2" />
            </label>
            <label className="text-[12px] text-muted-foreground">
              Capacité
              <DecimalInput value={section.capacite ?? undefined}
                onChange={(amount) => updateSection(sectionIndex, { capacite: amount ?? undefined })}
                className="mt-1 w-full rounded-2xl border border-border bg-background px-3 py-2" />
            </label>
            <label className="col-span-2 text-[12px] text-muted-foreground">
              Rubrique comptable
              <select value={section.rubrique ?? ''}
                onChange={(event) => updateSection(sectionIndex, { rubrique: event.target.value || null })}
                className="mt-1 w-full rounded-2xl border border-border bg-background px-3 py-2">
                <option value="">—</option>
                {rubriques.map((rubrique) => <option key={rubrique} value={rubrique}>{rubrique}</option>)}
              </select>
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <strong className="text-[12px]">Placements de la section</strong>
              <button type="button"
                onClick={() => updateSection(sectionIndex, {
                  placements: [...(section.placements ?? []), emptyPlacement()],
                })}
                className="inline-flex items-center gap-1 text-[12px] text-primary">
                <Plus size={13} /> Ajouter
              </button>
            </div>
            {(section.placements ?? []).map((placement, placementIndex) => (
              <div key={placementIndex} className="grid grid-cols-12 gap-2 rounded-xl bg-muted/30 p-2">
                <div className="col-span-5">
                  <ReferenceSelect kind="reassureur" value={placement.reassureurId}
                    onChange={(id) => updatePlacement(sectionIndex, placementIndex, { reassureurId: id })} />
                </div>
                <DecimalInput value={placement.partPct || undefined}
                  onChange={(amount) => updatePlacement(sectionIndex, placementIndex, { partPct: amount ?? 0 })}
                  placeholder="Part %" className="col-span-2" />
                <DecimalInput value={placement.tauxCommissionCedante ?? undefined}
                  onChange={(amount) => updatePlacement(sectionIndex, placementIndex, { tauxCommissionCedante: amount })}
                  placeholder="Cédante %" className="col-span-2" />
                <DecimalInput value={placement.tauxCommissionArs ?? undefined}
                  onChange={(amount) => updatePlacement(sectionIndex, placementIndex, { tauxCommissionArs: amount })}
                  placeholder="ARS %" className="col-span-2" />
                <button type="button"
                  onClick={() => updateSection(sectionIndex, {
                    placements: (section.placements ?? []).filter((_, index) => index !== placementIndex),
                  })}
                  className="col-span-1 rounded-full p-2 text-destructive hover:bg-destructive/10">
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
