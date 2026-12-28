import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X, DollarSign } from 'lucide-react';
import { bordereauxApi } from '../../api/bordereaux.api';
import type { Bordereau, PaymentMode, PayDto } from '../../types/bordereau.types';
import { formatAmount, formatMillimes, toMillimes, toWireNumber } from '../../lib/bordereau-money';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import DecimalInput from '../../components/ui/DecimalInput';
import BordereauErrorBanner from './BordereauErrorBanner';
import { PAYMENT_MODES } from './bordereau-constants';
import { todayLocal, toErrorMessages } from './bordereau-helpers';
import { financesApi } from '../../api/finances.api';
import { DecaissementStatut } from '../../types/finance.types';

interface Props { isOpen: boolean; onClose: () => void; bordereau: Bordereau }

const fieldCls = 'w-full border border-border bg-background rounded-2xl px-4 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2';
const ZERO = BigInt(0);

export default function BordereauPaymentModal({ isOpen, onClose, bordereau }: Props) {
  const queryClient = useQueryClient();

  // Exact outstanding amount (millimes) — the server refuses an over-payment, so the form does too.
  const outstanding = (() => {
    const total = toMillimes(bordereau.montantTotal) ?? ZERO;
    const settled = toMillimes(bordereau.montantRegle) ?? ZERO;
    const rest = total - settled;
    return rest > ZERO ? rest : ZERO;
  })();

  const [montant, setMontant] = useState<string | undefined>(() =>
    outstanding > ZERO ? `${outstanding / BigInt(1000)}.${String(outstanding % BigInt(1000)).padStart(3, '0')}` : undefined);
  const [modePaiement, setModePaiement] = useState<PaymentMode>('VIREMENT');
  const [datePaiement, setDatePaiement] = useState(todayLocal());
  const [referenceBancaire, setReferenceBancaire] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [encaissementId, setEncaissementId] = useState('');
  const [decaissementId, setDecaissementId] = useState('');
  const [lettrageItemId, setLettrageItemId] = useState('');

  const encaissementsQuery = useQuery({
    queryKey: ['eligible-bordereau-encaissements', bordereau.cedanteId ?? null],
    queryFn: async () => (await financesApi.getEncaissements({ cedanteId: bordereau.cedanteId, limit: 100 })).data.data,
  });
  const decaissementsQuery = useQuery({
    queryKey: ['eligible-bordereau-decaissements'],
    queryFn: async () => (await financesApi.getDecaissements({ limit: 100 })).data.data,
  });
  const lettragesQuery = useQuery({
    queryKey: ['eligible-bordereau-lettrage-items', bordereau.id],
    queryFn: async () => (await financesApi.getLettrages({ limit: 100 })).data.data,
  });
  const eligibleEncaissements = (encaissementsQuery.data ?? []).filter((encaissement) =>
    encaissement.isValidated
    && Boolean(encaissement.validatedAt)
    && Boolean(encaissement.validatedByUserId)
    && encaissement.bankMovement?.isReconciled === true
    && encaissement.currency === bordereau.currency
    && (!bordereau.cedanteId || encaissement.cedanteId === bordereau.cedanteId));
  const eligibleDecaissements = (decaissementsQuery.data ?? []).filter((decaissement) =>
    decaissement.statut === DecaissementStatut.EXECUTE
    && decaissement.bankMovement?.isReconciled === true
    && decaissement.currency === bordereau.currency
    && (!!bordereau.reassureurCode
      ? decaissement.reassureur?.code === bordereau.reassureurCode
      : true));
  const eligibleLettrageItems = (lettragesQuery.data ?? []).flatMap((lettrage) =>
    (lettrage.items ?? [])
      .filter((item) =>
        item.bordereauId === bordereau.id
        && item.isLettre
        && item.isAllocated !== true
        && item.isHistoricalUnprojected !== true)
      .map((item) => ({ item, lettrage })));

  const mode = PAYMENT_MODES.find((m) => m.value === modePaiement)!;
  const typed = toMillimes(montant);
  const closesBordereau = typed !== undefined && typed === outstanding && outstanding > ZERO;
  const isPartial = typed !== undefined && typed > ZERO && typed < outstanding;

  const paymentMutation = useMutation({
    mutationFn: (payload: PayDto) => bordereauxApi.pay(bordereau.id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bordereau', bordereau.id] });
      queryClient.invalidateQueries({ queryKey: ['bordereaux'] });
      queryClient.invalidateQueries({ queryKey: ['bordereaux-stats'] });
      queryClient.invalidateQueries({ queryKey: ['bordereaux-overdue'] });
      queryClient.invalidateQueries({ queryKey: ['bordereaux-due-soon'] });
      onClose();
    },
    onError: async (err) => setErrors(await toErrorMessages(err, "Le paiement n'a pas pu être enregistré.")),
  });

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const problems: string[] = [];
    if (typed === undefined || typed <= ZERO) problems.push('Le montant doit être supérieur à 0.');
    else if (typed > outstanding) problems.push(`Le paiement dépasse le solde restant (${formatAmount(formatMillimes(outstanding).replace(/\s/g, '').replace(',', '.'), bordereau.currency)}).`);
    if (!datePaiement) problems.push('La date de paiement est requise.');
    else if (datePaiement > todayLocal()) problems.push('La date de paiement ne peut pas être dans le futur.');
    const ref = referenceBancaire.trim();
    if (mode.referenceRequired && !ref) problems.push(`La référence bancaire est requise pour un paiement par ${mode.label.toLowerCase()}.`);
    if (ref.length > 100) problems.push('La référence est limitée à 100 caractères.');
    if (notes.length > 1000) problems.push('Les notes sont limitées à 1000 caractères.');
    if (modePaiement === 'COMPENSATION' && !lettrageItemId.trim()) {
      problems.push('LettrageItem requis pour une compensation.');
    }
    if (modePaiement !== 'COMPENSATION' && !encaissementId.trim() && !decaissementId.trim()) {
      problems.push('Encaissement ou décaissement requis.');
    }
    if (encaissementId.trim() && decaissementId.trim()) {
      problems.push("Sélectionnez un encaissement ou un décaissement, pas les deux.");
    }
    if (problems.length > 0) { setErrors(problems); return; }

    setErrors([]);
    paymentMutation.mutate({
      montant: toWireNumber(montant)!,
      modePaiement,
      datePaiement,
      ...(ref && { referenceBancaire: ref }),
      ...(notes.trim() && { notes: notes.trim() }),
      ...(encaissementId.trim() && { encaissementId: encaissementId.trim() }),
      ...(decaissementId.trim() && { decaissementId: decaissementId.trim() }),
      ...(lettrageItemId.trim() && { lettrageItemId: lettrageItemId.trim() }),
    });
  };

  const pending = paymentMutation.isPending;
  const outstandingText = formatAmount(bordereau.soldeExact ?? bordereau.solde, bordereau.currency);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Enregistrer un paiement">
      <Card className="max-h-[90vh] w-full max-w-2xl overflow-y-auto">
        <div className="p-6">
          <div className="mb-6 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="rounded-xl bg-success/15 p-2"><DollarSign className="text-success" size={24} /></div>
              <div>
                <h2 className="text-2xl font-bold text-foreground">Enregistrer un paiement</h2>
                <p className="text-muted-foreground">Bordereau {bordereau.numero}</p>
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={onClose} aria-label="Fermer"><X size={20} /></Button>
          </div>

          <div className="mb-6 rounded-2xl border border-primary/30 bg-primary/10 p-4">
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <span className="text-muted-foreground">Solde actuel</span>
                <p className="text-xl font-bold text-primary tabular-nums">{outstandingText}</p>
              </div>
              {(toMillimes(bordereau.montantRegle) ?? ZERO) > ZERO && (
                <div>
                  <span className="text-muted-foreground">Déjà réglé</span>
                  <p className="text-lg font-semibold text-success tabular-nums">{formatAmount(bordereau.montantRegle, bordereau.currency)}</p>
                </div>
              )}
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-6">
            {modePaiement === 'COMPENSATION' ? (
              <div>
                <label className="mb-2 block text-sm font-medium">LettrageItem <span className="text-destructive">*</span></label>
                <select value={lettrageItemId} onChange={(event) => setLettrageItemId(event.target.value)} className={fieldCls} disabled={pending}>
                  <option value="">Sélectionner un LettrageItem éligible</option>
                  {eligibleLettrageItems.map(({ item, lettrage }) => (
                    <option key={item.id} value={item.id}>
                      {lettrage.reference} — {item.bordereauId} — {formatAmount(item.montant, bordereau.currency)}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-2 block text-sm font-medium">Encaissement</label>
                  <select value={encaissementId} onChange={(event) => { setEncaissementId(event.target.value); setDecaissementId(''); }} className={fieldCls} disabled={pending}>
                    <option value="">Sélectionner un encaissement éligible</option>
                    {eligibleEncaissements.map((encaissement) => (
                      <option key={encaissement.id} value={encaissement.id}>
                        {encaissement.reference} — {formatAmount(encaissement.montant, encaissement.currency)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">Décaissement</label>
                  <select value={decaissementId} onChange={(event) => { setDecaissementId(event.target.value); setEncaissementId(''); }} className={fieldCls} disabled={pending}>
                    <option value="">Sélectionner un décaissement éligible</option>
                    {eligibleDecaissements.map((decaissement) => (
                      <option key={decaissement.id} value={decaissement.id}>
                        {decaissement.reference} — {formatAmount(decaissement.montant, decaissement.currency)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
            <div>
              <label className="mb-2 block text-sm font-medium">Montant du paiement <span className="text-destructive">*</span></label>
              <div className="relative">
                <DecimalInput
                  value={montant}
                  exact
                  onExactChange={setMontant}
                  disabled={pending}
                  required
                  className={`${fieldCls} pr-16 text-right tabular-nums`}
                />
                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground">{bordereau.currency}</span>
              </div>
              {isPartial && typed !== undefined && (
                <p className="mt-1 text-sm text-warning">Paiement partiel — solde restant : {formatAmount(formatMillimes(outstanding - typed).replace(/\s/g, '').replace(',', '.'), bordereau.currency)}</p>
              )}
              {closesBordereau && <p className="mt-1 text-sm text-success">✓ Ce paiement soldera le bordereau (statut → Acquitté)</p>}
              {typed !== undefined && typed > outstanding && <p className="mt-1 text-sm text-destructive">Le montant dépasse le solde restant.</p>}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-2 block text-sm font-medium">Mode de paiement <span className="text-destructive">*</span></label>
                <select value={modePaiement} disabled={pending} onChange={(e) => setModePaiement(e.target.value as PaymentMode)} className={fieldCls} required>
                  {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-2 block text-sm font-medium">Date de paiement <span className="text-destructive">*</span></label>
                <input type="date" value={datePaiement} disabled={pending} onChange={(e) => setDatePaiement(e.target.value)} className={fieldCls} required max={todayLocal()} />
              </div>
            </div>

            <div>
              <label className="mb-2 block text-sm font-medium">
                Référence bancaire {mode.referenceRequired && <span className="text-destructive">*</span>}
              </label>
              <input
                type="text" value={referenceBancaire} maxLength={100} disabled={pending} required={mode.referenceRequired}
                onChange={(e) => setReferenceBancaire(e.target.value)} className={fieldCls} placeholder="N° de virement, de chèque, de traite…"
              />
            </div>

            <div>
              <label className="mb-2 block text-sm font-medium">Notes</label>
              <textarea value={notes} maxLength={1000} disabled={pending} onChange={(e) => setNotes(e.target.value)} className={fieldCls} rows={3} />
            </div>

            <p className="text-xs text-muted-foreground">
              Pour joindre un justificatif (relevé bancaire, avis SWIFT), utilisez l'onglet Documents après l'enregistrement du paiement.
            </p>

            <BordereauErrorBanner errors={errors} onDismiss={() => setErrors([])} />

            <div className="flex gap-3 border-t pt-4">
              <Button type="submit" className="flex-1" disabled={pending || outstanding === ZERO}>
                {pending ? 'Enregistrement…' : 'Enregistrer le paiement'}
              </Button>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Annuler</Button>
            </div>
          </form>
        </div>
      </Card>
    </div>
  );
}
