import { Fragment, useState } from 'react';
import { isAxiosError } from 'axios';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, Eye, Trash2 } from 'lucide-react';
import comptabiliteApi from '@/api/comptabilite.api';
import { formatDate } from '@/lib/currency';
import { JournalEntry, JournalEntryStatut } from '@/types/comptabilite.types';
import { formatExactCurrency, sumAmounts } from './money';
import { toast } from 'sonner';

function isJournalStatus(value: string): value is JournalEntryStatut {
  return value === JournalEntryStatut.BROUILLON || value === JournalEntryStatut.VALIDE;
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (!isAxiosError<{ message?: string | string[] }>(error)) return fallback;
  const message = error.response?.data?.message;
  return Array.isArray(message) ? message.join(', ') : message || fallback;
}

function treatyReference(entry: JournalEntry): string {
  return entry.traite?.referenceTraite ?? entry.affaire?.traiteData?.referenceTraite ?? '—';
}

function accountingPeriod(entry: JournalEntry): string {
  if (!entry.fiscalPeriod) return 'Non affecté';
  return entry.fiscalPeriod.mois === null
    ? `Exercice ${entry.fiscalPeriod.annee}`
    : `${String(entry.fiscalPeriod.mois).padStart(2, '0')}/${entry.fiscalPeriod.annee}`;
}

export default function JournalEntries() {
  const queryClient = useQueryClient();
  const [statut, setStatut] = useState<'' | JournalEntryStatut>('');
  const entriesQuery = useQuery({
    queryKey: ['journal-entries', statut],
    queryFn: async () => (await comptabiliteApi.getEntries({ statut: statut || undefined, limit: 100 })).data,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['journal-entries'] });
  const validateMutation = useMutation({
    mutationFn: (id: string) => comptabiliteApi.validateEntry(id),
    onSuccess: () => { toast.success('Écriture validée'); invalidate(); },
    onError: (error: unknown) => toast.error(getErrorMessage(error, 'Impossible de valider cette écriture')),
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => comptabiliteApi.deleteEntry(id),
    onSuccess: () => { toast.success('Écriture supprimée'); invalidate(); },
    onError: (error: unknown) => toast.error(getErrorMessage(error, 'Impossible de supprimer cette écriture')),
  });

  const entries = entriesQuery.data?.data ?? [];

  return (
    <div className="p-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Écritures comptables</h1>
          <p className="mt-1 text-sm text-muted-foreground">Sélectionnez une écriture pour consulter ses informations et lignes comptables complètes.</p>
        </div>
        <select
          aria-label="Filtrer par statut"
          value={statut}
          onChange={(event) => {
            const value = event.target.value;
            setStatut(value === '' ? '' : isJournalStatus(value) ? value : '');
          }}
          className="rounded-2xl border border-border bg-background px-3 py-2 text-sm"
        >
          <option value="">Tous les statuts</option>
          <option value={JournalEntryStatut.BROUILLON}>Brouillon</option>
          <option value={JournalEntryStatut.VALIDE}>Validées</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-[var(--radius)] border border-border bg-card">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className="px-3 py-3 text-left">N° / Pièce</th>
              <th className="px-3 py-3 text-left">Date</th>
              <th className="px-3 py-3 text-left">Exercice / période</th>
              <th className="px-3 py-3 text-left">Origine</th>
              <th className="px-3 py-3 text-left">Traité / affaire</th>
              <th className="px-3 py-3 text-left">Cédante</th>
              <th className="px-3 py-3 text-right">Débit TND</th>
              <th className="px-3 py-3 text-right">Crédit TND</th>
              <th className="px-3 py-3 text-left">Statut</th>
              <th className="px-3 py-3 text-left">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {entriesQuery.isLoading ? (
              <tr><td colSpan={10} className="px-4 py-8 text-center text-muted-foreground">Chargement des écritures...</td></tr>
            ) : entriesQuery.isError ? (
              <tr><td colSpan={10} className="px-4 py-8 text-center text-destructive">Impossible de charger les écritures comptables.</td></tr>
            ) : entries.length === 0 ? (
              <tr><td colSpan={10} className="px-4 py-8 text-center text-muted-foreground">Aucune écriture</td></tr>
            ) : entries.map((entry) => (
              <Fragment key={entry.id}>
                <tr className="hover:bg-muted/30">
                  <td className="px-3 py-3">
                    <Link to={`/comptabilite/entries/${entry.id}`} className="font-mono font-medium text-primary hover:underline">{entry.numero}</Link>
                    <span className="block text-xs text-muted-foreground">{entry.pieceComptable || 'Pièce non renseignée'}</span>
                  </td>
                  <td className="px-3 py-3">{formatDate(entry.dateEcriture)}</td>
                  <td className="px-3 py-3">{accountingPeriod(entry)}</td>
                  <td className="px-3 py-3">{entry.type}</td>
                  <td className="px-3 py-3">
                    <span className="block">{treatyReference(entry)}</span>
                    <span className="text-xs text-muted-foreground">{entry.affaire?.numero || '—'} · {entry.currency}</span>
                  </td>
                  <td className="px-3 py-3">{entry.affaire?.cedante?.raisonSociale || '—'}</td>
                  <td className="px-3 py-3 text-right">{formatExactCurrency(sumAmounts(entry.lines.map((line) => line.debit)))}</td>
                  <td className="px-3 py-3 text-right">{formatExactCurrency(sumAmounts(entry.lines.map((line) => line.credit)))}</td>
                  <td className="px-3 py-3">
                    <span className={`rounded-full border px-2 py-1 text-xs ${entry.statut === JournalEntryStatut.VALIDE ? 'border-success/30 bg-success/15 text-success' : 'border-warning/30 bg-warning/15 text-warning'}`}>
                      {entry.statut === JournalEntryStatut.VALIDE ? 'Validée' : 'Brouillon'}
                    </span>
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    <Link to={`/comptabilite/entries/${entry.id}`} className="mr-2 inline-flex items-center gap-1 text-primary hover:underline" aria-label={`Détails de ${entry.numero}`}>
                      <Eye size={15} /> Détails
                    </Link>
                    {entry.statut === JournalEntryStatut.BROUILLON && (
                      <>
                        <button
                          onClick={() => validateMutation.mutate(entry.id)}
                          disabled={validateMutation.isPending}
                          className="mr-2 inline-flex items-center gap-1 text-green-700 hover:underline disabled:opacity-50"
                        >
                          <CheckCircle size={15} /> Valider
                        </button>
                        <button
                          onClick={() => deleteMutation.mutate(entry.id)}
                          disabled={deleteMutation.isPending}
                          className="inline-flex items-center gap-1 text-red-600 hover:underline disabled:opacity-50"
                        >
                          <Trash2 size={15} /> Supprimer
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {entriesQuery.data && (
        <p className="mt-2 text-right text-xs text-muted-foreground">{entriesQuery.data.total} écriture(s) · affichage limité à 100</p>
      )}
    </div>
  );
}
