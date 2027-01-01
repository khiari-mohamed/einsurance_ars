import { useState, useEffect } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { financesApi } from '@/api/finances.api';
import masterDataApi from '@/api/master-data.api';
import affairesApi from '@/api/affaires.api';
import { FinancialMovementNature, FinancialPartyType, partyTypeLabels, CreateEncaissementInput } from '@/types/finance.types';
import { toast } from 'sonner';

const CURRENCIES = ['TND', 'EUR', 'USD', 'GBP'];

interface Props {
  encaissementId?: string;
  affaireId?: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}

// FIX (Finances pass): full rewrite. Real Encaissement has no `numero`
// (it's `reference`, server-generated), no `banqueEmettrice`/
// `compteBancaireId` free fields — only FinancialPartyType
// (ASSURE/CEDANTE/REASSUREUR/CO_COURTIER). The backend enforces [DB-RULE]
// "exactly the party FK matching partyType is set", so each partyType below
// renders its matching FK selector (assureId / cedanteId / reassureurId /
// coCourtId); the deprecated free-text `assureLabel` is gone.
// The old form also hand-rolled exchange-rate lookups via a nonexistent
// '/api/system/exchange-rates' route — removed entirely: the backend's
// ExchangeRateResolverService now resolves the BCT rate automatically from
// the Référentiel when `tauxRealisation` is left blank, and throws a clear
// error if none exists, rather than silently defaulting to 1.
export default function EncaissementForm({ encaissementId, affaireId, onSuccess, onCancel }: Props) {
  const [loading, setLoading] = useState(false);

  const { register, handleSubmit, watch, control, reset, formState: { errors } } = useForm<CreateEncaissementInput>({
    defaultValues: {
      partyType: FinancialPartyType.CEDANTE,
      nature: FinancialMovementNature.PREMIUM_PAYMENT,
      montant: '0.000',
      currency: 'TND',
      dateEncaissement: new Date().toISOString().split('T')[0],
      affaireId: affaireId || undefined,
    },
  });

  const partyType = watch('partyType');
  const currency = watch('currency');

  const { data: cedantes = [] } = useQuery({
    queryKey: ['cedantes-lite'],
    queryFn: async () => (await masterDataApi.cedantes.getAll({ limit: 500 })).data.data,
  });
  const { data: assures = [] } = useQuery({
    queryKey: ['assures-lite'],
    queryFn: async () => (await masterDataApi.assures.getAll({ limit: 500 })).data.data,
  });
  const { data: reassureurs = [] } = useQuery({
    queryKey: ['reassureurs-lite'],
    queryFn: async () => (await masterDataApi.reassureurs.getAll({ limit: 500 })).data.data,
  });
  const { data: coCourtiers = [] } = useQuery({
    queryKey: ['co-courtiers-lite'],
    queryFn: async () => (await masterDataApi.coCourtiers.getAll({ limit: 500 })).data.data,
  });
  const { data: affaires = [] } = useQuery({
    queryKey: ['affaires-lite'],
    queryFn: async () => (await affairesApi.getAll({ limit: 100 })).data.data,
  });

  useEffect(() => {
    if (encaissementId) {
      financesApi.getEncaissement(encaissementId).then(({ data }) => {
        const values: CreateEncaissementInput = {
          affaireId: data.affaireId,
          sinistreId: data.sinistreId,
          partyType: data.partyType,
          nature: data.nature ?? FinancialMovementNature.PREMIUM_PAYMENT,
          assureId: data.assureId,
          cedanteId: data.cedanteId,
          reassureurId: data.reassureurId,
          coCourtId: data.coCourtId,
          montant: String(data.montant),
          currency: data.currency,
          tauxRealisation: data.tauxRealisation ? String(data.tauxRealisation) : undefined,
          dateEncaissement: data.dateEncaissement?.split('T')[0],
          description: data.description,
        };
        reset(values);
      });
    }
  }, [encaissementId, reset]);

  const onSubmit = async (data: CreateEncaissementInput) => {
    setLoading(true);
    try {
      if (encaissementId) {
        await financesApi.updateEncaissement(encaissementId, data);
        toast.success('Encaissement modifié avec succès');
      } else {
        const { data: created } = await financesApi.createEncaissement(data);
        toast.success('Encaissement créé avec succès');
        if ((created as any).amlFlagged) {
          toast.warning((created as any).amlReason || 'Transaction signalée pour revue AML');
        }
      }
      onSuccess?.();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Erreur lors de l\'enregistrement');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{encaissementId ? 'Modifier' : 'Nouveau'} Encaissement</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label>Date Encaissement *</Label>
              <Input type="date" {...register('dateEncaissement', { required: true })} />
              {errors.dateEncaissement && <span className="text-red-500 text-sm">Requis</span>}
            </div>

            <div>
              <Label>Montant *</Label>
              <Input type="text" inputMode="decimal" {...register('montant', {
                required: true,
                validate: (value) => /^\d+(?:\.\d{1,3})?$/.test(value) && Number(value) > 0
                  ? true : 'Montant positif avec au plus 3 décimales',
              })} />
              {errors.montant && <span className="text-red-500 text-sm">Requis</span>}
            </div>

            <div>
              <Label>Devise *</Label>
              <Controller
                name="currency"
                control={control}
                render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>

            <div>
              <Label>Taux de réalisation {currency !== 'TND' && <span className="text-muted-foreground text-xs">(optionnel — résolu depuis le référentiel BCT si vide)</span>}</Label>
              <Input type="text" inputMode="decimal" {...register('tauxRealisation', {
                validate: (value) => !value || /^\d+(?:\.\d{1,6})?$/.test(value)
                  ? true : 'Taux avec au plus 6 décimales',
              })} disabled={currency === 'TND'} placeholder={currency === 'TND' ? '1.000000' : 'Auto'} />
            </div>

            <div>
              <Label>Partie versante *</Label>
              <Controller
                name="partyType"
                control={control}
                render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Object.entries(partyTypeLabels).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>

            <div>
              <Label>Nature du mouvement *</Label>
              <Controller
                name="nature"
                control={control}
                render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={FinancialMovementNature.PREMIUM_PAYMENT}>Paiement de prime</SelectItem>
                      <SelectItem value={FinancialMovementNature.CLAIM_RECOVERY}>Récupération de sinistre</SelectItem>
                      <SelectItem value={FinancialMovementNature.COMMISSION}>Commission</SelectItem>
                      <SelectItem value={FinancialMovementNature.FX_SETTLEMENT}>Règlement de change</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </div>

            {partyType === FinancialPartyType.ASSURE && (
              <div>
                <Label>Assuré *</Label>
                <Controller
                  name="assureId"
                  control={control}
                  rules={{ required: 'Sélectionnez un assuré' }}
                  render={({ field }) => (
                    <Select onValueChange={field.onChange} value={field.value}>
                      <SelectTrigger><SelectValue placeholder="Sélectionner..." /></SelectTrigger>
                      <SelectContent>
                        {assures.map((a: any) => <SelectItem key={a.id} value={a.id}>{a.raisonSociale} ({a.code})</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                />
                {errors.assureId && <span className="text-red-500 text-sm">Requis</span>}
              </div>
            )}

            {partyType === FinancialPartyType.CEDANTE && (
              <div>
                <Label>Cédante *</Label>
                <Controller
                  name="cedanteId"
                  control={control}
                  rules={{ required: 'Sélectionnez une cédante' }}
                  render={({ field }) => (
                    <Select onValueChange={field.onChange} value={field.value}>
                      <SelectTrigger><SelectValue placeholder="Sélectionner..." /></SelectTrigger>
                      <SelectContent>
                        {cedantes.map((c: any) => <SelectItem key={c.id} value={c.id}>{c.raisonSociale}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                />
                {errors.cedanteId && <span className="text-red-500 text-sm">Requis</span>}
              </div>
            )}

            {partyType === FinancialPartyType.REASSUREUR && (
              <div>
                <Label>Réassureur *</Label>
                <Controller
                  name="reassureurId"
                  control={control}
                  rules={{ required: 'Sélectionnez un réassureur' }}
                  render={({ field }) => (
                    <Select onValueChange={field.onChange} value={field.value}>
                      <SelectTrigger><SelectValue placeholder="Sélectionner..." /></SelectTrigger>
                      <SelectContent>
                        {reassureurs.map((r: any) => <SelectItem key={r.id} value={r.id}>{r.raisonSociale} ({r.code})</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                />
                {errors.reassureurId && <span className="text-red-500 text-sm">Requis</span>}
              </div>
            )}

            {partyType === FinancialPartyType.CO_COURTIER && (
              <div>
                <Label>Co-Courtier *</Label>
                <Controller
                  name="coCourtId"
                  control={control}
                  rules={{ required: 'Sélectionnez un co-courtier' }}
                  render={({ field }) => (
                    <Select onValueChange={field.onChange} value={field.value}>
                      <SelectTrigger><SelectValue placeholder="Sélectionner..." /></SelectTrigger>
                      <SelectContent>
                        {coCourtiers.map((c: any) => <SelectItem key={c.id} value={c.id}>{c.raisonSociale}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                />
                {errors.coCourtId && <span className="text-red-500 text-sm">Requis</span>}
              </div>
            )}

            <div className="col-span-2">
              <Label>Affaire liée (optionnel)</Label>
              <Controller
                name="affaireId"
                control={control}
                render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value}>
                    <SelectTrigger><SelectValue placeholder="Aucune" /></SelectTrigger>
                    <SelectContent>
                      {affaires.map((a: any) => <SelectItem key={a.id} value={a.id}>{a.numero}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              />
              <p className="text-[11px] text-gray-400 mt-1">Liste limitée aux 100 affaires les plus récentes.</p>
            </div>

            <div className="col-span-2">
              <Label>Description</Label>
              <Textarea {...register('description')} rows={3} />
            </div>
          </div>

          <div className="flex gap-2 justify-end">
            {onCancel && <Button type="button" variant="outline" onClick={onCancel}>Annuler</Button>}
            <Button type="submit" disabled={loading}>{loading ? 'Enregistrement...' : 'Enregistrer'}</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}