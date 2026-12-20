import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, Clock, Send, PhoneCall, DollarSign, FileCheck } from 'lucide-react';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Badge } from '../../components/ui/badge';
import { sinistresApi } from '../../api/sinistres.api';
import { formatCurrency } from '../../lib/currency';
import type { CashCall, CashCallStatut } from '../../types/cash-call.types';

interface Props {
  sinistreId: string;
  cashCalls: CashCall[];
  currency: string;
  editable: boolean;
  appelAuComptant: boolean;
}

const STATUT_CONFIG: Record<CashCallStatut, { label: string; color: string; icon: any }> = {
  DECLENCHE: { label: 'Déclenché', color: 'bg-primary/15 text-primary border border-primary/30', icon: Clock },
  REASSUREUR_CONTACTE: { label: 'Réassureur Contacté', color: 'bg-purple-100 text-purple-800', icon: Send },
  EN_ATTENTE_PAIEMENT: { label: 'En Attente Paiement', color: 'bg-yellow-100 text-yellow-800', icon: PhoneCall },
  PAIEMENT_RECU: { label: 'Paiement Reçu', color: 'bg-green-100 text-green-800', icon: CheckCircle },
  LETTRE: { label: 'Lettré', color: 'bg-muted text-foreground border border-border', icon: FileCheck },
};

// Mirrors CashCallService.advanceStatut()'s real transition map exactly —
// PAIEMENT_RECU is deliberately absent as a generic-advance target; it's
// only reachable through recordPayment() below.
const NEXT_STATUT: Partial<Record<CashCallStatut, CashCallStatut>> = {
  DECLENCHE: 'REASSUREUR_CONTACTE',
  REASSUREUR_CONTACTE: 'EN_ATTENTE_PAIEMENT',
  PAIEMENT_RECU: 'LETTRE',
};

