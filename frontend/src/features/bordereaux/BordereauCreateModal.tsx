import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { bordereauxApi } from '../../api/bordereaux.api';
import affairesApi from '../../api/affaires.api';
import masterDataApi from '../../api/master-data.api';
import { AffaireStatut } from '../../types/affaire.types';
import type { Bordereau, BordereauType, BordereauDocumentType, CreateBordereauDto } from '../../types/bordereau.types';
import { MAX_UPLOAD_BYTES } from '../../types/bordereau.types';
import { familyOf } from '../../lib/bordereau-money';
import BordereauDocuments from './BordereauDocuments';
import BordereauLinesEditor from './BordereauLinesEditor';
import BordereauErrorBanner from './BordereauErrorBanner';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import CurrencySelect from '../../components/ui/CurrencySelect';
import { DOCUMENT_TYPES, TYPE_LABELS } from './bordereau-constants';
import { toErrorMessages } from './bordereau-helpers';
import { LineForm, emptyLineForm, toLinePayloads, validateLines } from './bordereau-lines';

interface Props { isOpen: boolean; onClose: () => void }

const BORDEREAU_TYPES = Object.entries(TYPE_LABELS).map(([value, label]) => ({ value: value as BordereauType, label }));
const ACCEPTED_FILES = '.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg';
const ALLOWED_MIME = ['application/pdf', 'image/png', 'image/jpeg'];

const fieldCls = 'w-full border border-border bg-background rounded-2xl px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary focus:ring-offset-2';

const initialForm = (): CreateBordereauDto => ({ type: 'CESSION_CEDANTE', currency: 'TND', notes: '' });
const initialUpload = (): { file: File | null; type: BordereauDocumentType; description: string } =>
  ({ file: null, type: 'bordereau_signe', description: '' });

