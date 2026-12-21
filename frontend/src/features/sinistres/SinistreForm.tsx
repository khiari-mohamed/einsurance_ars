import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { sinistresApi } from "../../api/sinistres.api";
import type { CreateSinistreDto } from "../../types/sinistre.types";
import { useAuthStore } from "../../lib/store";
import { formatCurrency } from "../../lib/currency";

export default function SinistreForm() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canCreate = useAuthStore((s) => s.hasPermission("sinistres:create"));

  const today = new Date();
  const currentExercise = today.getUTCFullYear();
  const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const [formData, setFormData] = useState<CreateSinistreDto>({
    affaireId: "",
    numerPolice: "",
    dateSurvenance: localToday,
    reglementExerciceN: 0,
    cumulReglementAnterieurs: 0,
    reserves: undefined,
    sap: undefined,
    appelAuComptant: false,
    description: "",
    cause: "",
    lieu: "",
    sourceDeclaration: "CEDANTE",
  });

  // Only placed affaires can carry a claim — matches the real backend guard
  // in SinistresService.create().
  const { data: affaires, isLoading: affairesLoading, isError: affairesError } = useQuery({
    queryKey: ["sinistres-eligible-affaires", formData.dateSurvenance],
    queryFn: () => sinistresApi.getEligibleAffaires(formData.dateSurvenance),
    enabled: canCreate && !!formData.dateSurvenance,
  });

  const selectedAffaire = affaires?.data?.find(
    (a) => a.id === formData.affaireId,
  );
  const selectAffaire = (affaireId: string) => {
    const affaire = affaires?.data?.find((a) => a.id === affaireId);
    setFormData({
      ...formData,
      affaireId,
      sectionId: undefined,
      anneeSouscription: undefined,
      numerPolice: affaire?.facultativeData?.numeroPoliceCedante ?? "",
      periodeCouvertureDebut:
        affaire?.facultativeData?.dateEffet?.slice(0, 10) ??
        affaire?.traiteData?.dateEffet?.slice(0, 10),
      periodeCouvertureFin:
        affaire?.facultativeData?.dateEcheance?.slice(0, 10) ??
        affaire?.traiteData?.dateEcheance?.slice(0, 10),
    });
  };
  const selectedTreatySection = selectedAffaire?.traiteData?.sections?.find(
    (section) => section.id === formData.sectionId,
  );
  const selectedTreatmentType =
    selectedAffaire?.facultativeData?.reassuranceType ??
    selectedAffaire?.traiteData?.reassuranceType;
  const effectiveTreatyPlacements = selectedTreatySection?.placements?.length
    ? selectedTreatySection.placements
    : (selectedAffaire?.reassureurs ?? []);
  const selectedReinsurerShares = selectedAffaire
    ? selectedTreatmentType === "NON_PROPORTIONNEL"
      ? (selectedAffaire.facultativeData?.nonProportionalLines ?? selectedAffaire.traiteData?.nonProportionalLines ?? []).flatMap((layer) =>
          (layer.placements ?? []).map((placement) => ({
            id: `${layer.id}:${placement.reassureurId}`,
            name: placement.reassureur.raisonSociale,
            code: placement.reassureur.code,
            partPct: Number(placement.partPct),
            layer: `Couche ${layer.ordre + 1} · priorité ${formatCurrency(Number(layer.priorite), selectedAffaire.currency)} · portée ${formatCurrency(Number(layer.portee), selectedAffaire.currency)}`,
          })),
        )
      : effectiveTreatyPlacements.map((placement) => ({
          id: placement.reassureurId,
          name: placement.reassureur.raisonSociale,
          code: placement.reassureur.code,
          partPct: Number(placement.partPct),
          layer: undefined,
        }))
    : [];
  const missingTreatyPlacement =
    selectedAffaire?.type !== "FACULTATIVE" &&
    selectedTreatmentType === "PROPORTIONNEL" &&
    selectedReinsurerShares.length === 0;
  const treatyThreshold = selectedAffaire?.traiteData?.parameterVersions?.[0]?.seuilNotification;
  const totalPaidForSharePreview =
    Number(formData.cumulReglementAnterieurs ?? 0) +
    Number(formData.reglementExerciceN ?? 0);
  const xolLayers = selectedAffaire
    ? selectedAffaire.facultativeData?.nonProportionalLines ?? selectedAffaire.traiteData?.nonProportionalLines ?? []
    : [];
  const estimatedReinsurerShare =
    selectedTreatmentType === "NON_PROPORTIONNEL"
      ? xolLayers.reduce((total, layer) => {
          const recoverable = Math.min(
            Math.max(0, totalPaidForSharePreview - Number(layer.priorite)),
            Number(layer.portee),
          );
          return total + recoverable * (layer.placements ?? []).reduce((share, placement) => share + Number(placement.partPct), 0) / 100;
        }, 0)
      : totalPaidForSharePreview * selectedReinsurerShares.reduce((share, placement) => share + placement.partPct, 0) / 100;

  const createMutation = useMutation({
    mutationFn: (data: CreateSinistreDto) => sinistresApi.create(data),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ["sinistres"] });
      queryClient.invalidateQueries({ queryKey: ["sinistres-kpis"] });
      navigate(`/sinistres/${response.data.id}`);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.affaireId) {
      alert("Veuillez sélectionner une affaire");
      return;
    }
    if (
      selectedAffaire &&
      selectedAffaire.type !== "FACULTATIVE" &&
      (selectedAffaire.traiteData?.sections?.length ?? 0) > 0 &&
      !selectedTreatySection
    ) {
      alert("Veuillez sélectionner la section du traité concernée.");
      return;
    }
    if (missingTreatyPlacement) {
      alert(
        "Aucun placement proportionnel n’est défini pour cette section ou cette affaire.",
      );
      return;
    }
    if (
      formData.periodeCouvertureDebut &&
      formData.periodeCouvertureFin &&
      (formData.periodeCouvertureDebut > formData.periodeCouvertureFin ||
        formData.dateSurvenance < formData.periodeCouvertureDebut ||
        formData.dateSurvenance > formData.periodeCouvertureFin)
    ) {
      alert("Vérifiez les dates de couverture et la date de survenance.");
      return;
    }
    createMutation.mutate(formData);
  };

  if (!canCreate) {
    return <div role="alert" className="m-8 rounded-2xl border p-6">Vous n’avez pas l’autorisation de déclarer un sinistre.</div>;
  }

  return (
    <div className="p-8">
      <div className="flex items-center gap-4 mb-6">
        <button
          onClick={() => navigate("/sinistres")}
          className="text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft size={24} />
        </button>
        <h1 className="font-display text-3xl font-bold text-foreground">
          Nouveau Sinistre
        </h1>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-card rounded-[var(--radius)] border border-border p-6 space-y-6"
      >
        {affairesError && <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">Impossible de charger les affaires placées pour cette date. Vérifiez votre accès et réessayez.</p>}
        {affairesLoading && <p className="text-sm text-muted-foreground">Chargement des affaires placées…</p>}
        {createMutation.isError && (
          <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
            {(createMutation.error as any)?.response?.data?.message ?? "La déclaration du sinistre a échoué."}
          </p>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="block text-sm font-medium text-foreground mb-2">
              Affaire (placée) *
            </label>
            <select
              required
              value={formData.affaireId}
              onChange={(e) => selectAffaire(e.target.value)}
              className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2"
            >
              <option value="">Sélectionner une affaire</option>
              {affaires?.data?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.numero} — {a.cedante.raisonSociale}
                </option>
              ))}
            </select>
          </div>

          {selectedAffaire && (
            <div className="rounded-2xl border border-primary/20 bg-primary/5 p-3 text-sm">
              <strong>Affaire extraite :</strong> {selectedAffaire.numero} ·{" "}
              {selectedAffaire.currency} ·{" "}
              {selectedAffaire.cedante.raisonSociale}
              <div className="mt-1">
                <strong>Type :</strong>{" "}
                {selectedAffaire.type === "FACULTATIVE"
                  ? "Facultative"
                  : selectedAffaire.type === "FAC_OB"
                    ? "Fac/Ob"
                    : "Traité"}
                {selectedAffaire.facultativeData?.assure && (
                  <span> · <strong>Assuré :</strong> {selectedAffaire.facultativeData.assure.raisonSociale} ({selectedAffaire.facultativeData.assure.code})</span>
                )}
                {selectedTreatmentType && (
                  <span> · <strong>Traitement :</strong> {selectedTreatmentType === "PROPORTIONNEL" ? "Proportionnel" : "Non proportionnel"}</span>
                )}
              </div>
              {selectedAffaire.facultativeData?.garantie && (
                <span>
                  {" "}
                  · Couverture : {selectedAffaire.facultativeData.garantie}
                </span>
              )}
              {selectedAffaire.type !== "FACULTATIVE" && (
                <div className="mt-1">
                  <strong>Seuil de notification :</strong>{" "}
                  {treatyThreshold != null
                    ? formatCurrency(Number(treatyThreshold), selectedAffaire.currency)
                    : "Non paramétré pour la date du sinistre"}
                  <span className="ml-1 text-xs text-muted-foreground">(seuil du traité applicable à la date de survenance)</span>
                </div>
              )}
            </div>
          )}

          {selectedAffaire && selectedAffaire.type !== "FACULTATIVE" &&
            (selectedAffaire.traiteData?.sections?.length ?? 0) > 0 && (
              <div>
                <label className="block text-sm font-medium text-foreground mb-2">
                  Section du traité *
                </label>
                <select
                  required
                  value={formData.sectionId ?? ""}
                  onChange={(event) => {
                    const section = selectedAffaire.traiteData?.sections?.find(
                      (item) => item.id === event.target.value,
                    );
                    setFormData({
                      ...formData,
                      sectionId: section?.id,
                      anneeSouscription: section?.anneeSouscription,
                    });
                  }}
                  className="w-full border border-border bg-background rounded-2xl px-3 py-2"
                >
                  <option value="">Sélectionner une section</option>
                  {selectedAffaire.traiteData?.sections?.map((section) => (
                    <option key={section.id} value={section.id}>
                      {section.libelle} · {section.formeCouverture}
                      {section.branche ? ` · ${section.branche}` : ""}
                      {` · ${section.anneeSouscription}`}
                    </option>
                  ))}
                </select>
                {selectedTreatySection && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    L’année de souscription {selectedTreatySection.anneeSouscription} est reprise automatiquement.
                  </p>
                )}
              </div>
            )}

          <div>
            <label className="block text-sm font-medium text-foreground mb-2">
              N° Police Cédante
            </label>
            <input
              required
              type="text"
              value={formData.numerPolice}
              onChange={(e) =>
                setFormData({ ...formData, numerPolice: e.target.value })
              }
              className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-foreground mb-2">
              N° de sinistre chez la cédante
            </label>
            <input
              required
              type="text"
              value={formData.numeroSinistreCedante ?? ""}
              onChange={(e) => setFormData({ ...formData, numeroSinistreCedante: e.target.value })}
              className="w-full border border-border bg-background rounded-2xl px-3 py-2"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-foreground mb-2">
              Date Survenance *
            </label>
            <input
              required
              type="date"
              value={formData.dateSurvenance}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  dateSurvenance: e.target.value,
                })
              }
              className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-foreground mb-2">
              Période de Couverture
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-muted-foreground">Du
                <input required aria-label="Début de couverture" type="date" value={formData.periodeCouvertureDebut ?? ""} onChange={(e) => setFormData({ ...formData, periodeCouvertureDebut: e.target.value })} className="mt-1 w-full border border-border bg-background rounded-2xl px-3 py-2" />
              </label>
              <label className="text-xs text-muted-foreground">Au
                <input required aria-label="Fin de couverture" type="date" value={formData.periodeCouvertureFin ?? ""} onChange={(e) => setFormData({ ...formData, periodeCouvertureFin: e.target.value })} className="mt-1 w-full border border-border bg-background rounded-2xl px-3 py-2" />
              </label>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-foreground mb-2">
              Cause
            </label>
            <input
              type="text"
              value={formData.cause}
              onChange={(e) =>
                setFormData({ ...formData, cause: e.target.value })
              }
              className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-foreground mb-2">
              Lieu
            </label>
            <input
              type="text"
              value={formData.lieu}
              onChange={(e) =>
                setFormData({ ...formData, lieu: e.target.value })
              }
              className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-foreground mb-2">
              Source de la déclaration
            </label>
            <select
              value={formData.sourceDeclaration ?? "CEDANTE"}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  sourceDeclaration: e.target.value as "CEDANTE" | "CLIENT",
                })
              }
              className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2"
            >
              <option value="CEDANTE">Cédante</option>
              <option value="CLIENT">Client</option>
            </select>
          </div>
        </div>

        <section className="rounded-2xl border border-border bg-muted/30 p-5 space-y-4">
          <div>
            <h2 className="text-lg font-semibold">Données financières du sinistre</h2>
            <p className="text-sm text-muted-foreground">
              Le règlement initial est enregistré dans le ledger. Le cumul antérieur est conservé comme solde d’ouverture jusqu’à l’exercice {currentExercise - 1}; les nouveaux paiements restent détaillés par exercice.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="text-sm font-medium">
              Règlement cédante — exercice N ({currentExercise}) · {selectedAffaire?.currency ?? "devise de l’affaire"}
              <input type="number" min="0" step="0.001" value={formData.reglementExerciceN ?? 0} onChange={(e) => setFormData({ ...formData, reglementExerciceN: Number(e.target.value) })} className="mt-1 w-full border border-border bg-background rounded-xl px-3 py-2" />
            </label>
            <label className="text-sm font-medium">
              Cumul des règlements des exercices antérieurs · {selectedAffaire?.currency ?? "devise de l’affaire"}
              <input type="number" min="0" step="0.001" value={formData.cumulReglementAnterieurs ?? 0} onChange={(e) => setFormData({ ...formData, cumulReglementAnterieurs: Number(e.target.value) })} className="mt-1 w-full border border-border bg-background rounded-xl px-3 py-2" />
            </label>
            <label className="text-sm font-medium">
              Réserves · {selectedAffaire?.currency ?? "devise de l’affaire"}
              <input type="number" min="0" step="0.001" value={formData.reserves ?? ""} onChange={(e) => setFormData({ ...formData, reserves: e.target.value === "" ? undefined : Number(e.target.value) })} className="mt-1 w-full border border-border bg-background rounded-xl px-3 py-2" />
            </label>
            <label className="text-sm font-medium">
              SAP à déclarer au 31/12/{currentExercise} · {selectedAffaire?.currency ?? "devise de l’affaire"}
              <input type="number" min="0" step="0.001" value={formData.sap ?? ""} onChange={(e) => setFormData({ ...formData, sap: e.target.value === "" ? undefined : Number(e.target.value) })} className="mt-1 w-full border border-border bg-background rounded-xl px-3 py-2" placeholder="À renseigner si disponible" />
            </label>
          </div>
          <div className="rounded-xl border bg-background p-3">
            <div className="text-sm font-medium">Part des réassureurs · {selectedAffaire?.currency ?? "devise de l’affaire"}</div>
            <div className="mt-1 text-lg font-semibold">
              {selectedReinsurerShares.length > 0
                ? formatCurrency(estimatedReinsurerShare, selectedAffaire?.currency ?? "TND")
                : "Aucun placement disponible"}
            </div>
            <div className="text-sm text-muted-foreground">
              Estimation calculée à partir du cumul antérieur, du règlement de l’exercice N et des parts de l’affaire, de la section ou des couches. Le montant définitif est recalculé par le backend.
            </div>
            {missingTreatyPlacement && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                Aucun placement proportionnel n’est défini pour cette section ou
                cette affaire.
              </p>
            )}
          </div>
        </section>

        <div>
          <label className="block text-sm font-medium text-foreground mb-2">
            Description
          </label>
          <textarea
            value={formData.description}
            onChange={(e) =>
              setFormData({ ...formData, description: e.target.value })
            }
            rows={4}
            className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2"
          />
        </div>

        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={formData.appelAuComptant}
            onChange={(e) =>
              setFormData({ ...formData, appelAuComptant: e.target.checked })
            }
            className="rounded-2xl"
          />
          <span className="text-sm">Appel au comptant (si sinistre important)</span>
        </label>

        {selectedAffaire && (
          <div className="bg-primary/10 border border-primary/30 rounded-2xl p-4">
            <p className="text-sm font-medium text-primary mb-2">
              Réassureurs sur cette affaire ({selectedReinsurerShares.length})
            </p>
            <p className="text-xs text-foreground/80 mb-2">
              Les parts affichées viennent du placement (ou de la section/couche sélectionnée). Le montant de la part sera calculé par le backend à partir du règlement saisi et des conditions de la couverture.
            </p>
            <ul className="text-sm text-foreground space-y-1">
              {selectedReinsurerShares.map((r) => (
                <li key={r.id}>
                  {r.name} ({r.code}) — {r.partPct}%{r.layer ? ` · ${r.layer}` : ""}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex justify-end gap-4">
          <button
            type="button"
            onClick={() => navigate("/sinistres")}
            className="px-6 py-2 border border-border rounded-full hover:bg-muted"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={createMutation.isPending || missingTreatyPlacement}
            className="px-6 py-2 bg-primary text-primary-foreground rounded-full hover:bg-primary/90 disabled:opacity-50"
          >
            {createMutation.isPending ? "Création..." : "Créer Sinistre"}
          </button>
        </div>
      </form>
    </div>
  );
}
