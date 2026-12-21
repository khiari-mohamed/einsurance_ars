import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import comptabiliteApi from '@/api/comptabilite.api';
import { formatDate } from '@/lib/currency';
import { formatExactCurrency } from './money';
import { serializeCsvRow } from './csv';

// FIX (Comptabilité pass): general ledger view — matches GET
// /comptabilite/ledger exactly (compte prefix + optional tiers/year filter).
export default function GrandLivre() {
  const [compte, setCompte] = useState('');
  const [year, setYear] = useState<string>('');

  const { data, isLoading } = useQuery({
    queryKey: ['grand-livre', compte, year],
    queryFn: async () => (await comptabiliteApi.getLedger({ compte: compte || undefined, year: year ? Number(year) : undefined })).data,
  });

  const lines = data?.lines ?? [];

  const exportCsv = () => {
    const rows = [serializeCsvRow(['Date', 'Écriture', 'Compte', 'Tiers', 'Libellé', 'Débit TND', 'Crédit TND'], ';')];
    lines.forEach((l) => rows.push(serializeCsvRow([
      l.journalEntry?.dateEcriture ? new Date(l.journalEntry.dateEcriture).toLocaleDateString('fr-FR', { timeZone: 'UTC' }) : '',
      l.journalEntry?.numero ?? '', l.planComptable?.compte ?? '',
      l.cedante?.raisonSociale || l.reassureur?.raisonSociale || '',
      l.libelle ?? '', l.debit ?? '', l.credit ?? '',
    ], ';')));
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = window.URL.createObjectURL(blob);
    a.download = `grand-livre-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
  };

  return (
    <div className="p-6">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">Grand Livre</h1>
        <button onClick={exportCsv} className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-full text-sm hover:bg-primary/90"><Download size={16} /> Exporter</button>
      </div>

      <div className="flex gap-3 mb-4">
        <input placeholder="Préfixe de compte (ex: 401, 411, 532)" value={compte} onChange={(e) => setCompte(e.target.value)} className="px-3 py-2 border border-border bg-background rounded-2xl text-sm w-64 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2" />
        <input type="number" placeholder="Année" value={year} onChange={(e) => setYear(e.target.value)} className="px-3 py-2 border border-border bg-background rounded-2xl text-sm w-32 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2" />
      </div>

      <div className="bg-card rounded-[var(--radius)] border border-border overflow-hidden">
        <table className="w-full">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Date</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Écriture</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Compte</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Tiers</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Libellé</th>
              <th className="px-4 py-3 text-right text-xs font-medium text-muted-foreground uppercase">Débit</th>
              <th className="px-4 py-3 text-right text-xs font-medium text-muted-foreground uppercase">Crédit</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {isLoading ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">Chargement...</td></tr>
            ) : lines.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">Aucune écriture</td></tr>
            ) : (
              lines.map((l) => (
                <tr key={l.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 text-sm">{l.journalEntry?.dateEcriture ? formatDate(l.journalEntry.dateEcriture) : '-'}</td>
                  <td className="px-4 py-3 text-sm font-mono">{l.journalEntry?.numero}</td>
                  <td className="px-4 py-3 text-sm font-mono">{l.planComptable?.compte}</td>
                  <td className="px-4 py-3 text-sm">{l.cedante?.raisonSociale || l.reassureur?.raisonSociale || '-'}</td>
                  <td className="px-4 py-3 text-sm">{l.libelle}</td>
                  <td className="px-4 py-3 text-sm text-right">{l.debit != null ? <>{formatExactCurrency(l.debit, 'TND')}{l.currency !== 'TND' && l.montantDevise != null ? <span className="block text-xs text-muted-foreground">{formatExactCurrency(l.montantDevise, l.currency)}</span> : null}</> : '-'}</td>
                  <td className="px-4 py-3 text-sm text-right">{l.credit != null ? <>{formatExactCurrency(l.credit, 'TND')}{l.currency !== 'TND' && l.montantDevise != null ? <span className="block text-xs text-muted-foreground">{formatExactCurrency(l.montantDevise, l.currency)}</span> : null}</> : '-'}</td>
                </tr>
              ))
            )}
          </tbody>
          {data && (
            <tfoot className="bg-gray-50 font-semibold">
              <tr><td colSpan={5} className="px-4 py-3 text-right">Total:</td><td className="px-4 py-3 text-right">{formatExactCurrency(data.totalDebit, 'TND')}</td><td className="px-4 py-3 text-right">{formatExactCurrency(data.totalCredit, 'TND')}</td></tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}