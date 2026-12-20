import { Mail, Clock, CheckCircle } from 'lucide-react';
import type { Sinistre } from '../../types/sinistre.types';
import { formatCurrency } from '../../lib/currency';

interface Props { sinistre: Sinistre }

// Rebuilt off real data only — SinistreParticipation.isNotified/notifiedAt
// (one point-in-time record per reinsurer) plus the general SinistreEvent
// timeline. No notification-history log exists on the backend; not
// inventing one here — see turn notes.
export default function SinistreCommunication({ sinistre }: Props) {
  const participations = sinistre.participations ?? [];
  const annualStatementOnly =
    (sinistre.events ?? []).some(
      (event) =>
        event.action === "Ajouté à l’état détaillé annuel des sinistres (SAP)" ||
        event.action === "QUEUED_FOR_ANNUAL_SINISTRE_STATEMENT",
    ) ||
    (sinistre.affaire?.type !== "FACULTATIVE" &&
      sinistre.affaire?.traiteData?.reassuranceType === "NON_PROPORTIONNEL");
  const reassureurMap = new Map(
    (sinistre.affaire?.reassureurs ?? []).map((r) => [r.reassureur.code, r.reassureur.raisonSociale]),
  );

  const communicationEvents = (sinistre.events ?? []).filter((e) =>
    /réassureur|notif|déclar|état détaillé annuel|annual_sinistre_statement/i.test(e.action),
  );

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold mb-4">
          {annualStatementOnly ? "Suivi de l’état annuel SAP" : "Notifications par Réassureur"}
        </h3>
        {participations.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground bg-muted rounded-2xl">
            {annualStatementOnly
              ? "Aucun avis individuel n’est prévu : le sinistre est inscrit à l’état détaillé annuel SAP."
              : "Aucun réassureur notifié — le sinistre doit être validé puis déclaré aux réassureurs."}
          </div>
        ) : (
          <div className="space-y-2">
            {participations.map((p) => (
              <div key={p.id} className="flex items-center justify-between p-4 bg-card border border-border rounded-2xl">
                <div className="flex items-center gap-3">
                  <Mail className={annualStatementOnly || p.isNotified ? 'text-green-600' : 'text-gray-400'} size={20} />
                  <div>
                    <div className="font-medium">{reassureurMap.get(p.reassureur?.code ?? p.reassureurCode ?? '') ?? p.reassureur?.raisonSociale ?? p.reassureurCode ?? p.reassureurId}</div>
                    <div className="text-sm text-gray-600">
                      Quote-part {p.partPct}%{p.montantPart != null && ` — ${formatCurrency(Number(p.montantPart), sinistre.affaire.currency)}`}
                    </div>
                  </div>
                </div>
                {annualStatementOnly ? (
                  <div className="flex items-center gap-1 text-sm text-green-700">
                    <CheckCircle size={16} />
                    Inclus dans l’état annuel SAP
                  </div>
                ) : p.isNotified ? (
                  <div className="flex items-center gap-1 text-sm text-green-700">
                    <CheckCircle size={16} />
                    Notifié le {p.notifiedAt ? new Date(p.notifiedAt).toLocaleDateString('fr-FR') : '—'}
                  </div>
                ) : (
                  <div className="flex items-center gap-1 text-sm text-gray-500">
                    <Clock size={16} />
                    Non notifié
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <h3 className="text-lg font-semibold mb-4">Historique des Événements Liés</h3>
        {communicationEvents.length === 0 ? (
          <div className="text-center py-8 text-gray-500 bg-gray-50 rounded-2xl">Aucun événement</div>
        ) : (
          <div className="space-y-2">
            {communicationEvents.map((e) => (
              <div key={e.id} className="bg-gray-50 p-3 rounded-2xl text-sm">
                <div className="flex justify-between">
                  <span className="font-medium">{e.action}</span>
                  <span className="text-gray-500">{new Date(e.date).toLocaleString('fr-FR')}</span>
                </div>
                <div className="text-gray-600">{e.actorLabel}{e.note && ` — ${e.note}`}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
