import { useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Send,
  CheckCircle,
  XCircle,
  ShieldCheck,
  Calculator,
  Undo2,
  Lock,
  Clock,
  AlertCircle,
  FileText,
} from "lucide-react";
import { sinistresApi } from "../../api/sinistres.api";
import { comptabiliteApi } from "../../api/comptabilite.api";
import { useAuthStore } from "../../lib/store";
import { formatCurrency } from "../../lib/currency";
import { STATUT_LABELS, STATUT_COLORS } from "../../types/sinistre.types";
import type { SinistreStatut } from "../../types/sinistre.types";
import SinistreDocuments from "./SinistreDocuments";
import SinistreSAP from "./SinistreSAP";
import CashCallManager from "./CashCallManager";
import SinistreCommunication from "./SinistreCommunication";
import SinistrePaymentsManager from "../../components/sinistres/SinistrePaymentsManager";
import SinistreRecoveryManager from "../../components/sinistres/SinistreRecoveryManager";

const STATUT_ICON: Record<SinistreStatut, any> = {
  DECLARE: AlertCircle,
  REGLEMENT_VERIFIE: CheckCircle,
  EN_COURS_VALIDATION: Clock,
  VALIDE: CheckCircle,
  REJETE: XCircle,
  DECLARE_REASSUREURS: ShieldCheck,
  COMPTABILISE: Calculator,
  EN_RECUPERATION: Clock,
  RECUPERE: Undo2,
  FLUX_COMPTABILISES: Calculator,
  CLOS: Lock,
};

