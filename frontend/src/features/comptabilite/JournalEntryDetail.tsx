import { Link, Navigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, FileText } from 'lucide-react';
import comptabiliteApi from '@/api/comptabilite.api';
import { formatDate } from '@/lib/currency';
import { JournalEntry } from '@/types/comptabilite.types';
import { formatExactCurrency, sumAmounts, subtractAmounts } from './money';

function fiscalPeriodLabel(entry: JournalEntry): string {
  const period = entry.fiscalPeriod;
  if (!period) return 'Non affecté';
  return period.mois === null ? `Exercice ${period.annee}` : `${String(period.mois).padStart(2, '0')}/${period.annee}`;
}

function entrySources(entry: JournalEntry): Array<{ label: string; value: string }> {
  const sources: Array<{ label: string; value: string }> = [];
  if (entry.situation?.reference) sources.push({ label: 'Situation', value: entry.situation.reference });
  if (entry.sinistre?.numero) sources.push({ label: 'Sinistre', value: entry.sinistre.numero });
  if (entry.bordereau?.numero) sources.push({ label: 'Bordereau', value: entry.bordereau.numero });
  if (entry.affaire?.numero) sources.push({ label: 'Affaire', value: entry.affaire.numero });
  return sources;
}

function EntryDetails({ entry }: { entry: JournalEntry }) {
  const totalDebit = sumAmounts(entry.lines.map((line) => line.debit));
  const totalCredit = sumAmounts(entry.lines.map((line) => line.credit));
  const difference = subtractAmounts(totalCredit, totalDebit);
  const sourceReferences = entrySources(entry);
  const treatyReference = entry.traite?.referenceTraite ?? entry.affaire?.traiteData?.referenceTraite;

  return (
    <div className="space-y-6 p-6">
      <div>
        <Link to="/comptabilite/entries" className="mb-3 inline-flex items-center gap-2 text-sm text-primary hover:underline">
          <ArrowLeft size={16} /> Retour aux écritures
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Écriture {entry.numero}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{entry.description || entry.type}</p>
          </div>
          <span className={`rounded-full border px-3 py-1 text-sm ${entry.statut === 'VALIDE' ? 'border-success/30 bg-success/15 text-success' : 'border-warning/30 bg-warning/15 text-warning'}`}>
            {entry.statut === 'VALIDE' ? 'Validée' : 'Brouillon'}
          </span>
        </div>
      </div>

      <section className="grid gap-4 rounded-2xl border border-border bg-card p-4 sm:grid-cols-2 xl:grid-cols-4">
        <div><p className="text-xs text-muted-foreground">N° écriture</p><p className="font-mono font-semibold">{entry.numero}</p></div>
        <div><p className="text-xs text-muted-foreground">N° pièce comptable</p><p className="font-semibold">{entry.pieceComptable || '—'}</p></div>
        <div><p className="text-xs text-muted-foreground">Date d’écriture</p><p className="font-semibold">{formatDate(entry.dateEcriture)}</p></div>
        <div><p className="text-xs text-muted-foreground">Exercice / période</p><p className="font-semibold">{fiscalPeriodLabel(entry)}</p></div>
        {entry.fiscalPeriod && (
          <div><p className="text-xs text-muted-foreground">Bornes de la période</p><p className="font-semibold">{formatDate(entry.fiscalPeriod.dateDebut)} — {formatDate(entry.fiscalPeriod.dateFin)}</p></div>
        )}
        <div><p className="text-xs text-muted-foreground">Origine / événement</p><p className="font-semibold">{entry.type}</p></div>
        <div><p className="text-xs text-muted-foreground">Journal</p><p className="font-semibold">{entry.codeJournal || '—'}</p></div>
        <div><p className="text-xs text-muted-foreground">Devise de l’écriture</p><p className="font-semibold">{entry.currency}</p></div>
        {entry.affaire?.cedante && (
          <div><p className="text-xs text-muted-foreground">Cédante</p><p className="font-semibold">{entry.affaire.cedante.raisonSociale} ({entry.affaire.cedante.code})</p></div>
        )}
        {treatyReference && (
          <div><p className="text-xs text-muted-foreground">Référence traité</p><p className="font-semibold">{treatyReference}</p></div>
        )}
        {sourceReferences.length > 0 && (
          <div className="sm:col-span-2">
            <p className="text-xs text-muted-foreground">Références source</p>
            <p className="font-semibold">{sourceReferences.map((source) => `${source.label}: ${source.value}`).join(' · ')}</p>
          </div>
        )}
        {entry.affaire?.reassureurs && entry.affaire.reassureurs.length > 0 && (
          <div className="sm:col-span-2">
            <p className="text-xs text-muted-foreground">Réassureurs et parts contractuelles de l’affaire</p>
            <ul className="font-semibold">
              {entry.affaire.reassureurs.map((placement) => (
                <li key={placement.reassureurId}>{placement.reassureur.raisonSociale} ({placement.reassureur.code}) — {placement.partPct}%</li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Parts affichées à titre informatif; elles ne répartissent pas les montants de cette écriture.</p>
          </div>
        )}
        {entry.affaire?.coCourtiers && entry.affaire.coCourtiers.length > 0 && (
          <div className="sm:col-span-2">
            <p className="text-xs text-muted-foreground">Co-courtiers configurés sur l’affaire (référence uniquement)</p>
            <ul className="font-semibold">
              {entry.affaire.coCourtiers.map(({ coCourtier }) => (
                <li key={coCourtier.id}>{coCourtier.raisonSociale} ({coCourtier.code}) — compte {coCourtier.compteComptable}</li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Aucune affectation comptable aux co-courtiers n’est déduite ici.</p>
          </div>
        )}
        {entry.validatedAt && (
          <div><p className="text-xs text-muted-foreground">Validation</p><p className="font-semibold">
            {entry.validatedByUser ? `${entry.validatedByUser.prenom} ${entry.validatedByUser.nom}` : 'Utilisateur non renseigné'}
            {' · '}{formatDate(entry.validatedAt)}
          </p></div>
        )}
      </section>

      <section className="overflow-x-auto rounded-2xl border border-border bg-card">
        <div className="border-b border-border p-4">
          <h2 className="font-semibold">Lignes comptables</h2>
          <p className="mt-1 text-xs text-muted-foreground">Débit et crédit sont présentés en TND selon le contrat du journal.</p>
        </div>
        <table className="w-full min-w-[1050px] text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className="px-3 py-2 text-left">Compte général</th>
              <th className="px-3 py-2 text-left">Auxiliaire / tiers</th>
              <th className="px-3 py-2 text-left">Libellé</th>
              <th className="px-3 py-2 text-left">Devise</th>
              <th className="px-3 py-2 text-right">Montant devise</th>
              <th className="px-3 py-2 text-right">Cours</th>
              <th className="px-3 py-2 text-right">Débit TND</th>
              <th className="px-3 py-2 text-right">Crédit TND</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {entry.lines.map((line) => {
              const counterparties = [
                line.auxiliary?.code ? `${line.auxiliary.code} — ${line.auxiliary.libelle}` : null,
                line.cedante ? `${line.cedante.raisonSociale} (${line.cedante.code})` : null,
                line.reassureur ? `${line.reassureur.raisonSociale} (${line.reassureur.code})` : null,
              ].filter((value): value is string => value !== null);
              return (
                <tr key={line.id}>
                  <td className="px-3 py-2">
                    <span className="block font-mono">{line.planComptable?.compte || '—'}</span>
                    <span className="text-xs text-muted-foreground">{line.planComptable?.libelle}</span>
                  </td>
                  <td className="px-3 py-2">{counterparties.length ? counterparties.map((value, index) => <span className="block" key={`${line.id}-party-${index}`}>{value}</span>) : '—'}</td>
                  <td className="px-3 py-2">{line.libelle || '—'}</td>
                  <td className="px-3 py-2">{line.currency}</td>
                  <td className="px-3 py-2 text-right">{formatExactCurrency(line.montantDevise, line.currency)}</td>
                  <td className="px-3 py-2 text-right font-mono">{line.tauxChange || '—'}</td>
                  <td className="px-3 py-2 text-right">{formatExactCurrency(line.debit)}</td>
                  <td className="px-3 py-2 text-right">{formatExactCurrency(line.credit)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="border-t-2 border-border bg-muted/30 font-semibold">
            <tr>
              <td className="px-3 py-2 text-right" colSpan={6}>Totaux / écart (crédit − débit)</td>
              <td className="px-3 py-2 text-right">{formatExactCurrency(totalDebit)}</td>
              <td className="px-3 py-2 text-right">{formatExactCurrency(totalCredit)}<span className="ml-2 text-xs text-muted-foreground">Écart: {formatExactCurrency(difference)}</span></td>
            </tr>
          </tfoot>
        </table>
      </section>

      <section className="rounded-2xl border border-border bg-card p-4">
        <h2 className="mb-3 font-semibold">Pièces justificatives associées</h2>
        {entry.documents?.length ? (
          <ul className="space-y-2">
            {entry.documents.map(({ document }) => (
              <li key={document.id} className="flex items-center gap-2 text-sm">
                <FileText size={16} className="text-muted-foreground" />
                <span>{document.originalName || document.nom}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">Aucune pièce justificative associée à cette écriture.</p>}
      </section>
    </div>
  );
}

export default function JournalEntryDetail() {
  const { id } = useParams<{ id: string }>();
  const entryQuery = useQuery({
    queryKey: ['journal-entry', id],
    queryFn: async () => {
      if (!id) throw new Error('Identifiant d’écriture manquant');
      return (await comptabiliteApi.getEntry(id)).data;
    },
    enabled: Boolean(id),
  });

  if (!id) return <Navigate to="/comptabilite/entries" replace />;
  if (entryQuery.isLoading) return <div className="p-6 text-sm text-muted-foreground">Chargement de l’écriture comptable...</div>;
  if (entryQuery.isError || !entryQuery.data) {
    return <div role="alert" className="m-6 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">Impossible de charger cette écriture comptable.</div>;
  }
  return <EntryDetails entry={entryQuery.data} />;
}
