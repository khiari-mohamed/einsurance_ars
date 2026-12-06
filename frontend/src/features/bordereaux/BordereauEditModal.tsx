import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { bordereauxApi } from '../../api/bordereaux.api';
import affairesApi from '../../api/affaires.api';
import masterDataApi from '../../api/master-data.api';
import { AffaireStatut } from '../../types/affaire.types';
import type { Bordereau, UpdateBordereauDto } from '../../types/bordereau.types';
import { familyOf } from '../../lib/bordereau-money';
import BordereauLinesEditor from './BordereauLinesEditor';
import BordereauLinesTable from './BordereauLinesTable';
import BordereauErrorBanner from './BordereauErrorBanner';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import CurrencySelect from '../../components/ui/CurrencySelect';
import { typeLabel } from './bordereau-constants';
import { toDateInput, toErrorMessages } from './bordereau-helpers';
import { LineForm, emptyLineForm, lineFormFromServer, toLinePayloads, validateLines } from './bordereau-lines';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  bordereau: Bordereau;
}

const fieldCls = 'w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2';

const headerOf = (b: Bordereau) => ({
  affaireId: b.affaireId ?? undefined,
  cedanteId: b.cedanteId ?? undefined,
  reassureurCode: b.reassureurCode ?? undefined,
  anneeSurvenance: b.anneeSurvenance ?? undefined,
  datePeriodeDebut: toDateInput(b.datePeriodeDebut) || undefined,
  datePeriodeFin: toDateInput(b.datePeriodeFin) || undefined,
  dateLimitePaiement: toDateInput(b.dateLimitePaiement) || undefined,
  currency: b.currency,
  notes: b.notes ?? '',
});
const linesOf = (b: Bordereau): LineForm[] => (b.lines?.length ? b.lines.map(lineFormFromServer) : [emptyLineForm()]);