export default function BordereauCreateModal({ isOpen, onClose }: Props) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [formData, setFormData] = useState<CreateBordereauDto>(initialForm);
  const [lines, setLines] = useState<LineForm[]>([emptyLineForm()]);
  const [submitted, setSubmitted] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [createdBordereau, setCreatedBordereau] = useState<Bordereau | null>(null);
  const [uploadData, setUploadData] = useState(initialUpload);
  const [uploadWarning, setUploadWarning] = useState<string[]>([]);

  const needsReassureur = formData.type === 'CESSION_REASSUREUR' || formData.type === 'ETAT_DE_TRANSFERT';
  const needsCedante = !needsReassureur;
  const isClaim = familyOf(formData.type) === 'claim';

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

  const resetForm = () => {
    setFormData(initialForm());
    setLines([emptyLineForm()]);
    setSubmitted(false);
    setErrors([]);
    setCreatedBordereau(null);
    setUploadData(initialUpload());
    setUploadWarning([]);
  };
  const close = () => { onClose(); resetForm(); };

  const createMutation = useMutation({
    mutationFn: async (data: CreateBordereauDto) => (await bordereauxApi.create(data)).data,
    onSuccess: async (created) => {
      queryClient.invalidateQueries({ queryKey: ['bordereaux'] });
      queryClient.invalidateQueries({ queryKey: ['bordereaux-stats'] });
      setCreatedBordereau(created);
      // The document is attached AFTER creation and never fails the creation: a retry must not create a duplicate bordereau.
      if (uploadData.file) {
        try {
          await bordereauxApi.uploadDocument(created.id, uploadData.file, uploadData.type, uploadData.description.trim() || undefined);
          queryClient.invalidateQueries({ queryKey: ['bordereau-documents', created.id] });
        } catch (err) {
          setUploadWarning(await toErrorMessages(err, "Le document n'a pas pu être joint."));
        }
      }
    },
    onError: async (err) => setErrors(await toErrorMessages(err, 'Création impossible.')),
  });

  const changeType = (type: BordereauType) => {
    // Columns differ per family: keep the lines only when the new type uses the same layout.
    const sameLayout = familyOf(type) === familyOf(formData.type) && (type === 'CESSION_CEDANTE') === (formData.type === 'CESSION_CEDANTE');
    if (!sameLayout) setLines([emptyLineForm()]);
    setFormData({
      ...formData,
      type,
      reassureurCode: type === 'CESSION_REASSUREUR' || type === 'ETAT_DE_TRANSFERT' ? formData.reassureurCode : undefined,
      anneeSurvenance: familyOf(type) === 'claim' ? formData.anneeSurvenance : undefined,
    });
  };

  const pickFile = (file: File | null) => {
    if (file && !ALLOWED_MIME.includes(file.type) && !/\.(pdf|png|jpe?g)$/i.test(file.name)) {
      setErrors(['Format non supporté : PDF, PNG ou JPEG uniquement.']);
      return;
    }
    if (file && file.size > MAX_UPLOAD_BYTES) {
      setErrors(['Le fichier ne doit pas dépasser 10 Mo.']);
      return;
    }
    setErrors([]);
    setUploadData({ ...uploadData, file });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    const problems = validateLines(formData.type, lines);
    if (formData.type === 'CESSION_REASSUREUR' && !formData.reassureurCode) problems.unshift('Veuillez sélectionner un réassureur.');
    if (formData.datePeriodeDebut && formData.datePeriodeFin && formData.datePeriodeDebut > formData.datePeriodeFin) {
      problems.unshift('La date de début de période doit précéder la date de fin.');
    }
    if (formData.anneeSurvenance !== undefined && (formData.anneeSurvenance < 1980 || formData.anneeSurvenance > 2100)) {
      problems.unshift("L'année de survenance doit être comprise entre 1980 et 2100.");
    }
    if (formData.anneeSouscription !== undefined && (formData.anneeSouscription < 1980 || formData.anneeSouscription > 2100)) {
      problems.unshift("L'année de souscription doit être comprise entre 1980 et 2100.");
    }
    if ((formData.notes ?? '').length > 2000) problems.unshift('Les notes sont limitées à 2000 caractères.');
    if (problems.length > 0) { setErrors(problems); return; }

    setErrors([]);
    const dto: CreateBordereauDto = {
      type: formData.type,
      currency: formData.currency || 'TND',
      lines: toLinePayloads(formData.type, lines),
    };
    if (needsCedante && formData.cedanteId) dto.cedanteId = formData.cedanteId;
    if (formData.affaireId) dto.affaireId = formData.affaireId;
    if (needsReassureur && formData.reassureurCode) dto.reassureurCode = formData.reassureurCode;
    if (isClaim && formData.anneeSurvenance !== undefined) dto.anneeSurvenance = formData.anneeSurvenance;
    if (formData.anneeSouscription !== undefined) dto.anneeSouscription = formData.anneeSouscription;
    if (formData.exercice !== undefined) dto.exercice = formData.exercice;
    if (formData.periodeLibelle) dto.periodeLibelle = formData.periodeLibelle;
    if (formData.ordrePct !== undefined) dto.ordrePct = formData.ordrePct;
    if (formData.referenceDossier) dto.referenceDossier = formData.referenceDossier;
    if (formData.numeroCompteExterne) dto.numeroCompteExterne = formData.numeroCompteExterne;
    if (formData.dateInception) dto.dateInception = formData.dateInception;
    if (formData.dateSurvenance) dto.dateSurvenance = formData.dateSurvenance;
    if (formData.businessLibelle) dto.businessLibelle = formData.businessLibelle;
    if (formData.classeLibelle) dto.classeLibelle = formData.classeLibelle;
    if (formData.datePeriodeDebut) dto.datePeriodeDebut = formData.datePeriodeDebut;
    if (formData.datePeriodeFin) dto.datePeriodeFin = formData.datePeriodeFin;
    if (formData.dateLimitePaiement) dto.dateLimitePaiement = formData.dateLimitePaiement;
    if (formData.notes?.trim()) dto.notes = formData.notes.trim();
    createMutation.mutate(dto);
  };

  if (!isOpen) return null;
  const locked = createMutation.isPending || createdBordereau !== null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Créer un bordereau">
      <Card className="max-h-[90vh] w-full max-w-5xl overflow-y-auto">
        <div className="p-6">
          <div className="mb-6 flex items-center justify-between">
            <h2 className="text-2xl font-bold">Créer un bordereau</h2>
            <Button variant="ghost" size="sm" onClick={close} aria-label="Fermer"><X size={20} /></Button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <label className="mb-2 block text-sm font-medium">Type de bordereau <span className="text-destructive">*</span></label>
              <select value={formData.type} disabled={locked} onChange={(e) => changeType(e.target.value as BordereauType)} className={fieldCls} required>
                {BORDEREAU_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {needsCedante && (
                <div>
                  <label className="mb-2 block text-sm font-medium">Cédante</label>
                  <select value={formData.cedanteId || ''} disabled={locked} onChange={(e) => setFormData({ ...formData, cedanteId: e.target.value || undefined })} className={fieldCls}>
                    <option value="">— Aucune —</option>
                    {cedantes?.data?.map((c: any) => <option key={c.id} value={c.id}>{c.raisonSociale}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className="mb-2 block text-sm font-medium">Affaire</label>
                <select value={formData.affaireId || ''} disabled={locked} onChange={(e) => setFormData({ ...formData, affaireId: e.target.value || undefined })} className={fieldCls}>
                  <option value="">— Aucune —</option>
                  {affaires?.data?.data?.map((a: any) => (
                    <option key={a.id} value={a.id}>{a.numero} — {a.cedante?.raisonSociale ?? a.cedanteId}</option>
                  ))}
                </select>
              </div>
              {needsReassureur && (
                <div>
                  <label className="mb-2 block text-sm font-medium">
                    Réassureur {formData.type === 'CESSION_REASSUREUR' && <span className="text-destructive">*</span>}
                  </label>
                  <select
                    value={formData.reassureurCode || ''}
                    disabled={locked}
                    onChange={(e) => setFormData({ ...formData, reassureurCode: e.target.value || undefined })}
                    className={fieldCls}
                    required={formData.type === 'CESSION_REASSUREUR'}
                  >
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
                    type="number" min={1980} max={2100} step={1} disabled={locked}
                    value={formData.anneeSurvenance ?? ''}
                    onChange={(e) => setFormData({ ...formData, anneeSurvenance: e.target.value ? Number(e.target.value) : undefined })}
                    className={fieldCls}
                  />
                </div>
              )}
            </div>

            {isClaim && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div>
                  <label className="mb-2 block text-sm font-medium">Année de souscription</label>
                  <input type="number" min={1980} max={2100} disabled={locked} value={formData.anneeSouscription ?? ''} onChange={(e) => setFormData({ ...formData, anneeSouscription: e.target.value ? Number(e.target.value) : undefined })} className={fieldCls} />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">Référence dossier</label>
                  <input maxLength={100} disabled={locked} value={formData.referenceDossier ?? ''} onChange={(e) => setFormData({ ...formData, referenceDossier: e.target.value || undefined })} className={fieldCls} />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">Account N°</label>
                  <input maxLength={100} disabled={locked} value={formData.numeroCompteExterne ?? ''} onChange={(e) => setFormData({ ...formData, numeroCompteExterne: e.target.value || undefined })} className={fieldCls} />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">Date d’inception</label>
                  <input type="date" disabled={locked} value={formData.dateInception ?? ''} onChange={(e) => setFormData({ ...formData, dateInception: e.target.value || undefined })} className={fieldCls} />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">Date des faits (DOL)</label>
                  <input type="date" disabled={locked} value={formData.dateSurvenance ?? ''} onChange={(e) => setFormData({ ...formData, dateSurvenance: e.target.value || undefined })} className={fieldCls} />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">Business</label>
                  <input maxLength={255} disabled={locked} value={formData.businessLibelle ?? ''} onChange={(e) => setFormData({ ...formData, businessLibelle: e.target.value || undefined })} className={fieldCls} placeholder="Business" />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">Classe</label>
                  <input maxLength={255} disabled={locked} value={formData.classeLibelle ?? ''} onChange={(e) => setFormData({ ...formData, classeLibelle: e.target.value || undefined })} className={fieldCls} placeholder="Classe" />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="mb-2 block text-sm font-medium">Période début</label>
                <input type="date" disabled={locked} value={formData.datePeriodeDebut || ''} onChange={(e) => setFormData({ ...formData, datePeriodeDebut: e.target.value || undefined })} className={fieldCls} />
              </div>
              <div>
                <label className="mb-2 block text-sm font-medium">Période fin</label>
                <input type="date" disabled={locked} min={formData.datePeriodeDebut} value={formData.datePeriodeFin || ''} onChange={(e) => setFormData({ ...formData, datePeriodeFin: e.target.value || undefined })} className={fieldCls} />
              </div>
              <div>
                <label className="mb-2 block text-sm font-medium">Date limite de paiement</label>
                <input type="date" disabled={locked} value={formData.dateLimitePaiement || ''} onChange={(e) => setFormData({ ...formData, dateLimitePaiement: e.target.value || undefined })} className={fieldCls} />
                <p className="mt-1 text-xs text-muted-foreground">Par défaut : +30 jours à l'envoi, si non renseignée.</p>
              </div>
            </div>

            <BordereauLinesEditor type={formData.type} currency={formData.currency ?? 'TND'} lines={lines} onChange={setLines} disabled={locked} showErrors={submitted} />

            <div>
              <label className="mb-2 block text-sm font-medium">Notes</label>
              <textarea value={formData.notes ?? ''} maxLength={2000} disabled={locked} onChange={(e) => setFormData({ ...formData, notes: e.target.value })} className="w-full rounded-2xl border border-border bg-background px-3 py-2" rows={3} />
            </div>

            {!createdBordereau && (
              <div>
                <label className="mb-2 block text-sm font-medium">Document attaché (optionnel)</label>
                <div className="grid grid-cols-1 items-end gap-4 md:grid-cols-3">
                  <input type="file" accept={ACCEPTED_FILES} onChange={(e) => pickFile(e.target.files?.[0] ?? null)} className="block w-full cursor-pointer rounded-2xl border border-border bg-background text-sm" />
                  <div>
                    <label className="text-xs text-muted-foreground">Type de document</label>
                    <select value={uploadData.type} onChange={(e) => setUploadData({ ...uploadData, type: e.target.value as BordereauDocumentType })} className="w-full rounded-2xl border border-border bg-background px-3 py-2 text-sm">
                      {DOCUMENT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-muted-foreground">Description</label>
                    <input type="text" maxLength={500} value={uploadData.description} onChange={(e) => setUploadData({ ...uploadData, description: e.target.value })} className="w-full rounded-2xl border border-border bg-background px-3 py-2 text-sm" placeholder="Facultatif" />
                  </div>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">PDF, PNG ou JPEG — 10 Mo maximum.</p>
                {uploadData.file && <p className="mt-2 text-sm text-muted-foreground">Fichier sélectionné : {uploadData.file.name}</p>}
              </div>
            )}

            <BordereauErrorBanner errors={errors} onDismiss={() => setErrors([])} />

            {!createdBordereau && (
              <div className="flex gap-3 border-t pt-4">
                <Button type="submit" className="flex-1" disabled={createMutation.isPending}>
                  {createMutation.isPending ? 'Création…' : 'Créer le bordereau'}
                </Button>
                <Button type="button" variant="outline" onClick={close} disabled={createMutation.isPending}>Annuler</Button>
              </div>
            )}
          </form>

          {createdBordereau && (
            <div className="mt-6 space-y-4">
              <Card className="border-success/30 bg-success/10 p-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm text-success">Bordereau créé avec succès</p>
                    <p className="font-semibold">{createdBordereau.numero}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => { const id = createdBordereau.id; close(); navigate(`/bordereaux/${id}`); }}>Ouvrir</Button>
                    <Button variant="outline" size="sm" onClick={close}>Fermer</Button>
                  </div>
                </div>
              </Card>
              {uploadWarning.length > 0 && (
                <BordereauErrorBanner errors={['Le bordereau est créé, mais le document n\'a pas pu être joint :', ...uploadWarning]} />
              )}
              <BordereauDocuments bordereauId={createdBordereau.id} />
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
