import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { sinistresApi } from "../../api/sinistres.api";
import type { CreateSinistreDto } from "../../types/sinistre.types";
import { useAuthStore } from "../../lib/store";

export default function SinistreForm() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canCreate = useAuthStore((s) => s.hasPermission("sinistres:create"));

  const today = new Date();
  const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const [formData, setFormData] = useState<CreateSinistreDto>({
    affaireId: "",
    numerPolice: "",
    dateSurvenance: localToday,
    reserves: undefined,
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

  const createMutation = useMutation({
    mutationFn: (data: CreateSinistreDto) => sinistresApi.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sinistres"] });
      queryClient.invalidateQueries({ queryKey: ["sinistres-kpis"] });
      navigate("/sinistres");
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
    if (
      formData.periodeCouvertureDebut &&
      formData.periodeCouvertureFin &&
      (formData.dateSurvenance < formData.periodeCouvertureDebut ||
        formData.dateSurvenance > formData.periodeCouvertureFin)
    ) {
      alert("La date de survenance doit être comprise dans la période de couverture.");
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
        <div className="grid grid-cols-2 gap-6">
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
              {selectedAffaire.facultativeData?.garantie && (
                <span>
                  {" "}
                  · Couverture : {selectedAffaire.facultativeData.garantie}
                </span>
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
              <input aria-label="Début de couverture" type="date" value={formData.periodeCouvertureDebut ?? ""} readOnly className="w-full border border-border bg-muted rounded-2xl px-3 py-2" />
              <input aria-label="Fin de couverture" type="date" value={formData.periodeCouvertureFin ?? ""} readOnly className="w-full border border-border bg-muted rounded-2xl px-3 py-2" />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-foreground mb-2">
              Réserves
            </label>
            <input
              type="number"
              min="0"
              step="0.001"
              value={formData.reserves ?? ""}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  reserves: e.target.value ? Number(e.target.value) : undefined,
                })
              }
              className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2"
            />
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
          <span className="text-sm">Appel au comptant anticipé</span>
        </label>

        {selectedAffaire && (
          <div className="bg-primary/10 border border-primary/30 rounded-2xl p-4">
            <p className="text-sm font-medium text-primary mb-2">
              Réassureurs sur cette affaire (
              {selectedAffaire.reassureurs?.length ?? 0})
            </p>
            <p className="text-xs text-foreground/80 mb-2">
              La répartition par réassureur sera créée automatiquement lors de
              la déclaration aux réassureurs, une fois le sinistre validé.
            </p>
            <ul className="text-sm text-foreground space-y-1">
              {selectedAffaire.reassureurs?.map((r) => (
                <li key={r.reassureurId}>
                  {r.reassureur.raisonSociale} — {r.partPct}%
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
            disabled={createMutation.isPending}
            className="px-6 py-2 bg-primary text-primary-foreground rounded-full hover:bg-primary/90 disabled:opacity-50"
          >
            {createMutation.isPending ? "Création..." : "Créer Sinistre"}
          </button>
        </div>
      </form>
    </div>
  );
}