export default function BordereauEditModal({ isOpen, onClose, bordereau }: Props) {
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState<UpdateBordereauDto>(() => headerOf(bordereau));
  const [lines, setLines] = useState<LineForm[]>(() => linesOf(bordereau));
  const [submitted, setSubmitted] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  // Reload the form whenever the modal is (re)opened or another bordereau is shown.
  useEffect(() => {
    if (!isOpen) return;
    setFormData(headerOf(bordereau));
    setLines(linesOf(bordereau));
    setSubmitted(false);
    setErrors([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bordereau.id, isOpen]);

  // Generated XOL invoices carry persisted per-reinsurer summary lines (isGlobal). They are derived data:
  // the lines of such a document are read-only here (regenerate instead) and are never sent back.
  const linesLocked = bordereau.lines?.some((l) => l.isGlobal) ?? false;

  const needsReassureur = bordereau.type === 'CESSION_REASSUREUR' || bordereau.type === 'ETAT_DE_TRANSFERT';
  const needsCedante = !needsReassureur;
  const isClaim = familyOf(bordereau.type) === 'claim';

  const { data: cedantes } = useQuery({
    queryKey: ['cedantes'],
    queryFn: async () => (await masterDataApi.cedantes.getAll()).data,
    enabled: isOpen,
  });
  const { data: affaires } = useQuery({
    queryKey: ['affaires', { statut: AffaireStatut.PLACEMENT_REALISE, limit: 200 }],
    queryFn: () => affairesApi.getAll({ statut: AffaireStatut.PLACEMENT_REALISE, limit: 200 }),
    enabled: isOpen,
  });
  const { data: reassureurs } = useQuery({
    queryKey: ['reassureurs'],
    queryFn: async () => (await masterDataApi.reassureurs.getAll()).data,
    enabled: isOpen && needsReassureur,
  });

  const updateMutation = useMutation({
    mutationFn: (data: UpdateBordereauDto) => bordereauxApi.update(bordereau.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bordereau', bordereau.id] });
      queryClient.invalidateQueries({ queryKey: ['bordereaux'] });
      queryClient.invalidateQueries({ queryKey: ['bordereaux-stats'] });
      onClose();
    },
    onError: async (err) => setErrors(await toErrorMessages(err, 'Modification impossible.')),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    const problems = linesLocked ? [] : validateLines(bordereau.type, lines);
    if (bordereau.type === 'CESSION_REASSUREUR' && !formData.reassureurCode) problems.unshift('Veuillez sélectionner un réassureur.');
    if (formData.datePeriodeDebut && formData.datePeriodeFin && formData.datePeriodeDebut > formData.datePeriodeFin) {
      problems.unshift('La date de début de période doit précéder la date de fin.');
    }
    if (formData.anneeSurvenance !== undefined && (formData.anneeSurvenance < 1980 || formData.anneeSurvenance > 2100)) {
      problems.unshift("L'année de survenance doit être comprise entre 1980 et 2100.");
    }
    if ((formData.notes ?? '').length > 2000) problems.unshift('Les notes sont limitées à 2000 caractères.');
    if (problems.length > 0) { setErrors(problems); return; }

    setErrors([]);
    const dto: UpdateBordereauDto = {
      currency: formData.currency || 'TND',
      notes: (formData.notes ?? '').trim(),
      // lines are fully replaced server-side when sent — whitelisted, no ids; omitted for locked (generated) documents
      ...(linesLocked ? {} : { lines: toLinePayloads(bordereau.type, lines) }),
    };
    if (needsCedante && formData.cedanteId) dto.cedanteId = formData.cedanteId;
    if (formData.affaireId) dto.affaireId = formData.affaireId;
    if (needsReassureur && formData.reassureurCode) dto.reassureurCode = formData.reassureurCode;
    if (isClaim && formData.anneeSurvenance !== undefined) dto.anneeSurvenance = formData.anneeSurvenance;
    if (formData.datePeriodeDebut) dto.datePeriodeDebut = formData.datePeriodeDebut;
    if (formData.datePeriodeFin) dto.datePeriodeFin = formData.datePeriodeFin;
    if (formData.dateLimitePaiement) dto.dateLimitePaiement = formData.dateLimitePaiement;
    updateMutation.mutate(dto);
  };

  if (!isOpen) return null;
  const pending = updateMutation.isPending;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Modifier le bordereau">
      <Card className="max-h-[90vh] w-full max-w-5xl overflow-y-auto">
        <div className="p-6">
          <div className="mb-6 flex items-center justify-between">
            <div>
              <h2 className="text-2xl font-bold">Modifier le bordereau</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {bordereau.numero} — {typeLabel(bordereau.type)}
                {(bordereau.versionNumber ?? 1) > 1 && ` (version ${bordereau.versionNumber})`}
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={onClose} aria-label="Fermer"><X size={20} /></Button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {needsCedante && (
                <div>
                  <label className="mb-2 block text-sm font-medium">Cédante</label>
                  <select value={formData.cedanteId || ''} disabled={pending} onChange={(e) => setFormData({ ...formData, cedanteId: e.target.value || undefined })} className={fieldCls}>
                    <option value="">— Aucune —</option>
                    {cedantes?.data?.map((c: any) => <option key={c.id} value={c.id}>{c.raisonSociale}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className="mb-2 block text-sm font-medium">Affaire</label>
                <select value={formData.affaireId || ''} disabled={pending} onChange={(e) => setFormData({ ...formData, affaireId: e.target.value || undefined })} className={fieldCls}>
                  <option value="">— Aucune —</option>
                  {/* keep the current affaire selectable even if it is no longer in the "placed" list */}
                  {formData.affaireId && !affaires?.data?.data?.some((a: any) => a.id === formData.affaireId) && (
                    <option value={formData.affaireId}>{bordereau.affaire?.numero ?? formData.affaireId}</option>
                  )}
                  {affaires?.data?.data?.map((a: any) => (
                    <option key={a.id} value={a.id}>{a.numero} — {a.cedante?.raisonSociale ?? a.cedanteId}</option>
                  ))}
                </select>
              </div>
              {needsReassureur && (
                <div>
                  <label className="mb-2 block text-sm font-medium">
                    Réassureur {bordereau.type === 'CESSION_REASSUREUR' && <span className="text-destructive">*</span>}
                  </label>
                  <select value={formData.reassureurCode || ''} disabled={pending} onChange={(e) => setFormData({ ...formData, reassureurCode: e.target.value || undefined })} className={fieldCls}>
                    <option value="">Sélectionner un réassureur</option>
                    {reassureurs?.data?.map((r: any) => <option key={r.id} value={r.code}>{r.raisonSociale} ({r.code})</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className="mb-2 block text-sm font-medium">Devise</label>
                <CurrencySelect value={formData.currency ?? 'TND'} onChange={(value) => setFormData({ ...formData, currency: value })} />
              </div>
              {isClaim && (
                <div>
                  <label className="mb-2 block text-sm font-medium">Année de survenance</label>
                  <input
                    type="number" min={1980} max={2100} step={1} disabled={pending}
                    value={formData.anneeSurvenance ?? ''}
                    onChange={(e) => setFormData({ ...formData, anneeSurvenance: e.target.value ? Number(e.target.value) : undefined })}
                    className={fieldCls}
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="mb-2 block text-sm font-medium">Période début</label>
                <input type="date" disabled={pending} value={formData.datePeriodeDebut || ''} onChange={(e) => setFormData({ ...formData, datePeriodeDebut: e.target.value || undefined })} className={fieldCls} />
              </div>
              <div>
                <label className="mb-2 block text-sm font-medium">Période fin</label>
                <input type="date" disabled={pending} min={formData.datePeriodeDebut} value={formData.datePeriodeFin || ''} onChange={(e) => setFormData({ ...formData, datePeriodeFin: e.target.value || undefined })} className={fieldCls} />
              </div>
              <div>
                <label className="mb-2 block text-sm font-medium">Date limite de paiement</label>
                <input type="date" disabled={pending} value={formData.dateLimitePaiement || ''} onChange={(e) => setFormData({ ...formData, dateLimitePaiement: e.target.value || undefined })} className={fieldCls} />
              </div>
            </div>

            {linesLocked ? (
              <div className="space-y-2">
                <p className="rounded-2xl border border-warning/30 bg-warning/10 p-3 text-sm">
                  Les lignes de cette facture ont été générées depuis les placements XOL (avec leurs lignes globales) et ne sont pas modifiables ici.
                  Pour les corriger, corrigez le placement puis annulez ce brouillon et régénérez la facture.
                </p>
                <BordereauLinesTable bordereau={bordereau} />
              </div>
            ) : (
              <BordereauLinesEditor type={bordereau.type} currency={formData.currency ?? 'TND'} lines={lines} onChange={setLines} disabled={pending} showErrors={submitted} />
            )}

            <div>
              <label className="mb-2 block text-sm font-medium">Notes</label>
              <textarea value={formData.notes ?? ''} maxLength={2000} disabled={pending} onChange={(e) => setFormData({ ...formData, notes: e.target.value })} className="w-full rounded-2xl border border-border bg-background px-3 py-2" rows={3} />
            </div>

            <BordereauErrorBanner errors={errors} onDismiss={() => setErrors([])} />

            <div className="flex gap-3 border-t pt-4">
              <Button type="submit" className="flex-1" disabled={pending}>{pending ? 'Enregistrement…' : 'Enregistrer les modifications'}</Button>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Annuler</Button>
            </div>
          </form>
        </div>
      </Card>
    </div>
  );
}
