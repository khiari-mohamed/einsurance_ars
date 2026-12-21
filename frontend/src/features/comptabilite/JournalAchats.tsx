import { useQuery } from '@tanstack/react-query';
import comptabiliteApi from '@/api/comptabilite.api';
import { formatDate } from '@/lib/currency';
import { formatExactCurrency } from './money';

// FIX (Comptabilité pass): full rewrite. Per CDC §V's account numbering
// (réassureurs = "Fournisseur" 401xxxxx), Journal Achats IS the general
// ledger filtered to compte prefix "401" — not a fictional journalCode=ach
// param on a nonexistent endpoint.
export default function JournalAchats() {
  const { data, isLoading } = useQuery({
    queryKey: ['journal-achats'],
    queryFn: async () => (await comptabiliteApi.getLedger({ compte: '401' })).data,
  });

  const lines = data?.lines ?? [];

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-1">Journal Achats</h1>
      <p className="text-sm text-muted-foreground mb-6">Réassureurs (comptes 401xxxxx)</p>

      <div className="bg-card rounded-[var(--radius)] border border-border overflow-hidden">
        <table className="w-full">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Date</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Écriture</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Réassureur</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Libellé</th>
              <th className="px-4 py-3 text-right text-xs font-medium text-muted-foreground uppercase">Débit</th>
              <th className="px-4 py-3 text-right text-xs font-medium text-muted-foreground uppercase">Crédit</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {isLoading ? (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">Chargement...</td></tr>
            ) : lines.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">Aucune écriture</td></tr>
            ) : (
              lines.map((l) => (
                <tr key={l.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 text-sm">{l.journalEntry?.dateEcriture ? formatDate(l.journalEntry.dateEcriture) : '-'}</td>
                  <td className="px-4 py-3 text-sm font-mono">{l.journalEntry?.numero}</td>
                  <td className="px-4 py-3 text-sm">{l.reassureur?.raisonSociale || '-'}</td>
                  <td className="px-4 py-3 text-sm">{l.libelle}</td>
                  <td className="px-4 py-3 text-sm text-right">{l.debit != null ? <>{formatExactCurrency(l.debit, 'TND')}{l.currency !== 'TND' && l.montantDevise != null ? <span className="block text-xs text-muted-foreground">{formatExactCurrency(l.montantDevise, l.currency)}</span> : null}</> : '-'}</td>
                  <td className="px-4 py-3 text-sm text-right">{l.credit != null ? <>{formatExactCurrency(l.credit, 'TND')}{l.currency !== 'TND' && l.montantDevise != null ? <span className="block text-xs text-muted-foreground">{formatExactCurrency(l.montantDevise, l.currency)}</span> : null}</> : '-'}</td>
                </tr>
              ))
            )}
          </tbody>
          {data && (
            <tfoot className="bg-gray-50 font-semibold">
              <tr><td colSpan={4} className="px-4 py-3 text-right">Total:</td><td className="px-4 py-3 text-right">{formatExactCurrency(data.totalDebit)}</td><td className="px-4 py-3 text-right">{formatExactCurrency(data.totalCredit)}</td></tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}