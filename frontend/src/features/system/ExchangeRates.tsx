import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { exchangeRateApi } from '@/api/slips';
import { toast } from 'sonner';

interface ExchangeRate {
  currencyCode: string;
  taux: number;
  dateEffet: string;
  source: string;
  uniteCotation: number;
}

const formatRate = (rate: number) =>
  new Intl.NumberFormat('fr-TN', { minimumFractionDigits: 6, maximumFractionDigits: 6 }).format(rate);

const sourceLabel = (source: string) =>
  source === 'BCT_INTERBANK_AVERAGE' ? 'Cours moyen interbancaire BCT' : source;

export default function ExchangeRates() {
  const queryClient = useQueryClient();
  const [convertData, setConvertData] = useState({ montant: 0, from: 'EUR', to: 'TND' });
  const [showConversion, setShowConversion] = useState(false);

  const { data: rates, isLoading, error } = useQuery<ExchangeRate[]>({
    queryKey: ['exchange-rates'],
    queryFn: async () => {
      const responses = await Promise.all(
        ['EUR', 'USD', 'GBP'].map((code) => exchangeRateApi.getLatest(code)),
      );
      return responses.map((response) => response.data as ExchangeRate);
    },
  });

  const fetchBCT = useMutation({
    mutationFn: exchangeRateApi.fetchFromBCT,
    onSuccess: () => {
      toast.success('Cours moyens BCT mis à jour');
      queryClient.invalidateQueries({ queryKey: ['exchange-rates'] });
    },
    onError: () => toast.error('Impossible de synchroniser les cours BCT'),
  });

  const getRateToTnd = (code: string): number | undefined =>
    code === 'TND' ? 1 : rates?.find((rate) => rate.currencyCode === code)?.taux;
  const fromRate = getRateToTnd(convertData.from);
  const toRate = getRateToTnd(convertData.to);
  const conversionRate = fromRate !== undefined && toRate ? fromRate / toRate : undefined;
  const convertedAmount = conversionRate === undefined
    ? undefined
    : Math.round(convertData.montant * conversionRate * 1000) / 1000;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex justify-between items-center">
            <CardTitle>Taux de Change</CardTitle>
            <Button onClick={() => fetchBCT.mutate()} disabled={fetchBCT.isPending}>
              {fetchBCT.isPending ? 'Mise à jour...' : 'Actualiser BCT'}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Chargement des cours...</p>
          ) : error ? (
            <p role="alert" className="text-sm text-destructive">Impossible de charger les cours de change.</p>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {rates?.map((rate) => (
                <Card key={rate.currencyCode}>
                  <CardContent className="pt-6">
                    <div className="text-center">
                      <h3 className="text-2xl font-bold">{rate.currencyCode}/TND</h3>
                      <p className="mt-2 text-sm">
                        Cours moyen: <span className="font-semibold">{formatRate(rate.taux)} TND / 1 {rate.currencyCode}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {sourceLabel(rate.source)} · cotation BCT pour {rate.uniteCotation} unité(s)
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Effet au {new Date(rate.dateEffet).toLocaleDateString('fr-FR')}
                      </p>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Convertisseur</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <Input
              type="number"
              min="0"
              placeholder="Montant"
              value={convertData.montant}
              onChange={(event) => {
                setShowConversion(false);
                setConvertData({ ...convertData, montant: Number(event.target.value) });
              }}
            />
            <select
              value={convertData.from}
              onChange={(event) => {
                setShowConversion(false);
                setConvertData({ ...convertData, from: event.target.value });
              }}
              className="border rounded-2xl px-3 py-2"
            >
              <option value="EUR">EUR</option>
              <option value="USD">USD</option>
              <option value="GBP">GBP</option>
              <option value="TND">TND</option>
            </select>
            <select
              value={convertData.to}
              onChange={(event) => {
                setShowConversion(false);
                setConvertData({ ...convertData, to: event.target.value });
              }}
              className="border rounded-2xl px-3 py-2"
            >
              <option value="TND">TND</option>
              <option value="EUR">EUR</option>
              <option value="USD">USD</option>
              <option value="GBP">GBP</option>
            </select>
            <Button
              onClick={() => setShowConversion(true)}
              disabled={isLoading || conversionRate === undefined}
            >
              Convertir
            </Button>
          </div>
          {showConversion && convertedAmount !== undefined && conversionRate !== undefined && (
            <div className="mt-4 rounded-2xl border border-primary/30 bg-primary/10 p-4">
              <p className="text-lg font-semibold">
                {convertData.montant} {convertData.from} = {formatRate(convertedAmount)} {convertData.to}
              </p>
              <p className="text-sm text-muted-foreground">Taux utilisé: {formatRate(conversionRate)}</p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
