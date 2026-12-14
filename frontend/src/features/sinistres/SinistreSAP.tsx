import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { sinistresApi } from '../../api/sinistres.api';
import { formatCurrency } from '../../lib/currency';
import type { Sinistre } from '../../types/sinistre.types';

interface Props { sinistre: Sinistre; editable: boolean }

export default function SinistreSAP({ sinistre, editable }: Props) {
  const queryClient = useQueryClient();
  const [showAdjustForm, setShowAdjustForm] = useState(false);
  const [exercice, setExercice] = useState(new Date().getFullYear());
  const [adjustData, setAdjustData] = useState({ sap: sinistre.sap ?? 0, note: '' });
  const selectedSap = sinistre.saps?.find((entry) => entry.exercice === exercice);
  const selectedReserves = sinistre.reserveSnapshots?.find((entry) => entry.exercice === exercice)?.reserves;
  const canAdjustSelectedYear =
    selectedReserves !== undefined || exercice === new Date().getUTCFullYear();

  const adjustMutation = useMutation({
    mutationFn: () => sinistresApi.adjustSap(sinistre.id, {
      ...adjustData,
      ...(selectedReserves !== undefined || exercice !== new Date().getUTCFullYear() ? { exercice } : {}),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sinistre', sinistre.id] });
      setShowAdjustForm(false);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    adjustMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-orange-50 p-4 rounded-2xl">
          <div className="text-sm text-orange-600 font-medium">Réserves au 31/12/{exercice}</div>
          <div className="text-2xl font-bold text-orange-900">{formatCurrency(Number(selectedReserves ?? sinistre.reserves ?? 0), sinistre.affaire.currency)}</div>
          <p className="text-xs text-orange-700 mt-1">Snapshot annuel si disponible, sinon réserves actuelles.</p>
        </div>
        <div className="bg-primary/10 border border-primary/30 p-4 rounded-2xl">
          <div className="text-sm text-primary font-medium">SAP déclaré au 31/12/{exercice}</div>
          <div className="text-2xl font-bold text-foreground">{selectedSap ? formatCurrency(Number(selectedSap.sap), sinistre.affaire.currency) : "Non déclaré"}</div>
          <p className="text-xs text-blue-700 mt-1">Valeur annuelle enregistrée avec traçabilité.</p>
        </div>
        <div className="bg-green-50 p-4 rounded-2xl">
          <div className="text-sm text-green-600 font-medium">Part Réassureurs</div>
          <div className="text-2xl font-bold text-green-900">{formatCurrency(sinistre.partReassureurs ?? 0, sinistre.affaire.currency)}</div>
        </div>
      </div>

      <label className="block max-w-xs text-sm font-medium">Exercice SAP
        <input type="number" min="1980" max="2100" step="1" value={exercice} onChange={(e) => setExercice(Number(e.target.value))} className="mt-1 w-full border rounded-2xl px-3 py-2" />
      </label>
      {editable && !canAdjustSelectedYear && <p role="status" className="text-sm text-muted-foreground">Aucun snapshot de réserves n’existe pour cet exercice; le backend ne permet pas d’y déclarer le SAP.</p>}

      <div className="rounded-2xl border p-4">
        <h4 className="font-semibold mb-3">Historique SAP et réserves au 31/12</h4>
        {(sinistre.saps?.length ?? 0) === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun arrêté SAP annuel enregistré.</p>
        ) : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-muted"><tr><th className="p-2 text-left">Exercice</th><th className="p-2 text-right">SAP</th><th className="p-2 text-right">Réserves à l’arrêté</th><th className="p-2 text-left">Date</th></tr></thead><tbody className="divide-y">{[...(sinistre.saps ?? [])].sort((a, b) => b.exercice - a.exercice).map((entry) => <tr key={entry.exercice}><td className="p-2">{entry.exercice}</td><td className="p-2 text-right">{formatCurrency(Number(entry.sap), sinistre.affaire.currency)}</td><td className="p-2 text-right">{formatCurrency(Number(entry.reserves), sinistre.affaire.currency)}</td><td className="p-2">{new Date(entry.dateArrete).toLocaleDateString('fr-FR')}</td></tr>)}</tbody></table></div>
        )}
      </div>

      {adjustMutation.isError && <p role="alert" className="text-sm text-destructive">{(adjustMutation.error as any)?.response?.data?.message ?? "Impossible d’enregistrer le SAP."}</p>}
      {editable && !showAdjustForm ? (
        <button
          disabled={!canAdjustSelectedYear}
          onClick={() => {
            setAdjustData({ sap: Number(selectedSap?.sap ?? 0), note: '' });
            setShowAdjustForm(true);
          }}
          className="w-full bg-blue-600 text-white px-4 py-2 rounded-full hover:bg-blue-700 disabled:opacity-50"
        >
          Ajuster le SAP
        </button>
      ) : editable ? (
        <form onSubmit={handleSubmit} className="bg-gray-50 p-4 rounded-2xl space-y-4">
          <div className="flex justify-between items-center">
            <h4 className="font-semibold">Ajustement du SAP</h4>
            <button type="button" onClick={() => setShowAdjustForm(false)} className="text-gray-500 hover:text-gray-700">
              <X size={20} />
            </button>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Nouveau montant SAP</label>
            <input
              type="number" min="0" step="0.001" required
              value={adjustData.sap}
              onChange={(e) => setAdjustData({ ...adjustData, sap: parseFloat(e.target.value) })}
              className="w-full border rounded-2xl px-3 py-2"
            />
            <p className="text-xs text-gray-500 mt-1">Valeur absolue déclarée pour l’exercice {exercice}.</p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Note</label>
            <textarea
              value={adjustData.note}
              onChange={(e) => setAdjustData({ ...adjustData, note: e.target.value })}
              rows={3}
              className="w-full border rounded-2xl px-3 py-2"
            />
          </div>

          <div className="flex gap-2">
            <button type="button" onClick={() => setShowAdjustForm(false)} className="flex-1 border rounded-full px-4 py-2 hover:bg-gray-50">
              Annuler
            </button>
            <button
              type="submit"
              disabled={adjustMutation.isPending}
              className="flex-1 bg-blue-600 text-white rounded-full px-4 py-2 hover:bg-blue-700 disabled:opacity-50"
            >
              {adjustMutation.isPending ? 'Ajustement...' : 'Confirmer'}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
