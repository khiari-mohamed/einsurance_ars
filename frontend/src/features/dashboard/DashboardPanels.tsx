import { useState, useEffect } from 'react';
import { TrendingUp, DollarSign, AlertTriangle, Target, Download, Calendar } from 'lucide-react';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';

type CurrencyAmount = { currency: string; montant: number };
type DashboardCaData = {
  period: string;
  totalByCurrency: CurrencyAmount[];
  chartDataByCurrency: Record<string, Array<{ name: string; montant: number }>>;
  byAffaireType: Array<{ type: string; currency: string; montant: number }>;
  basis: string;
};
type PrimeCurrencyData = {
  currency: string;
  dues: number;
  encaissees: number;
  nonEncaissees: number;
  surpaiements: number;
  aging: Record<string, number>;
};

const formatCurrencyAmounts = (values: CurrencyAmount[]) =>
  values.length
    ? values.map(({ currency, montant }) => `${montant.toLocaleString()} ${currency}`).join(' · ')
    : '0';

function sumAffaireTypesByCurrency(
  rows: DashboardCaData['byAffaireType'],
  types: string[],
): CurrencyAmount[] {
  const amounts = new Map<string, number>();
  for (const row of rows) {
    if (types.includes(row.type)) amounts.set(row.currency, (amounts.get(row.currency) ?? 0) + row.montant);
  }
  return [...amounts.entries()].map(([currency, montant]) => ({ currency, montant }));
}

