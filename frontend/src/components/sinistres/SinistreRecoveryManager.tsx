import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle, Plus, XCircle } from "lucide-react";
import { sinistresApi } from "../../api/sinistres.api";
import { formatCurrency } from "../../lib/currency";
import type { RecoveryMethod, Sinistre } from "../../types/sinistre.types";

interface Props {
  sinistre: Sinistre;
  editable: boolean;
  onChanged: () => void;
}

const STATUS_LABEL: Record<string, string> = {
  ATTENDU: "En attente",
  RECU: "Reçu",
  COMPENSE: "Compensé",
  ANNULE: "Annulé",
};

export default function SinistreRecoveryManager({
  sinistre,
  editable,
  onChanged,
}: Props) {
  const recoveries = sinistre.recoveries ?? [];
  const [reassureurId, setReassureurId] = useState("");
  const [methode, setMethode] = useState<RecoveryMethod>("ENCAISSEMENT_DIRECT");
  const [montant, setMontant] = useState("");
  const [participationId, setParticipationId] = useState("");
  const [movementId, setMovementId] = useState("");
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const selectedParticipation = sinistre.participations?.find((p) => p.id === participationId);

  const createMutation = useMutation({
    mutationFn: () =>
      sinistresApi.createRecovery(sinistre.id, {
        reassureurId: selectedParticipation?.reassureurId ?? reassureurId,
        methode,
        montant: Number(montant),
        ...(selectedParticipation?.layerId ? { layerId: selectedParticipation.layerId } : {}),
        ...(methode === "ENCAISSEMENT_DIRECT"
          ? { encaissementId: movementId.trim() }
          : { compensationDecaissementId: movementId.trim() }),
      }),
    onSuccess: () => {
      setError("");
      setMontant("");
      setMovementId("");
      setParticipationId("");
      onChanged();
    },
    onError: (e: any) =>
      setError(e.response?.data?.message || "Impossible de créer la récupération."),
  });
  const settleMutation = useMutation({
    mutationFn: () => {
      if (!settlingId) throw new Error("Choisissez une récupération.");
      return sinistresApi.settleRecovery(sinistre.id, settlingId,
        methode === "ENCAISSEMENT_DIRECT"
          ? { encaissementId: movementId.trim() }
          : { compensationDecaissementId: movementId.trim() },
      );
    },
    onSuccess: () => {
      setError("");
      setSettlingId(null);
      setMovementId("");
      onChanged();
    },
    onError: (e: any) =>
      setError(e.response?.data?.message || "Impossible de rapprocher le mouvement comptable."),
  });
  const cancelMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      sinistresApi.cancelRecovery(sinistre.id, id, reason),
    onSuccess: onChanged,
    onError: (e: any) =>
      setError(e.response?.data?.message || "Impossible d’annuler la récupération."),
  });
  const finalizeMutation = useMutation({
    mutationFn: () => sinistresApi.finalizeRecovery(sinistre.id),
    onSuccess: onChanged,
    onError: (e: any) =>
      setError(e.response?.data?.message || "La récupération n’est pas encore complète."),
  });

  const participations = sinistre.participations ?? [];
  const dueByKey = new Map<string, { reassureurId: string; layerId?: string | null; montant: number }>();
  for (const payment of sinistre.payments ?? []) {
    for (const allocation of payment.participations ?? []) {
      const key = JSON.stringify([allocation.reassureurId, allocation.layerId ?? null]);
      const current = dueByKey.get(key) ?? {
        reassureurId: allocation.reassureurId,
        layerId: allocation.layerId,
        montant: 0,
      };
      current.montant += Number(allocation.montantPart);
      dueByKey.set(key, current);
    }
  }
  const recoveredByKey = new Map<string, number>();
  for (const recovery of recoveries) {
    if (recovery.statut !== "RECU" && recovery.statut !== "COMPENSE") continue;
    const key = JSON.stringify([recovery.reassureurId, recovery.layerId ?? null]);
    recoveredByKey.set(key, (recoveredByKey.get(key) ?? 0) + Number(recovery.montant));
  }
  return (
    <section className="space-y-5">
      <div>
        <h3 className="text-lg font-semibold">Récupérations auprès des réassureurs</h3>
        <p className="text-sm text-muted-foreground">
          Chaque montant doit être rapproché d’un encaissement direct ou d’une compensation de prime. La finalisation vérifie les montants dus par réassureur et couche.
        </p>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {dueByKey.size > 0 && <div className="overflow-x-auto rounded-xl border"><table className="w-full text-sm"><thead className="bg-muted"><tr><th className="p-3 text-left">Participation due</th><th className="p-3 text-right">À récupérer</th><th className="p-3 text-right">Reçu / compensé</th><th className="p-3 text-right">Reste</th></tr></thead><tbody className="divide-y">{[...dueByKey.entries()].map(([key, due]) => {
        const paid = recoveredByKey.get(key) ?? 0;
        const participant = participations.find((p) => p.reassureurId === due.reassureurId && (p.layerId ?? null) === (due.layerId ?? null));
        return <tr key={key}><td className="p-3">{participant?.reassureur?.raisonSociale ?? participant?.reassureurCode ?? due.reassureurId}{due.layerId ? ` — Couche ${due.layerId.slice(0, 8)}` : ""}</td><td className="p-3 text-right">{formatCurrency(due.montant, sinistre.affaire.currency)}</td><td className="p-3 text-right">{formatCurrency(paid, sinistre.affaire.currency)}</td><td className="p-3 text-right font-semibold">{formatCurrency(Math.max(0, due.montant - paid), sinistre.affaire.currency)}</td></tr>;
      })}</tbody></table></div>}

      {recoveries.length === 0 ? (
        <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">Aucune récupération enregistrée.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted"><tr>
              <th className="p-3 text-left">Réassureur</th>
              <th className="p-3 text-left">Couche</th>
              <th className="p-3 text-left">Mode</th>
              <th className="p-3 text-right">Montant</th>
              <th className="p-3 text-left">Statut</th>
              {editable && <th className="p-3">Action</th>}
            </tr></thead>
            <tbody className="divide-y">
              {recoveries.map((r) => <tr key={r.id}>
                <td className="p-3">{r.reassureur?.raisonSociale ?? participations.find((p) => p.reassureurId === r.reassureurId)?.reassureur?.raisonSociale ?? r.reassureurId}</td>
                <td className="p-3">{r.layerId || "—"}</td>
                <td className="p-3">{r.methode === "ENCAISSEMENT_DIRECT" ? "Encaissement direct" : "Compensation"}</td>
                <td className="p-3 text-right">{formatCurrency(Number(r.montant), r.currency || sinistre.affaire.currency)}</td>
                <td className="p-3">{STATUS_LABEL[r.statut] ?? r.statut}{r.annuleReason ? ` — ${r.annuleReason}` : ""}</td>
                {editable && <td className="p-3 text-right space-x-3">
                  {r.statut === "ATTENDU" && <>
                    <button type="button" className="text-primary" onClick={() => { setSettlingId(r.id); setMethode(r.methode); setMovementId(r.methode === "ENCAISSEMENT_DIRECT" ? r.encaissementId ?? "" : r.compensationDecaissementId ?? ""); setError(""); }}>Confirmer le rapprochement</button>
                    <button type="button" className="text-destructive" onClick={() => { const reason = window.prompt("Motif obligatoire de l’annulation"); if (reason?.trim()) cancelMutation.mutate({ id: r.id, reason: reason.trim() }); }}>Annuler</button>
                  </>}
                </td>}
              </tr>)}
            </tbody>
          </table>
        </div>
      )}

      {editable && <>
        <form className="grid gap-3 rounded-xl border p-4 md:grid-cols-2" onSubmit={(event) => {
          event.preventDefault();
          if (!selectedParticipation || !Number.isFinite(Number(montant)) || Number(montant) <= 0 || !movementId.trim()) {
            setError("Sélectionnez une participation, saisissez un montant positif et indiquez l’identifiant du mouvement comptable."); return;
          }
          createMutation.mutate();
        }}>
          <h4 className="md:col-span-2 font-medium">Ajouter un montant à récupérer</h4>
          <label className="text-sm">Réassureur / participation<select required value={participationId} onChange={(e) => { const selected = participations.find((p) => p.id === e.target.value); setParticipationId(e.target.value); setReassureurId(selected?.reassureurId ?? ""); }} className="mt-1 w-full rounded-xl border bg-background px-3 py-2">
            <option value="">Sélectionner une participation déclarée</option>{participations.map((p) => <option key={p.id} value={p.id}>{p.reassureur?.raisonSociale ?? p.reassureurCode} ({p.partPct}%){p.layerId ? ` — Couche ${p.layerId.slice(0, 8)}` : ""}</option>)}
          </select></label>
          <label className="text-sm">Mode de récupération<select value={methode} onChange={(e) => setMethode(e.target.value as RecoveryMethod)} className="mt-1 w-full rounded-xl border bg-background px-3 py-2"><option value="ENCAISSEMENT_DIRECT">Encaissement direct</option><option value="COMPENSATION">Compensation de prime</option></select></label>
          <label className="text-sm">Montant ({sinistre.affaire.currency})<input required type="number" min="0.001" step="0.001" value={montant} onChange={(e) => setMontant(e.target.value)} className="mt-1 w-full rounded-xl border bg-background px-3 py-2" /></label>
          <label className="text-sm">ID du {methode === "ENCAISSEMENT_DIRECT" ? "encaissement réassureur" : "décaissement de compensation"}<input required value={movementId} onChange={(e) => setMovementId(e.target.value)} className="mt-1 w-full rounded-xl border bg-background px-3 py-2" /><span className="mt-1 block text-xs text-muted-foreground">Le mouvement doit référencer ce sinistre, ce réassureur, cette affaire et la devise du contrat.</span></label>
          <button type="submit" disabled={createMutation.isPending} className="md:col-span-2 inline-flex items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50"><Plus size={16} /> Ajouter la récupération</button>
        </form>

        {settlingId && <form className="grid gap-3 rounded-xl border p-4" onSubmit={(event) => { event.preventDefault(); if (!movementId.trim()) { setError("L’identifiant du mouvement comptable est obligatoire."); return; } settleMutation.mutate(); }}>
          <h4 className="font-medium">Rapprocher le mouvement comptable</h4>
          <p className="text-sm text-muted-foreground">Vérifiez le mouvement comptable associé à cette récupération avant de confirmer.</p>
          <label className="text-sm">{methode === "ENCAISSEMENT_DIRECT" ? "ID de l’encaissement" : "ID du décaissement compensé"}<input required value={movementId} onChange={(e) => setMovementId(e.target.value)} className="mt-1 w-full rounded-xl border bg-background px-3 py-2" /></label>
          <div className="flex gap-2"><button type="submit" disabled={settleMutation.isPending} className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-primary-foreground"><CheckCircle size={16} /> Confirmer le rapprochement</button><button type="button" onClick={() => setSettlingId(null)} className="inline-flex items-center gap-2 rounded-full border px-4 py-2"><XCircle size={16} /> Annuler</button></div>
        </form>}

        <button type="button" onClick={() => finalizeMutation.mutate()} disabled={finalizeMutation.isPending || recoveries.length === 0} className="rounded-full border px-4 py-2 disabled:opacity-50">Finaliser les récupérations</button>
      </>}
    </section>
  );
}
