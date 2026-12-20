import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Plus,
  Eye,
  AlertCircle,
  CheckCircle,
  Clock,
  XCircle,
  ShieldCheck,
  Calculator,
  Undo2,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { sinistresApi } from "../../api/sinistres.api";
import type { Sinistre, SinistreStatut } from "../../types/sinistre.types";
import { STATUT_LABELS, STATUT_COLORS } from "../../types/sinistre.types";
import { formatCurrency } from "../../lib/currency";
import { useAuthStore } from "../../lib/store";

const STATUT_ICONS: Record<SinistreStatut, any> = {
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
  CLOS: CheckCircle,
};

export default function SinistresList() {
  const navigate = useNavigate();
  const canCreate = useAuthStore((s) => s.hasPermission("sinistres:create"));
  const [filters, setFilters] = useState<{
    statut?: SinistreStatut;
    cedanteId?: string;
  }>({});
  const [page, setPage] = useState(1);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["sinistres", filters, page],
    queryFn: () => sinistresApi.getAll({ ...filters, page, limit: 50 }),
  });

  const { data: kpis } = useQuery({
    queryKey: ["sinistres-kpis"],
    queryFn: () => sinistresApi.getKpis(),
  });

  const sinistres = data?.data?.data ?? [];
  const totalPages = Math.max(1, data?.data?.totalPages ?? 1);

  return (
    <div className="p-8">
      <div className="flex justify-between items-center mb-6">
        <h1 className="font-display text-3xl font-bold text-foreground">
          Sinistres
        </h1>
        {canCreate && <button
          onClick={() => navigate("/sinistres/new")}
          className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-full hover:bg-primary/90"
        >
          <Plus size={20} />
          Nouveau Sinistre
        </button>}
      </div>

      {kpis?.data && (
        <div className="grid grid-cols-4 gap-4 mb-6">
          <div className="bg-card p-4 rounded-[var(--radius)] border border-border">
            <div className="text-sm text-muted-foreground">
              Total Sinistres ({kpis.data.year})
            </div>
            <div className="text-2xl font-bold">{kpis.data.totalSinistres}</div>
          </div>
          <div className="bg-card p-4 rounded-[var(--radius)] border border-border">
            <div className="text-sm text-muted-foreground">
              Réserves Totales
            </div>
            <div className="mt-1 space-y-1 text-sm font-bold text-warning">
              {Object.entries(kpis.data.reservesByCurrency ?? {}).map(
                ([currency, values]) => (
                  <div key={currency}>
                    {formatCurrency(values.reserves, currency)} {currency}
                  </div>
                ),
              )}
            </div>
          </div>
          <div className="bg-card p-4 rounded-[var(--radius)] border border-border">
            <div className="text-sm text-muted-foreground">
              Part Réassureurs
            </div>
            <div className="mt-1 space-y-1 text-sm font-bold text-primary">
              {Object.entries(kpis.data.reservesByCurrency ?? {}).map(
                ([currency, values]) => (
                  <div key={currency}>
                    {formatCurrency(values.partReassureurs, currency)} {currency}
                  </div>
                ),
              )}
            </div>
          </div>
          <div className="bg-card p-4 rounded-[var(--radius)] border border-border">
            <div className="text-sm text-muted-foreground">SAP Total</div>
            <div className="mt-1 space-y-1 text-sm font-bold">
              {Object.entries(kpis.data.sapByCurrency ?? {}).map(
                ([currency, amount]) => (
                  <div key={currency}>
                    {formatCurrency(amount, currency)} {currency}
                  </div>
                ),
              )}
            </div>
          </div>
        </div>
      )}

      <div className="bg-card rounded-[var(--radius)] border border-border mb-4 p-4">
        <div className="flex gap-4">
          <select
            value={filters.statut || ""}
            onChange={(e) => {
              setPage(1);
              setFilters({
                ...filters,
                statut: (e.target.value || undefined) as SinistreStatut,
              });
            }}
            className="border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2"
          >
            <option value="">Tous les statuts</option>
            {Object.entries(STATUT_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center items-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
        </div>
      ) : (
        isError ? (
          <div role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/5 p-6 text-sm text-destructive">
            {(error as any)?.response?.data?.message ?? "Impossible de charger les sinistres. Vérifiez votre accès et réessayez."}
          </div>
        ) : (
        <div className="bg-card rounded-[var(--radius)] border border-border overflow-hidden">
          <table className="w-full">
            <thead className="bg-muted">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                  N° Sinistre
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                  Affaire
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                  Cédante
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                  Date Survenance
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                  Réserves
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                  Part Réass.
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                  Statut
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sinistres.map((s: Sinistre) => {
                const StatusIcon = STATUT_ICONS[s.statut];
                return (
                  <tr key={s.id} className="hover:bg-muted/60">
                    <td className="px-6 py-4 text-sm font-medium text-primary">
                      {s.numero}
                    </td>
                    <td className="px-6 py-4 text-sm">{s.affaire?.numero}</td>
                    <td className="px-6 py-4 text-sm">
                      {s.affaire?.cedante?.raisonSociale}
                    </td>
                    <td className="px-6 py-4 text-sm">
                      {new Date(s.dateSurvenance).toLocaleDateString("fr-FR")}
                    </td>
                    <td className="px-6 py-4 text-sm font-semibold">
                      {formatCurrency(
                        s.reserves ?? 0,
                        s.affaire?.currency ?? "TND",
                      )}
                    </td>
                    <td className="px-6 py-4 text-sm">
                      {formatCurrency(
                        s.partReassureurs ?? 0,
                        s.affaire?.currency ?? "TND",
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium ${STATUT_COLORS[s.statut]}`}
                      >
                        <StatusIcon size={14} />
                        {STATUT_LABELS[s.statut]}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <button
                        onClick={() => navigate(`/sinistres/${s.id}`)}
                        className="text-primary hover:text-primary/80"
                      >
                        <Eye size={18} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {sinistres.length === 0 && (
            <div className="text-center py-12 text-muted-foreground">
              Aucun sinistre trouvé
            </div>
          )}
        </div>
        )
      )}
      {!isLoading && !isError && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            Page {data?.data?.page ?? page} sur {totalPages} · {data?.data?.total ?? sinistres.length} sinistre(s)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded-full border px-3 py-1.5 disabled:opacity-50"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Précédent
            </button>
            <button
              type="button"
              className="rounded-full border px-3 py-1.5 disabled:opacity-50"
              disabled={page >= totalPages}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            >
              Suivant
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