export default function DashboardPanels() {
  const [viewMode, setViewMode] = useState<'affaire' | 'cedante' | 'reassureur' | 'combined'>('combined');
  const [period, setPeriod] = useState('2024');
  const [caData, setCAData] = useState<DashboardCaData | null>(null);
  const [primesData, setPrimesData] = useState<{ byCurrency: PrimeCurrencyData[] } | null>(null);
  const [budgetData, setBudgetData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchDashboardData();
  }, [viewMode, period]);

  const fetchDashboardData = async () => {
    setLoading(true);
    try {
      const [ca, primes, budget] = await Promise.all([
        fetch(`/api/reporting/chiffre-affaires?mode=${viewMode}&period=${period}`).then(r => r.json()),
        fetch(`/api/reporting/primes-aging?period=${period}`).then(r => r.json()),
        fetch(`/api/reporting/budget-vs-actual?period=${period}`).then(r => r.json()),
      ]);
      setCAData(ca);
      setPrimesData(primes);
      setBudgetData(budget);
    } catch (error) {
      console.error('Error fetching dashboard data:', error);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-muted-foreground">Chargement des données...</p>
        </div>
      </div>
    );
  }

  const VIEW_MODES: { key: typeof viewMode; label: string }[] = [
    { key: 'affaire', label: 'Par Affaire' },
    { key: 'cedante', label: 'Par Cédante' },
    { key: 'reassureur', label: 'Par Réassureur' },
    { key: 'combined', label: 'Global (cédantes)' },
  ];

  return (
    <div className="space-y-6 p-6">
      {/* Header Controls */}
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-bold tracking-[-0.02em] text-foreground">Tableau de Bord</h1>
        <div className="flex gap-3">
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            className="px-5 py-2.5 border border-border bg-card text-foreground rounded-full text-sm font-medium shadow-card focus:outline-none focus:ring-4 focus:ring-primary/20 focus:border-primary"
          >
            <option value="2024">2024</option>
            <option value="2023">2023</option>
            <option value="Q1-2024">Q1 2024</option>
            <option value="Q2-2024">Q2 2024</option>
            <option value="Q3-2024">Q3 2024</option>
            <option value="Q4-2024">Q4 2024</option>
          </select>
          <button className="flex items-center gap-2 px-5 py-2.5 bg-primary text-primary-foreground rounded-full text-sm font-semibold hover:bg-primary/90 hover:-translate-y-0.5 active:scale-95 transition-all">
            <Download size={16} />
            Exporter
          </button>
        </div>
      </div>

      {/* Panel 1: Cession cash receipts */}
      <div className="bg-card border border-border rounded-3xl p-6 shadow-card">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <TrendingUp className="text-primary" size={24} />
            <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-foreground">Encaissements de cessions</h2>
          </div>
          {/* Segmented pill control — same pattern as the exchange-rate widget tabs */}
          <div className="inline-flex items-center gap-0.5 rounded-full border border-border bg-secondary p-1">
            {VIEW_MODES.map(({ key, label }) => (
              <button
                key={key}
                onClick={() => setViewMode(key)}
                className={`px-3.5 py-1.5 rounded-full text-sm font-semibold transition-colors ${
                  viewMode === key
                    ? 'bg-rail text-rail-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <p className="mb-4 text-xs text-muted-foreground">
          {viewMode === 'combined'
            ? 'Vue globale côté cédantes : paiements entrants des bordereaux de cession cédante, regroupés par type d’affaire. Les paiements réassureur ne sont pas inclus.'
            : viewMode === 'reassureur'
              ? 'Seuls les paiements explicitement liés à des bordereaux de cession réassureur sont inclus. Les encaissements cédante non ventilés ne sont pas attribués aux réassureurs.'
              : 'Paiements entrants des bordereaux de cession émis, hors compensations. Les montants restent séparés par devise.'}
        </p>

        <div className={`grid ${viewMode === 'reassureur' ? 'grid-cols-2' : 'grid-cols-4'} gap-4 mb-6`}>
          <div className="bg-primary/10 border border-primary/20 p-4 rounded-2xl">
            <p className="text-sm text-muted-foreground mb-1">Encaissements de cessions</p>
            <p className="font-display text-lg font-bold tabular-nums tracking-[-0.02em] text-primary">{formatCurrencyAmounts(caData?.totalByCurrency ?? [])}</p>
            <p className="text-xs text-muted-foreground mt-1">Paiements reçus, hors compensations</p>
          </div>
          {viewMode !== 'reassureur' && (
            <>
              <div className="bg-success/10 border border-success/20 p-4 rounded-2xl">
                <p className="text-sm text-muted-foreground mb-1">Facultatives</p>
                <p className="font-display text-lg font-bold tabular-nums tracking-[-0.02em] text-success">{formatCurrencyAmounts(sumAffaireTypesByCurrency(caData?.byAffaireType ?? [], ['FACULTATIVE']))}</p>
                <p className="text-xs text-muted-foreground mt-1">Encaissements facultatifs</p>
              </div>
              <div className="bg-[hsl(var(--chart-4)/0.10)] border border-[hsl(var(--chart-4)/0.20)] p-4 rounded-2xl">
                <p className="text-sm text-muted-foreground mb-1">Traités</p>
                <p className="font-display text-lg font-bold tabular-nums tracking-[-0.02em] text-[hsl(var(--chart-4))]">{formatCurrencyAmounts(sumAffaireTypesByCurrency(caData?.byAffaireType ?? [], ['TRAITE', 'FAC_OB']))}</p>
                <p className="text-xs text-muted-foreground mt-1">Encaissements traités et FAC/OB</p>
              </div>
            </>
          )}
          <div className="bg-warning/10 border border-warning/20 p-4 rounded-2xl">
            <p className="text-sm text-muted-foreground mb-1">Période / base</p>
            <p className="font-display text-lg font-bold tracking-[-0.02em] text-warning">{caData?.period ?? '—'}</p>
            <p className="text-xs text-muted-foreground mt-1">Paiements de bordereaux de cession, par devise</p>
          </div>
        </div>

        {Object.entries(caData?.chartDataByCurrency ?? {}).map(([currency, data]) => (
          <div key={currency} className="mb-5">
            <h3 className="mb-2 text-sm font-semibold text-muted-foreground">{currency}</h3>
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={data}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="name" stroke="hsl(var(--muted-foreground))" tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12 }} />
                <YAxis stroke="hsl(var(--muted-foreground))" tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12 }} />
                <Tooltip
                  contentStyle={{
                    background: 'hsl(var(--popover))',
                    border: '1px solid hsl(var(--border))',
                    borderRadius: '16px',
                    boxShadow: 'var(--shadow-pop)',
                    color: 'hsl(var(--popover-foreground))',
                  }}
                  formatter={(value: number) => [`${value.toLocaleString()} ${currency}`, 'Montant encaissé']}
                />
                <Legend wrapperStyle={{ color: 'hsl(var(--muted-foreground))', fontSize: 12 }} />
                <Bar dataKey="montant" fill="hsl(var(--primary))" name={`Montant (${currency})`} radius={[14, 14, 14, 14]} maxBarSize={48} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ))}
      </div>

      {/* Panel 2: Primes Encaissées vs Non Encaissées */}
      <div className="bg-card border border-border rounded-3xl p-6 shadow-card">
        <div className="flex items-center gap-3 mb-6">
          <DollarSign className="text-success" size={24} />
          <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-foreground">État des Primes</h2>
        </div>

        <p className="mb-4 text-xs text-muted-foreground">
          Bordereaux émis pendant la période sélectionnée. Les soldes sont calculés séparément par devise à partir des paiements liés.
        </p>
        <div className="space-y-6">
          {(primesData?.byCurrency ?? []).map((row) => {
            const agingLabels: Record<string, string> = {
              current: 'Non échues',
              '0-30': '1-30 jours de retard',
              '31-60': '31-60 jours',
              '61-90': '61-90 jours',
              '90+': '90+ jours',
            };
            const agingColors: Record<string, string> = {
              current: 'bg-success',
              '0-30': 'bg-warning',
              '31-60': 'bg-[hsl(var(--chart-2))]',
              '61-90': 'bg-[hsl(var(--chart-4))]',
              '90+': 'bg-destructive',
            };
            return (
              <div key={row.currency} className="rounded-2xl border border-border p-4">
                <h3 className="mb-3 font-semibold text-foreground">{row.currency}</h3>
                <div className="grid grid-cols-4 gap-4 mb-5">
                  <div className="bg-secondary/50 p-3 rounded-xl">
                    <p className="text-xs text-muted-foreground mb-1">Primes dues</p>
                    <p className="font-semibold text-foreground">{row.dues.toLocaleString()} {row.currency}</p>
                  </div>
                  <div className="bg-success/10 p-3 rounded-xl">
                    <p className="text-xs text-muted-foreground mb-1">Encaissées</p>
                    <p className="font-semibold text-success">{row.encaissees.toLocaleString()} {row.currency}</p>
                  </div>
                  <div className="bg-destructive/10 p-3 rounded-xl">
                    <p className="text-xs text-muted-foreground mb-1">Non encaissées</p>
                    <p className="font-semibold text-destructive">{row.nonEncaissees.toLocaleString()} {row.currency}</p>
                  </div>
                  <div className="bg-warning/10 p-3 rounded-xl">
                    <p className="text-xs text-muted-foreground mb-1">Trop-perçu</p>
                    <p className="font-semibold text-warning">{row.surpaiements.toLocaleString()} {row.currency}</p>
                  </div>
                </div>
                <h4 className="font-bold tracking-tight mb-3 flex items-center gap-2 text-foreground">
                  <AlertTriangle className="text-warning" size={18} />
                  Aging des créances
                </h4>
                <div className="space-y-3">
                  {Object.entries(agingLabels).map(([bucket, label]) => {
                    const value = row.aging[bucket] ?? 0;
                    return (
                      <div key={bucket}>
                        <div className="flex justify-between text-sm mb-1">
                          <span className="text-foreground">{label}</span>
                          <span className="font-semibold text-foreground">{value.toLocaleString()} {row.currency}</span>
                        </div>
                        <div className="w-full bg-secondary rounded-full h-2.5">
                          <div
                            className={`${agingColors[bucket]} h-2.5 rounded-full`}
                            style={{ width: `${row.nonEncaissees > 0 ? Math.min((value / row.nonEncaissees) * 100, 100) : 0}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {primesData?.byCurrency.length === 0 && (
            <p className="text-sm text-muted-foreground">Aucun bordereau de cession émis pour cette période.</p>
          )}
        </div>
      </div>

      {/* Panel 3: Budget vs Actuel */}
      <div className="bg-card border border-border rounded-3xl p-6 shadow-card">
        <div className="flex items-center gap-3 mb-6">
          <Target className="text-[hsl(var(--chart-4))]" size={24} />
          <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-foreground">Budget vs Réalisé</h2>
        </div>

        <div className="grid grid-cols-4 gap-4 mb-6">
          <div className="bg-[hsl(var(--chart-4)/0.10)] border border-[hsl(var(--chart-4)/0.20)] p-4 rounded-2xl">
            <p className="text-sm text-muted-foreground mb-1">Budget Annuel</p>
            <p className="font-display text-2xl font-bold tabular-nums tracking-[-0.02em] text-[hsl(var(--chart-4))]">{budgetData?.budget?.toLocaleString() || '0'} TND</p>
          </div>
          <div className="bg-primary/10 border border-primary/20 p-4 rounded-2xl">
            <p className="text-sm text-muted-foreground mb-1">Réalisé</p>
            <p className="font-display text-2xl font-bold tabular-nums tracking-[-0.02em] text-primary">{budgetData?.actual?.toLocaleString() || '0'} TND</p>
          </div>
          <div className={`p-4 rounded-2xl border ${(budgetData?.ecart || 0) >= 0 ? 'bg-success/10 border-success/20' : 'bg-destructive/10 border-destructive/20'}`}>
            <p className="text-sm text-muted-foreground mb-1">Écart</p>
            <p className={`font-display text-2xl font-bold tabular-nums tracking-[-0.02em] ${(budgetData?.ecart || 0) >= 0 ? 'text-success' : 'text-destructive'}`}>
              {(budgetData?.ecart || 0) >= 0 ? '+' : ''}{budgetData?.ecart?.toLocaleString() || '0'} TND
            </p>
          </div>
          <div className="bg-secondary/50 border border-border p-4 rounded-2xl">
            <p className="text-sm text-muted-foreground mb-1">Réalisation</p>
            <p className="font-display text-2xl font-bold tabular-nums tracking-[-0.02em] text-foreground">{budgetData?.realisationPct?.toLocaleString() || '0'}%</p>
          </div>
        </div>

        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={budgetData?.monthlyData || []}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
            <XAxis dataKey="month" stroke="hsl(var(--muted-foreground))" tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12 }} />
            <YAxis stroke="hsl(var(--muted-foreground))" tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12 }} />
            <Tooltip
              contentStyle={{
                background: 'hsl(var(--popover))',
                border: '1px solid hsl(var(--border))',
                borderRadius: '16px',
                boxShadow: 'var(--shadow-pop)',
                color: 'hsl(var(--popover-foreground))',
              }}
            />
            <Legend wrapperStyle={{ color: 'hsl(var(--muted-foreground))', fontSize: 12 }} />
            <Line type="monotone" dataKey="budget" stroke="hsl(var(--chart-2))" name="Budget" strokeWidth={2} strokeDasharray="5 5" dot={false} />
            <Line type="monotone" dataKey="actual" stroke="hsl(var(--primary))" name="Réalisé" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* Panel 4: Rapport Trimestriel */}
      <div className="bg-card border border-border rounded-3xl p-6 shadow-card">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <Calendar className="text-primary" size={24} />
            <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-foreground">Rapport Trimestriel CA</h2>
          </div>
          <button className="flex items-center gap-2 px-5 py-2.5 bg-primary text-primary-foreground rounded-full text-sm font-semibold hover:bg-primary/90 hover:-translate-y-0.5 active:scale-95 transition-all">
            <Download size={16} />
            Télécharger PDF
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-secondary/40">
              <tr>
                <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Trimestre</th>
                <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Facultatives</th>
                <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Traités</th>
                <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Total CA</th>
                <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Évolution</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(budgetData?.quarterlyReport || []).map((q: any) => (
                <tr key={q.quarter} className="hover:bg-secondary/40 transition-colors">
                  <td className="px-4 py-3 font-medium text-foreground">{q.quarter}</td>
                  <td className="px-4 py-3 text-right text-foreground">{q.facultatives?.toLocaleString()} TND</td>
                  <td className="px-4 py-3 text-right text-foreground">{q.traites?.toLocaleString()} TND</td>
                  <td className="px-4 py-3 text-right font-semibold text-foreground">{q.total?.toLocaleString()} TND</td>
                  <td className={`px-4 py-3 text-right font-semibold ${q.evolution >= 0 ? 'text-success' : 'text-destructive'}`}>
                    {q.evolution >= 0 ? '+' : ''}{q.evolution}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}