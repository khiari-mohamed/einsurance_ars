import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X, Zap, CheckCircle } from 'lucide-react';
import { bordereauxApi } from '../../api/bordereaux.api';
import type { Bordereau, BordereauType } from '../../types/bordereau.types';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import api from '../../lib/api';
import masterDataApi from '../../api/master-data.api';
import BordereauErrorBanner from './BordereauErrorBanner';
import { toErrorMessages } from './bordereau-helpers';

interface Props { isOpen: boolean; onClose: () => void }

// Only the three types the backend's generate() actually implements —
// SITUATION_TRAITE/NOTE_DE_CREDIT/etc. must be created manually via
// BordereauCreateModal until a generator is written for them.
const GENERATABLE_TYPES: { value: BordereauType; label: string; description: string }[] = [
  { value: 'CESSION_CEDANTE', label: 'Cession Cédante', description: 'Un bordereau pour la cédante de l\'affaire' },
  { value: 'CESSION_REASSUREUR', label: 'Cession Réassureur', description: 'Un bordereau par réassureur participant (ou un seul si filtré)' },
  { value: 'FACTURE_DEPOT_PRIME', label: 'Facture XOL', description: 'Génère les primes, échéances et la ligne globale par réassureur à partir des couches XOL placées (PMD obligatoire)' },
  { value: 'FACTURE_PRIME_REASSURANCE_DEPOT', label: 'Facture Prime Réassurance — Dépôt', description: 'Facture XOL de dépôt avec la ligne globale dérivée des couches placées' },
  { value: 'SINISTRE_FACULTATIVE', label: 'Sinistre Facultative', description: 'Regroupe les paiements par cédante, réassureur, année de survenance et période de paiement' },
];

const isXolInvoice = (type: BordereauType) =>
  type === 'FACTURE_DEPOT_PRIME' || type === 'FACTURE_PRIME_REASSURANCE_DEPOT';