export default function CashCallManager({ sinistreId, cashCalls, currency, editable, appelAuComptant }: Props) {
  const queryClient = useQueryClient();
  const [triggerForm, setTriggerForm] = useState(false);
  const [paymentForm, setPaymentForm] = useState(false);
  const [selectedCashCallId, setSelectedCashCallId] = useState<string | null>(
    cashCalls.length === 1 ? cashCalls[0].id : null,
  );
  const [montantDemande, setMontantDemande] = useState("");
  const [notes, setNotes] = useState('');
  const [montantRecu, setMontantRecu] = useState("");
  const [encaissementId, setEncaissementId] = useState("");
  const [error, setError] = useState("");

  const orderedCashCalls = [...cashCalls].sort(
    (left, right) =>
      new Date(right.dateDeclenche).getTime() -
      new Date(left.dateDeclenche).getTime(),
  );
  const selectedCashCall =
    orderedCashCalls.find((item) => item.id === selectedCashCallId) ??
    (!selectedCashCallId && orderedCashCalls.length === 1
      ? orderedCashCalls[0]
      : null);
  const canTrigger = editable && appelAuComptant;
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['sinistre', sinistreId] });

  const triggerMutation = useMutation({
    mutationFn: () => sinistresApi.triggerCashCall(sinistreId, { montantDemande: Number(montantDemande), notes: notes || undefined }),
    onSuccess: (response) => {
      setSelectedCashCallId(response.data.id);
      invalidate();
      setTriggerForm(false);
    },
    onError: (e: any) => setError(e.response?.data?.message || 'Impossible de déclencher le Cash Call.'),
  });

  const advanceMutation = useMutation({
    mutationFn: (statut: CashCallStatut) => {
      if (!selectedCashCall) throw new Error('Choisissez un Cash Call à mettre à jour.');
      return sinistresApi.advanceCashCall(sinistreId, selectedCashCall.id, statut);
    },
    onSuccess: () => { setError(''); invalidate(); },
    onError: (e: any) => setError(e.response?.data?.message || 'Impossible de faire avancer le Cash Call.'),
  });

  const paymentMutation = useMutation({
    mutationFn: () => {
      if (!selectedCashCall) throw new Error('Choisissez un Cash Call à mettre à jour.');
      if (!encaissementId.trim()) throw new Error('Un encaissement est obligatoire pour enregistrer le paiement.');
      return sinistresApi.recordCashCallPayment(
        sinistreId,
        selectedCashCall.id,
        { montantRecu: Number(montantRecu), encaissementId: encaissementId.trim() },
      );
    },
    onSuccess: () => { invalidate(); setPaymentForm(false); setEncaissementId(''); setError(''); },
    onError: (e: any) => setError(e.response?.data?.message || 'Impossible d’enregistrer le paiement du Cash Call.'),
  });
  const config = selectedCashCall
    ? STATUT_CONFIG[selectedCashCall.statut]
    : null;
  const StatusIcon = config?.icon;
  const nextStatut = selectedCashCall
    ? NEXT_STATUT[selectedCashCall.statut]
    : undefined;

  return (
    <Card className="p-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-semibold">Cash Calls ({cashCalls.length})</h3>
        {config && StatusIcon && (
          <Badge className={config.color}>
            <StatusIcon size={14} className="mr-1" />
            {config.label}
          </Badge>
        )}
      </div>
      {error && <p role="alert" className="mb-3 text-sm text-destructive">{error}</p>}
      {!appelAuComptant && cashCalls.length === 0 && <p className="mb-3 text-sm text-muted-foreground">Aucun appel au comptant n’a été signalé pour ce dossier.</p>}

      {orderedCashCalls.length > 1 && (
        <div className="mb-4">
          <label htmlFor="cash-call-selector" className="block text-sm font-medium mb-2">
            Sélectionner le Cash Call à gérer
          </label>
          <select
            id="cash-call-selector"
            value={selectedCashCall?.id ?? ''}
            onChange={(event) => {
              setSelectedCashCallId(event.target.value || null);
              setPaymentForm(false);
            }}
            className="w-full border rounded-2xl px-3 py-2"
          >
            <option value="">Choisir un Cash Call...</option>
            {orderedCashCalls.map((item) => (
              <option key={item.id} value={item.id}>
                {new Date(item.dateDeclenche).toLocaleDateString('fr-FR')}
                {' — '}
                {STATUT_CONFIG[item.statut].label}
                {' — '}
                {formatCurrency(item.montantDemande, currency)}
                {' — '}
                #{item.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </div>
      )}

      {selectedCashCall && (
        <>
          <div className="grid grid-cols-2 gap-4 mb-4">
            <div>
              <div className="text-sm text-gray-600">Montant Demandé</div>
              <div className="font-semibold text-lg">{formatCurrency(selectedCashCall.montantDemande, currency)}</div>
            </div>
            <div>
              <div className="text-sm text-gray-600">Montant Reçu</div>
              <div className="font-semibold text-lg">
                {selectedCashCall.montantRecu != null ? formatCurrency(selectedCashCall.montantRecu, currency) : '—'}
              </div>
            </div>
            <div>
              <div className="text-sm text-gray-600">Date Déclenchement</div>
              <div>{new Date(selectedCashCall.dateDeclenche).toLocaleDateString('fr-FR')}</div>
            </div>
            <div>
              <div className="text-sm text-gray-600">Date Paiement</div>
              <div>{selectedCashCall.datePaiement ? new Date(selectedCashCall.datePaiement).toLocaleDateString('fr-FR') : '—'}</div>
            </div>
          </div>

          {selectedCashCall.notes && (
            <div className="mb-4">
              <div className="text-sm text-gray-600 mb-1">Notes</div>
              <div className="text-sm">{selectedCashCall.notes}</div>
            </div>
          )}

          {/* Payment capture — the only path to PAIEMENT_RECU */}
          {editable && selectedCashCall.statut === 'EN_ATTENTE_PAIEMENT' && (
            !paymentForm ? (
              <Button onClick={() => setPaymentForm(true)} className="gap-2">
                <DollarSign size={16} /> Enregistrer le Paiement
              </Button>
            ) : (
              <form onSubmit={(event) => { event.preventDefault(); paymentMutation.mutate(); }} className="space-y-3 border-t pt-4">
                <div>
                  <label className="block text-sm font-medium mb-2">Montant Reçu ({currency})</label>
                  <input
                    type="number" min="0.001" step="0.001" required
                    value={montantRecu}
                    onChange={(event) => setMontantRecu(event.target.value)}
                    className="w-full border rounded-2xl px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-2">ID de l’encaissement comptable</label>
                  <input required value={encaissementId} onChange={(event) => setEncaissementId(event.target.value)} className="w-full border rounded-2xl px-3 py-2" />
                </div>
                <div className="flex gap-2">
                  <Button type="submit" disabled={paymentMutation.isPending}>
                    {paymentMutation.isPending ? 'Enregistrement...' : 'Confirmer le Paiement'}
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setPaymentForm(false)}>Annuler</Button>
                </div>
              </form>
            )
          )}

          {/* Generic linear advance, for every transition except → PAIEMENT_RECU */}
          {editable && nextStatut && selectedCashCall.statut !== 'EN_ATTENTE_PAIEMENT' && (
            <Button
              variant="outline"
              onClick={() => advanceMutation.mutate(nextStatut)}
              disabled={advanceMutation.isPending}
            >
              Passer à « {STATUT_CONFIG[nextStatut].label} »
            </Button>
          )}
        </>
      )}

      {!selectedCashCall && orderedCashCalls.length > 1 && (
        <p className="text-gray-500 mb-4">Choisissez le Cash Call à consulter ou à mettre à jour.</p>
      )}

      {orderedCashCalls.length === 0 && !triggerForm && (
        <p className="text-gray-500 mb-4">Aucun cash call déclenché pour ce sinistre.</p>
      )}

      {canTrigger && triggerForm ? (
        <form onSubmit={(event) => { event.preventDefault(); triggerMutation.mutate(); }} className="space-y-4 border-t pt-4">
          <div>
            <label className="block text-sm font-medium mb-2">Montant Demandé ({currency})</label>
            <input
              type="number" min="0.001" step="0.001" required
              value={montantDemande}
              onChange={(event) => setMontantDemande(event.target.value)}
              className="w-full border rounded-2xl px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-2">Notes</label>
            <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} className="w-full border rounded-2xl px-3 py-2" />
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={triggerMutation.isPending}>
              {triggerMutation.isPending ? 'Déclenchement...' : 'Déclencher'}
            </Button>
            <Button type="button" variant="outline" onClick={() => setTriggerForm(false)}>Annuler</Button>
          </div>
        </form>
      ) : canTrigger ? (
        <Button variant={cashCalls.length === 0 ? undefined : 'outline'} onClick={() => setTriggerForm(true)}>
          {cashCalls.length === 0 ? 'Déclencher un Cash Call' : 'Déclencher un autre Cash Call'}
        </Button>
      ) : null}
    </Card>
  );
}
