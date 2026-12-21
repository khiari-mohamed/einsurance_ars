import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { FileText, CheckCircle, Calendar, TrendingUp } from 'lucide-react';
import comptabiliteApi from '@/api/comptabilite.api';
import { formatExactCurrency, toMillimes } from './money';

// FIX (Comptabilité pass): full rewrite against the real endpoints —
// getEntries(statut=BROUILLON), getCurrentPeriod(), getProfitLoss().
export default function ComptabiliteDashboard() {
  const { data: brouillon } = useQuery({
    queryKey: ['entries-brouillon'],
    queryFn: async () => (await comptabiliteApi.getEntries({ statut: 'BROUILLON' as any, limit: 100 })).data,
  });
  const { data: period } = useQuery({
    queryKey: ['fiscal-period-current'],
    queryFn: async () => (await comptabiliteApi.getCurrentPeriod()).data,
  });
  const { data: pl } = useQuery({
    queryKey: ['profit-loss-current'],
    queryFn: async () => (await comptabiliteApi.getProfitLoss()).data,
  });

  return (
    <div className="p-6 space-y-6">
      <h1 className="font-display text-3xl font-bold text-foreground">Comptabilité</h1>

      <div className="grid grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2 flex-row items-center justify-between"><CardTitle className="text-sm font-medium">En Brouillon</CardTitle><FileText className="h-4 w-4 text-warning" /></CardHeader>
          <CardContent><div className="text-2xl font-bold text-warning">{brouillon?.total ?? 0}</div><p className="text-xs text-muted-foreground">écritures à valider</p></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2 flex-row items-center justify-between"><CardTitle className="text-sm font-medium">Période courante</CardTitle><Calendar className="h-4 w-4 text-primary" /></CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{period ? (period.mois === null ? `Exercice ${period.annee}` : `${period.mois}/${period.annee}`) : '-'}</div>
            {period && <Badge className={period.isClosed ? 'bg-red-500' : 'bg-green-500'}>{period.isClosed ? 'CLÔTURÉE' : 'OUVERTE'}</Badge>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2 flex-row items-center justify-between"><CardTitle className="text-sm font-medium">Produits (année)</CardTitle><TrendingUp className="h-4 w-4 text-success" /></CardHeader>
          <CardContent><div className="text-2xl font-bold text-success">{formatExactCurrency(pl?.totalProduits ?? '0.000')}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2 flex-row items-center justify-between"><CardTitle className="text-sm font-medium">Résultat Net</CardTitle><CheckCircle className="h-4 w-4 text-primary" /></CardHeader>
          <CardContent><div className={`text-2xl font-bold ${toMillimes(pl?.resultatNet) >= 0n ? 'text-success' : 'text-destructive'}`}>{formatExactCurrency(pl?.resultatNet ?? '0.000')}</div></CardContent>
        </Card>
      </div>

      {brouillon && brouillon.data.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Écritures en attente de validation</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {brouillon.data.slice(0, 10).map((e) => (
              <div key={e.id} className="flex justify-between items-center p-3 bg-warning/10 border border-warning/25 rounded-2xl text-sm">
                <div><span className="font-mono font-medium">{e.numero}</span> — {e.description}</div>
                <Badge variant="outline">{e.type}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}