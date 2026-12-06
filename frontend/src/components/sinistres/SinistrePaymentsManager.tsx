import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { sinistresApi } from '../../api/sinistres.api';
import { formatCurrency } from '../../lib/currency';
import type { SinistrePayment } from '../../types/sinistre.types';

interface Props {
  sinistreId: string;
  payments: SinistrePayment[];
  currency: string;
  editable: boolean;
}

export default function SinistrePaymentsManager({ sinistreId, payments, currency, editable }: Props) {
  const queryClient = useQueryClient();
  const [datePaiement, setDatePaiement] = useState(new Date().toISOString().slice(0, 10));
  const [montant100, setMontant100] = useState('');
  const [notes, setNotes] = useState('');
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['sinistre', sinistreId] });

  const savePayment = useMutation({
    mutationFn: () => {
      const payload = {
      datePaiement: new Date(`${datePaiement}T12:00:00`).toISOString(),
      montant100: Number(montant100),
      exercice: Number(datePaiement.slice(0, 4)),
      notes: notes.trim() || undefined,
      };
      return editingPaymentId
        ? sinistresApi.updatePayment(sinistreId, editingPaymentId, payload)
        : sinistresApi.addPayment(sinistreId, payload);
    },
    onSuccess: () => {
      setMontant100('');
      setNotes('');
      setEditingPaymentId(null);
      setError('');
      refresh();
    },
    onError: (e: any) => setError(e.response?.data?.message || 'Échec de l’enregistrement du règlement'),
  });
  const deletePayment = useMutation({
    mutationFn: (paymentId: string) => sinistresApi.deletePayment(sinistreId, paymentId),
    onSuccess: refresh,
    onError: (e: any) => setError(e.response?.data?.message || 'Échec de la suppression du règlement'),
  });

  return (
    <section className="space-y-4">
      <div>
        <h3 className="text-lg font-semibold">Règlements de la cédante</h3>
        <p className="text-sm text-muted-foreground">Chaque paiement conserve sa date et son exercice. Les parts réassureurs sont recalculées automatiquement.</p>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {payments.length === 0 ? (
        <p className="rounded-2xl bg-gray-50 p-4 text-sm text-gray-500">Aucun paiement enregistré.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="p-3 text-left">Date de paiement</th>
                <th className="p-3 text-left">Exercice</th>
                <th className="p-3 text-right">Payé à 100%</th>
                <th className="p-3 text-left">Parts réassureurs</th>
                {editable && <th className="p-3" />}
              </tr>
            </thead>
            <tbody className="divide-y">
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <td className="p-3">{new Date(payment.datePaiement).toLocaleDateString('fr-FR')}</td>
                  <td className="p-3">{payment.exercice}</td>
                  <td className="p-3 text-right font-medium">{formatCurrency(payment.montant100, currency)}</td>
                  <td className="p-3">
                    <div className="space-y-1">
                      {(payment.participations ?? []).map((part) => (
                        <div key={part.reassureurCode}>
                          {part.reassureurCode}: {part.partPct}% — {formatCurrency(part.montantPart, currency)}
                        </div>
                      ))}
                    </div>
                  </td>
                  {editable && (
                    <td className="p-3 text-right">
                      <button type="button" aria-label="Modifier le règlement"
                        disabled={savePayment.isPending}
                        onClick={() => {
                          setEditingPaymentId(payment.id);
                          setDatePaiement(new Date(payment.datePaiement).toISOString().slice(0, 10));
                          setMontant100(String(payment.montant100));
                          setNotes(payment.notes ?? '');
                          setError('');
                        }}
                        className="mr-3 text-primary disabled:opacity-50">
                        Modifier
                      </button>
                      <button type="button" aria-label="Supprimer le règlement"
                        disabled={deletePayment.isPending}
                        onClick={() => {
                          if (window.confirm('Supprimer ce règlement ?')) deletePayment.mutate(payment.id);
                        }}
                        className="text-destructive disabled:opacity-50">
                        <Trash2 size={16} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editable && (
        <form className="grid gap-3 rounded-2xl border p-4 md:grid-cols-4" onSubmit={(event) => {
          event.preventDefault();
          if (!datePaiement || !Number(montant100) || Number(montant100) <= 0) {
            setError('Saisissez une date et un montant supérieur à zéro.');
            return;
          }
          savePayment.mutate();
        }}>
        <h4 className="md:col-span-4 text-sm font-semibold">
          {editingPaymentId ? 'Modifier le règlement' : 'Ajouter un règlement'}
        </h4>
          <label className="text-sm">Date paiement
            <input required type="date" value={datePaiement} onChange={(e) => setDatePaiement(e.target.value)}
              className="mt-1 w-full rounded-2xl border bg-background px-2 py-2" />
          </label>
          <label className="text-sm">Montant payé à 100%
            <input required type="number" min="0.001" step="0.001" value={montant100}
              onChange={(e) => setMontant100(e.target.value)}
              className="mt-1 w-full rounded-2xl border bg-background px-2 py-2" />
          </label>
          <label className="text-sm">Note
            <input value={notes} onChange={(e) => setNotes(e.target.value)}
              className="mt-1 w-full rounded-2xl border bg-background px-2 py-2" />
          </label>
          <button type="submit" disabled={savePayment.isPending}
            className="mt-auto inline-flex items-center justify-center gap-2 rounded-full bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50">
            {editingPaymentId ? 'Enregistrer' : <><Plus size={16} /> Ajouter</>}
          </button>
          {editingPaymentId && (
            <button type="button" className="md:col-span-4 text-sm text-muted-foreground"
              onClick={() => {
                setEditingPaymentId(null);
                setMontant100('');
                setNotes('');
                setDatePaiement(new Date().toISOString().slice(0, 10));
                setError('');
              }}>
              Annuler la modification
            </button>
          )}
        </form>
      )}
    </section>
  );
}