export default function SinistreDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const [referenceYear, setReferenceYear] = useState(new Date().getUTCFullYear());
  const [activeTab, setActiveTab] = useState<
    | "fiche"
    | "payments"
    | "participations"
    | "sap"
    | "cashcall"
    | "recoveries"
    | "communication"
    | "documents"
    | "timeline"
  >("fiche");
  const [rejectNote, setRejectNote] = useState("");
  const [showRejectForm, setShowRejectForm] = useState(false);
  const [settlementNote, setSettlementNote] = useState("");
  const [workflowError, setWorkflowError] = useState("");
  const handleWorkflowError = (error: any) =>
    setWorkflowError(
      error.response?.data?.message || "L’action a échoué. Rechargez le dossier et réessayez.",
    );

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["sinistre", id],
    queryFn: () => sinistresApi.getOne(id!),
    enabled: !!id,
  });
  const validReferenceYear =
    Number.isInteger(referenceYear) &&
    referenceYear >= 1980 &&
    referenceYear <= 2100;
  const paymentSummaryQuery = useQuery({
    queryKey: ["sinistre-payment-summary", id, referenceYear],
    queryFn: async () =>
      (await sinistresApi.getPaymentExerciseSummary(id!, referenceYear)).data,
    enabled: !!id && validReferenceYear,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["sinistre", id] });
    queryClient.invalidateQueries({
      queryKey: ["sinistre-payment-summary", id],
    });
  };

  const verifySettlementMutation = useMutation({
    mutationFn: () => sinistresApi.verifyCedanteSettlement(id!, settlementNote),
    onSuccess: () => {
      invalidate();
      setSettlementNote("");
      setWorkflowError("");
    },
    onError: handleWorkflowError,
  });
  const submitMutation = useMutation({
    mutationFn: () => sinistresApi.submitValidation(id!),
    onSuccess: () => { setWorkflowError(""); invalidate(); },
    onError: handleWorkflowError,
  });
  const approveMutation = useMutation({
    mutationFn: () => sinistresApi.approve(id!),
    onSuccess: () => { setWorkflowError(""); invalidate(); },
    onError: handleWorkflowError,
  });
  const rejectMutation = useMutation({
    mutationFn: () => sinistresApi.reject(id!, rejectNote),
    onSuccess: () => {
      invalidate();
      setShowRejectForm(false);
      setRejectNote("");
      setWorkflowError("");
    },
    onError: handleWorkflowError,
  });
  const declareMutation = useMutation({
    mutationFn: () => sinistresApi.declareToReassureurs(id!),
    onSuccess: () => { setWorkflowError(""); invalidate(); },
    onError: handleWorkflowError,
  });
  const recoveryMutation = useMutation({
    mutationFn: () => sinistresApi.markRecovery(id!),
    onSuccess: () => { setWorkflowError(""); invalidate(); },
    onError: handleWorkflowError,
  });
  const comptabilizeMutation = useMutation({
    mutationFn: () => sinistresApi.comptabilize(id!),
    onSuccess: () => { setWorkflowError(""); invalidate(); },
    onError: handleWorkflowError,
  });
  const generateAccountingMutation = useMutation({
    mutationFn: () => comptabiliteApi.generateSinistrePaiement(id!),
    onSuccess: () => { setWorkflowError(""); invalidate(); },
    onError: handleWorkflowError,
  });
  const closeMutation = useMutation({
    mutationFn: () => sinistresApi.close(id!),
    onSuccess: () => { setWorkflowError(""); invalidate(); },
    onError: handleWorkflowError,
  });

  if (isLoading) {
    return (
      <div className="flex justify-center items-center h-screen">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
      </div>
    );
  }

  const sinistre = data?.data;
  if (isError || !sinistre) {
    return (
      <div className="p-8">
        <div role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/5 p-6 text-sm text-destructive">
          {(error as any)?.response?.data?.message ??
            "Impossible de charger ce sinistre. Vérifiez votre accès et réessayez."}
        </div>
      </div>
    );
  }

  const annualStatementOnly =
    (sinistre.events ?? []).some((event) =>
      event.action === "Ajouté à l’état détaillé annuel des sinistres (SAP)" ||
      event.action === "QUEUED_FOR_ANNUAL_SINISTRE_STATEMENT",
    ) ||
    (sinistre.affaire.type !== "FACULTATIVE" &&
      sinistre.affaire.traiteData?.reassuranceType === "NON_PROPORTIONNEL");

  const StatusIcon = STATUT_ICON[sinistre.statut];

  const tabs: { key: typeof activeTab; label: string }[] = [
    { key: "fiche", label: "Fiche Sinistre" },
    { key: "payments", label: "Règlements" },
    { key: "participations", label: "Participations Réassureurs" },
    { key: "sap", label: "SAP & Réserves" },
    { key: "cashcall", label: "Cash Call" },
    { key: "recoveries", label: "Récupérations" },
    { key: "communication", label: "Communication" },
    { key: "documents", label: "Documents" },
    { key: "timeline", label: "Timeline" },
  ];

  return (
    <div className="p-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-4">
          <button
            onClick={() => navigate("/sinistres")}
            className="text-gray-600 hover:text-gray-800"
          >
            <ArrowLeft size={24} />
          </button>
          <div>
            <h1 className="font-display text-3xl font-bold text-foreground">
              {sinistre.numero}
            </h1>
            <p className="text-muted-foreground">
              {sinistre.affaire?.numero} —{" "}
              {sinistre.affaire?.cedante?.raisonSociale}
            </p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-medium ${STATUT_COLORS[sinistre.statut]}`}
        >
          <StatusIcon size={16} />
          {STATUT_LABELS[sinistre.statut]}
        </span>
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium text-gray-700">
          Exercice de référence N
          <input
            type="number"
            min="1980"
            max="2100"
            step="1"
            value={referenceYear}
            onChange={(event) => setReferenceYear(Number(event.target.value))}
            className="ml-2 w-28 rounded-xl border border-border bg-background px-2 py-1.5"
          />
        </label>
        <p className="text-xs text-muted-foreground">
          Le cumul inclut les paiements des autres exercices, antérieurs ou postérieurs à N. Un solde d’ouverture agrégé sans ventilation annuelle n’est inclus qu’après son cutoff; sinon le cumul historique est signalé comme indisponible.
        </p>
        {!validReferenceYear && (
          <p role="alert" className="w-full text-sm text-destructive">
            Choisissez une année entre 1980 et 2100.
          </p>
        )}
        {paymentSummaryQuery.isError && (
          <p role="alert" className="w-full text-sm text-destructive">
            Impossible de calculer les cumuls pour l’exercice sélectionné.
          </p>
        )}
      </div>

      {/* KPI strip */}
      <div className="grid grid-cols-4 gap-4 mb-6">
        <div className="bg-card p-4 rounded-[var(--radius)] border border-border">
          <div className="text-sm text-gray-600">Réserves</div>
          <div className="text-2xl font-bold">
            {formatCurrency(sinistre.reserves ?? 0, sinistre.affaire?.currency ?? "TND")}
          </div>
        </div>
        <div className="bg-card p-4 rounded-[var(--radius)] border border-border">
          <div className="text-sm text-gray-600">Part Réassureurs</div>
          <div className="text-2xl font-bold text-blue-600">
            {formatCurrency(sinistre.partReassureurs ?? 0, sinistre.affaire?.currency ?? "TND")}
          </div>
        </div>
        <div className="bg-card p-4 rounded-[var(--radius)] border border-border">
          <div className="text-sm text-gray-600">
            Règlement Exercice N ({referenceYear})
          </div>
          <div className="text-2xl font-bold text-green-600">
            {!validReferenceYear
              ? "—"
              : paymentSummaryQuery.isLoading
                ? "…"
                : formatCurrency(
                    paymentSummaryQuery.data?.reglementExerciceN ?? 0,
                    sinistre.affaire?.currency ?? "TND",
                  )}
          </div>
        </div>
        <div className="bg-card p-4 rounded-[var(--radius)] border border-border">
          <div className="text-sm text-gray-600">SAP au 31/12/{referenceYear}</div>
          <div className="text-2xl font-bold text-orange-600">
            {sinistre.saps?.some((entry) => entry.exercice === referenceYear)
              ? formatCurrency(Number(sinistre.saps.find((entry) => entry.exercice === referenceYear)?.sap ?? 0), sinistre.affaire?.currency ?? "TND")
              : "Non déclaré"}
          </div>
        </div>
      </div>

      {sinistre.appelAuComptant && (sinistre.cashCalls?.length ?? 0) === 0 && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-2xl p-4 mb-6 flex items-center gap-3">
          <AlertCircle className="text-yellow-600 shrink-0" size={20} />
          <p className="text-sm text-yellow-800">
            Appel au comptant anticipé — aucun cash call n'a encore été
            déclenché. Voir l'onglet Cash Call.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <div className="lg:col-span-3 bg-white rounded-2xl shadow">
          <div className="border-b">
            <div className="flex overflow-x-auto">
              {tabs.map((t) => (
                <button
                  key={t.key}
                  onClick={() => setActiveTab(t.key)}
                  className={`px-6 py-3 font-medium whitespace-nowrap ${
                    activeTab === t.key
                      ? "border-b-2 border-blue-600 text-blue-600"
                      : "text-gray-600 hover:text-gray-800"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="p-6">
            {activeTab === "fiche" && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 gap-6">
                  {sinistre.section && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        Section du traité
                      </label>
                      <div className="text-lg">
                        {sinistre.section.libelle} · {sinistre.section.formeCouverture} · {sinistre.section.anneeSouscription}
                      </div>
                    </div>
                  )}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      N° Police Cédante
                    </label>
                    <div className="text-lg">{sinistre.numerPolice || "—"}</div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      N° de sinistre cédante
                    </label>
                    <div className="text-lg">{sinistre.numeroSinistreCedante || "—"}</div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Période de Couverture
                    </label>
                    <div className="text-lg">
                      {sinistre.periodeCouverture ||
                        (sinistre.periodeCouvertureDebut && sinistre.periodeCouvertureFin
                          ? `${new Date(sinistre.periodeCouvertureDebut).toLocaleDateString("fr-FR")} – ${new Date(sinistre.periodeCouvertureFin).toLocaleDateString("fr-FR")}`
                          : "—")}
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Date Survenance
                    </label>
                    <div className="text-lg">
                      {new Date(sinistre.dateSurvenance).toLocaleDateString(
                        "fr-FR",
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Date Déclaration
                    </label>
                    <div className="text-lg">
                      {new Date(sinistre.dateDeclaration).toLocaleString(
                        "fr-FR",
                      )}
                    </div>
                  </div>
                  {sinistre.cause && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        Cause
                      </label>
                      <div className="text-lg">{sinistre.cause}</div>
                    </div>
                  )}
                  {sinistre.lieu && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        Lieu
                      </label>
                      <div className="text-lg">{sinistre.lieu}</div>
                    </div>
                  )}
                  {paymentSummaryQuery.data && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        Cumul hors exercice N
                      </label>
                      <div className="text-lg">
                        {paymentSummaryQuery.data.cumulReglementAnterieurs ===
                        null ? (
                          <span className="text-amber-700">
                            Indisponible — solde d’ouverture non ventilé par exercice
                          </span>
                        ) : (
                          formatCurrency(
                            paymentSummaryQuery.data.cumulReglementAnterieurs,
                            sinistre.affaire?.currency ?? "TND",
                          )
                        )}
                      </div>
                    </div>
                  )}
                  {sinistre.recoveryMethod && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        Méthode de Récupération
                      </label>
                      <div className="text-lg">
                        {sinistre.recoveryMethod === "ENCAISSEMENT_DIRECT"
                          ? "Encaissement Direct"
                          : "Compensation"}
                      </div>
                    </div>
                  )}
                </div>
                {sinistre.journalEntries?.filter((entry) => entry.type === "SAP_RECONSTITUTION").map((entry) => (
                  <div key={entry.id} className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm">
                    <strong>Écriture comptable liée :</strong> {entry.numero} · {entry.statut}
                  </div>
                ))}
                {sinistre.description && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Description
                    </label>
                    <div className="text-gray-800 bg-gray-50 p-4 rounded-2xl">
                      {sinistre.description}
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeTab === "participations" && (
              <div>
                {(sinistre.participations?.length ?? 0) === 0 ? (
                  <div className="text-center py-12 text-gray-500 bg-gray-50 rounded-2xl">
                    Aucune participation — le sinistre doit être validé puis
                    déclaré aux réassureurs pour générer la répartition.
                  </div>
                ) : (
                  <table className="w-full">
                    <thead className="bg-gray-50">
                      <tr>
                        <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                          Réassureur
                        </th>
                        <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                          Part %
                        </th>
                        <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                          Montant Part
                        </th>
                        <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">
                          Notifié
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {sinistre.participations?.map((p) => (
                        <tr key={p.id}>
                          <td className="px-4 py-3 text-sm font-medium">
                            {p.reassureur?.raisonSociale ?? p.reassureur?.code ?? p.reassureurCode ?? p.reassureurId}
                          </td>
                          <td className="px-4 py-3 text-sm">{p.partPct}%</td>
                          <td className="px-4 py-3 text-sm font-semibold">
                            {p.montantPart != null
                              ? formatCurrency(p.montantPart, sinistre.affaire?.currency ?? "TND")
                              : "—"}
                          </td>
                          <td className="px-4 py-3 text-sm">
                            {annualStatementOnly ? (
                              <span className="text-green-700">État annuel SAP</span>
                            ) : p.isNotified ? (
                              <span className="text-green-700">
                                Oui —{" "}
                                {p.notifiedAt
                                  ? new Date(p.notifiedAt).toLocaleDateString(
                                      "fr-FR",
                                    )
                                  : ""}
                              </span>
                            ) : (
                              <span className="text-gray-500">Non</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {activeTab === "payments" && (
              <SinistrePaymentsManager
                sinistreId={sinistre.id}
                payments={sinistre.payments ?? []}
                currency={sinistre.affaire?.currency ?? "TND"}
                editable={
                  hasPermission("sinistres:update") &&
                  !["CLOS", "REJETE"].includes(sinistre.statut)
                }
              />
            )}
            {activeTab === "sap" && (
              <SinistreSAP sinistre={sinistre} editable={hasPermission("sinistres:update")} />
            )}
            {activeTab === "cashcall" && (
              <CashCallManager
                sinistreId={sinistre.id}
                cashCalls={sinistre.cashCalls ?? []}
                currency={sinistre.affaire?.currency ?? "TND"}
                appelAuComptant={sinistre.appelAuComptant}
                editable={
                  hasPermission("sinistres:update") &&
                  !["CLOS", "REJETE"].includes(sinistre.statut)
                }
              />
            )}
            {activeTab === "recoveries" && (
              <SinistreRecoveryManager
                sinistre={sinistre}
                editable={
                  hasPermission("sinistres:update") &&
                  sinistre.statut === "EN_RECUPERATION"
                }
                onChanged={invalidate}
              />
            )}
            {activeTab === "communication" && (
              <SinistreCommunication sinistre={sinistre} />
            )}
            {activeTab === "documents" && (
              <SinistreDocuments sinistreId={sinistre.id} />
            )}

            {activeTab === "timeline" && (
              <div className="space-y-3">
                {(sinistre.events?.length ?? 0) === 0 ? (
                  <div className="text-center py-12 text-gray-500 bg-gray-50 rounded-2xl">
                    Aucun événement
                  </div>
                ) : (
                  sinistre.events?.map((e) => (
                    <div
                      key={e.id}
                      className="border-l-4 border-blue-500 bg-blue-50 p-4 rounded-2xl"
                    >
                      <div className="flex justify-between items-start">
                        <div>
                          <p className="font-medium text-blue-900">
                            {e.action}
                          </p>
                          <p className="text-sm text-blue-700 mt-1">
                            {e.actorLabel}
                            {e.note && ` — ${e.note}`}
                          </p>
                        </div>
                        <span className="text-sm text-blue-600 whitespace-nowrap ml-4">
                          {new Date(e.date).toLocaleString("fr-FR")}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* Workflow action sidebar — gated on both the sinistre's real
            SinistreStatut state machine AND the viewing user's real
            role-derived permission, same pattern as Bordereaux. */}
        <div className="space-y-4">
          <div className="bg-white rounded-2xl shadow p-6">
            <h3 className="font-semibold text-lg mb-4">Actions</h3>
            {workflowError && <p role="alert" className="mb-3 rounded-xl bg-destructive/10 p-3 text-sm text-destructive">{workflowError}</p>}
            <div className="space-y-2">
              {sinistre.statut === "DECLARE" &&
                hasPermission("sinistres:update") && (
                  <div className="space-y-2">
                    <label className="block text-xs text-muted-foreground">
                      Vérification du paiement effectif de la cédante
                      <textarea
                        value={settlementNote}
                        onChange={(event) =>
                          setSettlementNote(event.target.value)
                        }
                        rows={2}
                        className="mt-1 w-full rounded-xl border px-2 py-1 text-sm"
                        placeholder="Référence ou note (facultatif)"
                      />
                    </label>
                    <button
                      onClick={() => verifySettlementMutation.mutate()}
                      disabled={verifySettlementMutation.isPending}
                      className="w-full flex items-center justify-center gap-2 bg-cyan-700 text-white px-4 py-2 rounded-full hover:bg-cyan-800 disabled:opacity-50"
                    >
                      <CheckCircle size={16} /> Confirmer le règlement cédante
                    </button>
                  </div>
                )}

              {sinistre.statut === "REGLEMENT_VERIFIE" &&
                hasPermission("sinistres:update") && (
                  <button
                    onClick={() => submitMutation.mutate()}
                    disabled={submitMutation.isPending}
                    className="w-full flex items-center justify-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-full hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Send size={16} /> Soumettre à Validation
                  </button>
                )}

              {sinistre.statut === "EN_COURS_VALIDATION" &&
                hasPermission("sinistres:validate") &&
                !showRejectForm && (
                  <>
                    <button
                      onClick={() => approveMutation.mutate()}
                      disabled={approveMutation.isPending}
                      className="w-full flex items-center justify-center gap-2 bg-green-600 text-white px-4 py-2 rounded-full hover:bg-green-700 disabled:opacity-50"
                    >
                      <CheckCircle size={16} /> Valider
                    </button>
                    <button
                      onClick={() => setShowRejectForm(true)}
                      className="w-full flex items-center justify-center gap-2 border border-red-300 text-red-600 px-4 py-2 rounded-full hover:bg-red-50"
                    >
                      <XCircle size={16} /> Rejeter
                    </button>
                  </>
                )}

              {sinistre.statut === "EN_COURS_VALIDATION" &&
                hasPermission("sinistres:validate") &&
                showRejectForm && (
                  <div className="space-y-2 border rounded-2xl p-3">
                    <textarea
                      value={rejectNote}
                      onChange={(e) => setRejectNote(e.target.value)}
                      placeholder="Motif du rejet (obligatoire)"
                      rows={3}
                      className="w-full border rounded-2xl px-2 py-1 text-sm"
                    />
                    <div className="flex gap-2">
                      <button
                        onClick={() => rejectMutation.mutate()}
                        disabled={
                          !rejectNote.trim() || rejectMutation.isPending
                        }
                        className="flex-1 bg-red-600 text-white px-3 py-1.5 rounded-full text-sm hover:bg-red-700 disabled:opacity-50"
                      >
                        Confirmer
                      </button>
                      <button
                        onClick={() => {
                          setShowRejectForm(false);
                          setRejectNote("");
                        }}
                        className="flex-1 border px-3 py-1.5 rounded-full text-sm hover:bg-gray-50"
                      >
                        Annuler
                      </button>
                    </div>
                  </div>
                )}

              {sinistre.statut === "VALIDE" &&
                hasPermission("sinistres:update") && (
                  <button
                    onClick={() => declareMutation.mutate()}
                    disabled={declareMutation.isPending}
                    className="w-full flex items-center justify-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-full hover:bg-blue-700 disabled:opacity-50"
                  >
                    <ShieldCheck size={16} />
                    {annualStatementOnly ? "Inscrire à l’état annuel SAP" : "Déclarer aux Réassureurs"}
                  </button>
                )}

              {sinistre.statut === "DECLARE_REASSUREURS" &&
                Number(sinistre.reglementExerciceN ?? 0) > 0 &&
                hasPermission("comptabilite:create") &&
                !sinistre.journalEntries?.some((entry) => entry.type === "SAP_RECONSTITUTION") && (
                  <button
                    onClick={() => generateAccountingMutation.mutate()}
                    disabled={generateAccountingMutation.isPending}
                    className="w-full flex items-center justify-center gap-2 border border-indigo-600 text-indigo-700 px-4 py-2 rounded-full hover:bg-indigo-50 disabled:opacity-50"
                  >
                    <Calculator size={16} /> {generateAccountingMutation.isPending ? "Génération…" : "Générer l’écriture comptable liée"}
                  </button>
                )}

              {sinistre.statut === "DECLARE_REASSUREURS" &&
                hasPermission("sinistres:update") && (
                  <button
                    onClick={() => comptabilizeMutation.mutate()}
                    disabled={comptabilizeMutation.isPending || (Number(sinistre.reglementExerciceN ?? 0) > 0 && !sinistre.journalEntries?.some((entry) => entry.type === "SAP_RECONSTITUTION"))}
                    className="w-full flex items-center justify-center gap-2 bg-indigo-600 text-white px-4 py-2 rounded-full hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <Calculator size={16} /> Enregistrer en comptabilité
                  </button>
                )}

              {sinistre.statut === "COMPTABILISE" &&
                hasPermission("sinistres:update") && (
                  <button
                    onClick={() => recoveryMutation.mutate()}
                    disabled={recoveryMutation.isPending}
                    className="w-full flex items-center justify-center gap-2 bg-orange-600 text-white px-4 py-2 rounded-full hover:bg-orange-700 disabled:opacity-50"
                  >
                    <Undo2 size={16} /> Mettre en Récupération
                  </button>
                )}

              {sinistre.statut === "RECUPERE" &&
                hasPermission("sinistres:close") && (
                  <button
                    onClick={() => {
                      if (confirm("Clôturer ce sinistre ?"))
                        closeMutation.mutate();
                    }}
                    disabled={closeMutation.isPending}
                    className="w-full flex items-center justify-center gap-2 border border-gray-300 text-gray-700 px-4 py-2 rounded-full hover:bg-gray-50 disabled:opacity-50"
                  >
                    <Lock size={16} /> Clôturer le Dossier
                  </button>
                )}

              {(sinistre.statut === "CLOS" || sinistre.statut === "REJETE") && (
                <p className="text-sm text-gray-500 text-center py-2">
                  Dossier {sinistre.statut === "CLOS" ? "clos" : "rejeté"} —
                  lecture seule.
                </p>
              )}
            </div>
          </div>

          {sinistre.auditRecords && sinistre.auditRecords.length > 0 && (
            <div className="bg-white rounded-2xl shadow p-6">
              <h3 className="font-semibold text-sm mb-3 text-gray-600 flex items-center gap-2">
                <FileText size={14} /> Derniers Audits
              </h3>
              <div className="space-y-2 text-xs text-gray-600">
                {sinistre.auditRecords.slice(0, 5).map((a) => (
                  <div key={a.id} className="flex justify-between">
                    <span>{a.action}</span>
                    <span>
                      {new Date(a.createdAt).toLocaleDateString("fr-FR")}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