export default function BordereauGenerateModal({ isOpen, onClose }: Props) {
  const queryClient = useQueryClient();

  const [formData, setFormData] = useState({
    type: 'CESSION_CEDANTE' as BordereauType,
    affaireId: '',
    cedanteId: '',
    reassureurId: '',
    datePeriodeDebut: '',
    datePeriodeFin: '',
    dateLimitePaiement: '',
  });

  const [errors, setErrors] = useState<string[]>([]);
  const [generated, setGenerated] = useState<Bordereau[] | null>(null);

  const { data: affaires } = useQuery({
    queryKey: ['affaires-placees'],
    queryFn: () => api.get('/affaires', { params: { statut: 'PLACEMENT_REALISE', limit: 200 } }),
    enabled: isOpen && formData.type !== 'SINISTRE_FACULTATIVE',
  });

  const { data: cedantes } = useQuery({
    queryKey: ['cedantes'],
    queryFn: async () => (await masterDataApi.cedantes.getAll({ limit: 500 })).data,
    enabled: isOpen && formData.type === 'SINISTRE_FACULTATIVE',
  });

  const { data: reassureurs } = useQuery({
    queryKey: ['reassureurs'],
    queryFn: async () => (await masterDataApi.reassureurs.getAll()).data,
    enabled: isOpen && (formData.type === 'CESSION_REASSUREUR' || isXolInvoice(formData.type)),
  });

  const generateMutation = useMutation({
    mutationFn: () => bordereauxApi.generate({
      affaireId: formData.type === 'SINISTRE_FACULTATIVE' ? undefined : formData.affaireId,
      cedanteId: formData.type === 'SINISTRE_FACULTATIVE' ? formData.cedanteId : undefined,
      type: formData.type,
      reassureurId: formData.reassureurId || undefined,
      datePeriodeDebut: formData.datePeriodeDebut || undefined,
      datePeriodeFin: formData.datePeriodeFin || undefined,
      dateLimitePaiement: formData.dateLimitePaiement || undefined,
    }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['bordereaux'] });
      queryClient.invalidateQueries({ queryKey: ['bordereaux-stats'] });
      setGenerated(res.data);
    },
    onError: async (error) => setErrors(await toErrorMessages(error, 'Erreur lors de la génération.')),
  });

  const resetForm = () => {
    setFormData({ type: 'CESSION_CEDANTE', affaireId: '', cedanteId: '', reassureurId: '', datePeriodeDebut: '', datePeriodeFin: '', dateLimitePaiement: '' });
    setErrors([]);
    setGenerated(null);
  };
  const close = () => { onClose(); resetForm(); };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const problems: string[] = [];
    if (formData.type === 'SINISTRE_FACULTATIVE') {
      if (!formData.cedanteId) problems.push('Veuillez sélectionner une cédante.');
      if (!formData.datePeriodeDebut || !formData.datePeriodeFin) problems.push('Veuillez sélectionner la période de paiement.');
    } else if (!formData.affaireId) {
      problems.push('Veuillez sélectionner une affaire.');
    }
    if (formData.datePeriodeDebut && formData.datePeriodeFin && formData.datePeriodeDebut > formData.datePeriodeFin) {
      problems.push('La date de début doit précéder la date de fin.');
    }
    if (problems.length > 0) { setErrors(problems); return; }
    setErrors([]);
    generateMutation.mutate();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-label="Génération automatique">
      <Card className="max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        <div className="p-6">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-primary/15 rounded-full"><Zap className="text-primary" size={24} /></div>
              <div>
                <h2 className="text-2xl font-bold">Génération Automatique</h2>
                <p className="text-muted-foreground">À partir des données d'une affaire ou d'une cédante placée</p>
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={close} aria-label="Fermer"><X size={20} /></Button>
          </div>

          {generated ? (
            <div className="space-y-4">
              <Card className="border-success/30 bg-success/10 p-4">
                <div className="flex items-start gap-3">
                  <CheckCircle className="mt-0.5 text-success" size={20} />
                  <div>
                    <p className="font-semibold">{generated.length} bordereau(x) généré(s) en brouillon</p>
                    <ul className="mt-2 space-y-1 text-sm">
                      {generated.map((b) => (
                        <li key={b.id}><Link className="font-medium underline" to={`/bordereaux/${b.id}`} onClick={close}>{b.numero}</Link></li>
                      ))}
                    </ul>
                  </div>
                </div>
              </Card>
              <div className="flex justify-end"><Button onClick={close}>Fermer</Button></div>
            </div>
          ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <label className="block text-sm font-medium mb-3">Type <span className="text-red-500">*</span></label>
              <div className="grid grid-cols-1 gap-3">
                {GENERATABLE_TYPES.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    onClick={() => { setErrors([]); setFormData({ ...formData, type: t.value, reassureurId: '' }); }}
                    className={`p-4 border-2 rounded-2xl text-left transition-all ${formData.type === t.value ? 'border-primary bg-primary/10' : 'border-border hover:border-primary/50'}`}
                  >
                    <p className="font-semibold">{t.label}</p>
                    <p className="text-sm text-muted-foreground mt-1">{t.description}</p>
                  </button>
                ))}
              </div>
            </div>

            {formData.type === 'SINISTRE_FACULTATIVE' ? (
              <div>
                <label className="block text-sm font-medium mb-2">Cédante <span className="text-red-500">*</span></label>
                <select
                  value={formData.cedanteId}
                  onChange={(event) => setFormData({ ...formData, cedanteId: event.target.value })}
                  className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2"
                  required
                >
                  <option value="">Sélectionner une cédante</option>
                  {cedantes?.data?.map((cedante: any) => (
                    <option key={cedante.id} value={cedante.id}>{cedante.raisonSociale}</option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
              <label className="block text-sm font-medium mb-2">Affaire (placée) <span className="text-red-500">*</span></label>
                <select value={formData.affaireId} onChange={(e) => setFormData({ ...formData, affaireId: e.target.value })} className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2" required>
                <option value="">Sélectionner une affaire</option>
                {affaires?.data?.data?.map((a: any) => (
                  <option key={a.id} value={a.id}>{a.numero} — {a.cedante?.raisonSociale}</option>
                ))}
              </select>
              </div>
            )}

            {(formData.type === 'CESSION_REASSUREUR' || isXolInvoice(formData.type)) && (
              <div>
                <label className="block text-sm font-medium mb-2">Réassureur (optionnel — sinon un bordereau par réassureur)</label>
                <select value={formData.reassureurId} onChange={(e) => setFormData({ ...formData, reassureurId: e.target.value })} className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2">
                  <option value="">Tous les réassureurs de l'affaire</option>
                  {reassureurs?.data?.map((r: any) => <option key={r.id} value={r.id}>{r.raisonSociale}</option>)}
                </select>
              </div>
            )}

            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium mb-2">Date Début {formData.type === 'SINISTRE_FACULTATIVE' && <span className="text-red-500">*</span>}</label>
                <input type="date" value={formData.datePeriodeDebut} onChange={(e) => setFormData({ ...formData, datePeriodeDebut: e.target.value })} className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2" required={formData.type === 'SINISTRE_FACULTATIVE'} />
              </div>
              <div>
                <label className="block text-sm font-medium mb-2">Date Fin {formData.type === 'SINISTRE_FACULTATIVE' && <span className="text-red-500">*</span>}</label>
                <input type="date" value={formData.datePeriodeFin} onChange={(e) => setFormData({ ...formData, datePeriodeFin: e.target.value })} className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2" min={formData.datePeriodeDebut} required={formData.type === 'SINISTRE_FACULTATIVE'} />
              </div>
              <div>
                <label className="block text-sm font-medium mb-2">Date Limite Paiement</label>
                <input type="date" value={formData.dateLimitePaiement} onChange={(e) => setFormData({ ...formData, dateLimitePaiement: e.target.value })} className="w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2" />
              </div>
            </div>

            <div className="bg-primary/10 border border-primary/30 rounded-2xl p-4">
              <p className="text-sm text-foreground">
                <strong>Note :</strong> l'affaire doit être au statut <code>PLACEMENT_REALISE</code>. Une facture XOL requiert un calendrier de tranches pour chaque placement. Pour "Sinistre Facultative", seuls les paiements validés (ou plus avancés) sur la période sélectionnée sont inclus.
              </p>
            </div>

            <BordereauErrorBanner errors={errors} onDismiss={() => setErrors([])} />

            <div className="flex gap-3 pt-4 border-t">
              <Button type="submit" className="flex-1 gap-2" disabled={generateMutation.isPending}>
                <Zap size={18} /> {generateMutation.isPending ? 'Génération...' : 'Générer'}
              </Button>
              <Button type="button" variant="outline" onClick={close} disabled={generateMutation.isPending}>Annuler</Button>
            </div>
          </form>
          )}
        </div>
      </Card>
    </div>
  );
}
