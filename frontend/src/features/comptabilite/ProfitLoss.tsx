import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import comptabiliteApi from '@/api/comptabilite.api';
import { formatExactCurrency, subtractAmounts, toMillimes } from './money';

export default function ProfitLoss() {
  const [year, setYear] = useState(new Date().getFullYear());
  const { data, isLoading } = useQuery({
    queryKey: ['profit-loss', year],
    queryFn: async () => (await comptabiliteApi.getProfitLoss(year)).data,
  });

  return (
    <div className="p-6">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">Compte de Résultat</h1>
        <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} className="px-3 py-2 border rounded-2xl text-sm w-28" />
      </div>

      {isLoading || !data ? (
        <p className="text-muted-foreground">Chargement...</p>
      ) : (
        <div className="grid grid-cols-2 gap-6">
          <div className="bg-card rounded-[var(--radius)] border border-border p-4">
            <h2 className="font-semibold mb-3 text-red-700">Charges (classe 6)</h2>
            {data.charges.map((c) => (
              <div key={c.compte} className="flex justify-between py-1.5 border-b text-sm">
                <span>{c.compte} — {c.libelle}</span><span className="font-medium">{formatExactCurrency(subtractAmounts(c.debit, c.credit))}</span>
              </div>
            ))}
            <div className="flex justify-between pt-3 font-bold"><span>Total charges</span><span>{formatExactCurrency(data.totalCharges)}</span></div>
          </div>
          <div className="bg-card rounded-[var(--radius)] border border-border p-4">
            <h2 className="font-semibold mb-3 text-success">Produits (classe 7)</h2>
            {data.produits.map((p) => (
              <div key={p.compte} className="flex justify-between py-1.5 border-b text-sm">
                <span>{p.compte} — {p.libelle}</span><span className="font-medium">{formatExactCurrency(subtractAmounts(p.credit, p.debit))}</span>
              </div>
            ))}
            <div className="flex justify-between pt-3 font-bold"><span>Total produits</span><span>{formatExactCurrency(data.totalProduits)}</span></div>
          </div>
          <div className={`col-span-2 rounded-2xl p-4 text-center font-bold text-lg ${toMillimes(data.resultatNet) >= BigInt(0) ? 'bg-success/10 text-success border border-success/25' : 'bg-destructive/10 text-destructive border border-destructive/25'}`}>
            Résultat Net {year}: {formatExactCurrency(data.resultatNet)}
          </div>
        </div>
      )}
    </div>
  );
}