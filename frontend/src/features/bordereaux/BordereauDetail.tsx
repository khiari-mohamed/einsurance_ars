import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, CheckCircle, Send, Archive, DollarSign, Download, AlertCircle, Edit, Trash2, Mail, XCircle, FileText, RefreshCw,
} from 'lucide-react';
import { bordereauxApi } from '../../api/bordereaux.api';
import type { Bordereau, SendResult } from '../../types/bordereau.types';
import { MAX_RECIPIENTS, SIGNED_COPY_DOCUMENT_TYPE } from '../../types/bordereau.types';
import { formatAmount } from '../../lib/bordereau-money';
import BordereauDocuments from './BordereauDocuments';
import BordereauPaymentModal from './BordereauPaymentModal';
import BordereauEditModal from './BordereauEditModal';
import BordereauLinesTable from './BordereauLinesTable';
import BordereauErrorBanner from './BordereauErrorBanner';
import BordereauReasonDialog from './BordereauReasonDialog';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { useAuthStore } from '../../lib/store';
import { EMAIL_RE, historyLabel, PAYMENT_MODES, statusConfig, typeLabel } from './bordereau-constants';
import { formatDateFr, pdfFileName, saveBlob, toErrorMessages } from './bordereau-helpers';

type ReasonAction = 'reject' | 'cancel' | 'replace' | null;

const REASON_DIALOGS = {
  reject: { title: 'Rejeter le bordereau', description: 'Le bordereau retournera en brouillon avec ce motif.', confirmLabel: 'Rejeter', danger: true },
  cancel: { title: 'Annuler le bordereau', description: "Le bordereau sera définitivement annulé, sans remplacement. Cette action est irréversible.", confirmLabel: 'Annuler le bordereau', danger: true },
  replace: { title: 'Annuler et remplacer', description: "L'original est annulé (conservé pour l'audit) et un nouveau brouillon est créé avec un nouveau numéro et la version suivante.", confirmLabel: 'Annuler et remplacer', danger: false },
} as const;

export default function BordereauDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const hasPermission = useAuthStore((s) => s.hasPermission);

  const [paymentModal, setPaymentModal] = useState(false);
  const [editModal, setEditModal] = useState(false);
  const [sendModal, setSendModal] = useState(false);
  const [reasonAction, setReasonAction] = useState<ReasonAction>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [recipients, setRecipients] = useState('');
  const [activeTab, setActiveTab] = useState('details');
  const [errors, setErrors] = useState<string[]>([]);
  const [dialogErrors, setDialogErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['bordereau', id],
    queryFn: () => bordereauxApi.getOne(id!),
    enabled: !!id,
  });
  const { data: documents } = useQuery({
    queryKey: ['bordereau-documents', id],
    queryFn: () => bordereauxApi.getDocuments(id!),
    enabled: !!id,
  });
  const { data: history } = useQuery({
    queryKey: ['bordereau-history', id],
    queryFn: () => bordereauxApi.getHistory(id!),
    enabled: !!id && activeTab === 'history',
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['bordereau', id] });
    queryClient.invalidateQueries({ queryKey: ['bordereau-history', id] });
    queryClient.invalidateQueries({ queryKey: ['bordereaux'] });
    queryClient.invalidateQueries({ queryKey: ['bordereaux-stats'] });
    queryClient.invalidateQueries({ queryKey: ['bordereaux-overdue'] });
    queryClient.invalidateQueries({ queryKey: ['bordereaux-due-soon'] });
  };
  const onActionError = async (err: unknown) => { setNotice(null); setErrors(await toErrorMessages(err)); };
  const begin = () => { setErrors([]); setNotice(null); };

  const submitMutation = useMutation({ mutationFn: () => bordereauxApi.submitForValidation(id!), onMutate: begin, onSuccess: invalidate, onError: onActionError });
  const validateMutation = useMutation({ mutationFn: () => bordereauxApi.validate(id!), onMutate: begin, onSuccess: invalidate, onError: onActionError });
  const archiveMutation = useMutation({ mutationFn: () => bordereauxApi.archive(id!), onMutate: begin, onSuccess: invalidate, onError: onActionError });
  const deleteMutation = useMutation({
    mutationFn: () => bordereauxApi.delete(id!),
    onMutate: begin,
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['bordereaux'] }); navigate('/bordereaux'); },
    onError: async (err) => { setConfirmDelete(false); await onActionError(err); },
  });
  const reminderMutation = useMutation({
    mutationFn: () => bordereauxApi.sendReminder(id!),
    onMutate: begin,
    onSuccess: () => { invalidate(); setNotice({ tone: 'success', text: 'Rappel envoyé.' }); },
    onError: onActionError,
  });
  const sendMutation = useMutation({
    mutationFn: (emails: string[]) => bordereauxApi.send(id!, { recipients: emails }),
    onMutate: () => setDialogErrors([]),
    onSuccess: (response) => {
      const result = response.data as SendResult;
      invalidate();
      queryClient.invalidateQueries({ queryKey: ['bordereau-documents', id] });
      setSendModal(false);
      setRecipients('');
      setNotice(result.emailSent === false
        ? { tone: 'warning', text: "Le bordereau est bien émis (PDF archivé), mais l'email n'a pas pu être envoyé. Transmettez le PDF manuellement ou utilisez « Envoyer un rappel »." }
        : { tone: 'success', text: 'Bordereau émis et envoyé.' });
    },
    onError: async (err) => setDialogErrors(await toErrorMessages(err)),
  });
  const reasonMutation = useMutation({
    mutationFn: async ({ action, reason }: { action: Exclude<ReasonAction, null>; reason: string }) => {
      if (action === 'reject') return { action, bordereau: (await bordereauxApi.reject(id!, { reason })).data };
      if (action === 'cancel') return { action, bordereau: (await bordereauxApi.cancel(id!, reason)).data };
      return { action, bordereau: (await bordereauxApi.replace(id!, reason)).data };
    },
    onMutate: () => setDialogErrors([]),
    onSuccess: ({ action, bordereau }) => {
      invalidate();
      setReasonAction(null);
      if (action === 'replace') {
        queryClient.invalidateQueries({ queryKey: ['bordereau', bordereau.id] });
        navigate(`/bordereaux/${bordereau.id}`);
      } else {
        setNotice({ tone: 'success', text: action === 'cancel' ? 'Bordereau annulé.' : 'Bordereau rejeté et renvoyé en brouillon.' });
      }
    },
    onError: async (err) => setDialogErrors(await toErrorMessages(err)),
  });
  const pdfMutation = useMutation({
    mutationFn: async () => {
      const response = await bordereauxApi.generatePdf(id!);
      saveBlob(response.data as Blob, pdfFileName(data?.data?.numero, id!));
    },
    onMutate: begin,
    onError: onActionError,
  });

  if (isLoading) {
    return <div className="flex min-h-[50vh] items-center justify-center p-8"><div className="text-center"><div className="mx-auto h-12 w-12 animate-spin rounded-full border-b-2 border-primary" /><p className="mt-4 text-muted-foreground">Chargement…</p></div></div>;
  }
  if (isError || !data?.data) {
    return (
      <div className="p-8">
        <Card className="p-12 text-center">
          <AlertCircle className="mx-auto mb-4 text-destructive" size={48} />
          <h2 className="mb-2 text-xl font-semibold">Bordereau introuvable</h2>
          <Button onClick={() => navigate('/bordereaux')} className="mt-4">Retour à la liste</Button>
        </Card>
      </div>
    );
  }

  const bordereau = data.data as Bordereau;
  const status = statusConfig(bordereau.statut);
  const StatusIcon = status.icon;
  const docRows = documents?.data ?? [];
  const hasSignedCopy = docRows.some((d) => d.document.documentType === SIGNED_COPY_DOCUMENT_TYPE);
  const busy = submitMutation.isPending || validateMutation.isPending || archiveMutation.isPending || deleteMutation.isPending || pdfMutation.isPending;
  const canCreate = hasPermission('bordereaux:create');
  const canValidate = hasPermission('bordereaux:validate');
  const canPay = hasPermission('bordereaux:pay');
  const issuedOrValid = bordereau.statut === 'VALIDE' || bordereau.statut === 'EMIS';
  const regleExact = bordereau.montantRegle;
  const hasPaid = Number(regleExact) > 0;
  const replacement = bordereau.replacements?.find((r) => r.statut !== 'ANNULE') ?? bordereau.replacements?.[0];

  const parsedRecipients = recipients.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
  const uniqueRecipients = [...new Set(parsedRecipients)];
  const invalidRecipients = uniqueRecipients.filter((e) => !EMAIL_RE.test(e) || e.length > 254);
  const recipientError =
    uniqueRecipients.length === 0 ? null
      : invalidRecipients.length > 0 ? `Adresse(s) invalide(s) : ${invalidRecipients.join(', ')}`
      : uniqueRecipients.length > MAX_RECIPIENTS ? `${MAX_RECIPIENTS} destinataires maximum.` : null;

  const reasonDialog = reasonAction ? REASON_DIALOGS[reasonAction] : null;

  return (
    <div className="space-y-6 p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Button variant="ghost" onClick={() => navigate('/bordereaux')} className="gap-2"><ArrowLeft size={20} /> Retour</Button>
          <div>
            <h1 className="text-3xl font-bold text-foreground">
              {bordereau.numero}
              {(bordereau.versionNumber ?? 1) > 1 && <span className="ml-2 align-middle text-base font-normal text-muted-foreground">v{bordereau.versionNumber}</span>}
            </h1>
            <p className="mt-1 text-muted-foreground">{typeLabel(bordereau.type)}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2"><StatusIcon size={20} /><Badge className={status.color}>{status.label}</Badge></div>
          {bordereau.isOverdue && <Badge className="bg-destructive/15 text-destructive"><AlertCircle size={14} className="mr-1" /> En retard</Badge>}
        </div>
      </div>

      {notice && (
        <Card className={`p-4 ${notice.tone === 'warning' ? 'border-warning/30 bg-warning/10' : 'border-success/30 bg-success/10'}`} role="status">
          <p className="text-sm font-medium">{notice.text}</p>
        </Card>
      )}
      <BordereauErrorBanner errors={errors} onDismiss={() => setErrors([])} />

      {bordereau.rejectionReason && bordereau.statut === 'BROUILLON' && (
        <Card className="border-destructive/30 bg-destructive/10 p-4">
          <div className="flex items-center gap-3">
            <XCircle className="text-destructive" size={24} />
            <div><p className="font-semibold">Rejeté précédemment</p><p className="text-sm">{bordereau.rejectionReason}</p></div>
          </div>
        </Card>
      )}
      {bordereau.supersedes && (
        <Card className="border-primary/30 bg-primary/10 p-4">
          <div className="flex items-center gap-3">
            <RefreshCw size={20} className="text-primary" />
            <p className="text-sm">
              Annule et remplace <Link className="font-semibold underline" to={`/bordereaux/${bordereau.supersedes.id}`}>{bordereau.supersedes.numero}</Link>
              {' '}(version {bordereau.supersedes.versionNumber}).
            </p>
          </div>
        </Card>
      )}
      {bordereau.statut === 'ANNULE' && (
        <Card className="border-destructive/30 bg-destructive/10 p-4">
          <div className="flex items-center gap-3">
            <XCircle className="text-destructive" size={22} />
            <div>
              <p className="font-semibold">Bordereau annulé{bordereau.annulledAt ? ` le ${formatDateFr(bordereau.annulledAt)}` : ''}</p>
              {replacement
                ? <p className="text-sm">Remplacé par <Link className="font-semibold underline" to={`/bordereaux/${replacement.id}`}>{replacement.numero}</Link> (version {replacement.versionNumber}).</p>
                : <p className="text-sm">Annulé sans remplacement.</p>}
            </div>
          </div>
        </Card>
      )}
      {bordereau.isOverdue && (
        <Card className="border-destructive/30 bg-destructive/10 p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <AlertCircle className="text-destructive" size={24} />
              <div>
                <p className="font-semibold">Paiement en retard</p>
                <p className="text-sm">Date limite dépassée : {formatDateFr(bordereau.dateLimitePaiement)}</p>
              </div>
            </div>
            {canValidate && (
              <Button size="sm" variant="outline" onClick={() => reminderMutation.mutate()} disabled={reminderMutation.isPending}>
                <Mail size={16} className="mr-2" /> {reminderMutation.isPending ? 'Envoi…' : 'Envoyer un rappel'}
              </Button>
            )}
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsList className="grid w-full grid-cols-4">
              <TabsTrigger value="details">Détails</TabsTrigger>
              <TabsTrigger value="lines">Lignes ({bordereau.lines?.length ?? 0})</TabsTrigger>
              <TabsTrigger value="documents">Documents ({docRows.length})</TabsTrigger>
              <TabsTrigger value="history">Historique</TabsTrigger>
            </TabsList>

            <TabsContent value="details" className="space-y-4">
              <Card className="p-6">
                <h3 className="mb-4 text-lg font-semibold">Informations générales</h3>
                <div className="grid grid-cols-2 gap-4">
                  <Info label="Cédante" value={bordereau.cedante?.raisonSociale} />
                  {bordereau.reassureurCode && (
                    <Info label="Réassureur" value={`${bordereau.reassureur?.raisonSociale ?? bordereau.reassureurCode} (${bordereau.reassureurCode})`} />
                  )}
                  {bordereau.affaire && <Info label="Affaire" value={bordereau.affaire.numero} />}
                  {bordereau.anneeSurvenance && <Info label="Année de survenance" value={String(bordereau.anneeSurvenance)} />}
                  {bordereau.datePeriodeDebut && <Info label="Période début" value={formatDateFr(bordereau.datePeriodeDebut)} />}
                  {bordereau.datePeriodeFin && <Info label="Période fin" value={formatDateFr(bordereau.datePeriodeFin)} />}
                  <Info label="Date d'émission" value={formatDateFr(bordereau.dateEmission)} />
                  {bordereau.dateLimitePaiement && <Info label="Date limite de paiement" value={formatDateFr(bordereau.dateLimitePaiement)} danger={bordereau.isOverdue} />}
                  <Info label="Devise" value={bordereau.currency} />
                  {bordereau.createdBy && <Info label="Créé par" value={`${bordereau.createdBy.prenom} ${bordereau.createdBy.nom}`} />}
                  {bordereau.validatedBy && <Info label="Validé par" value={`${bordereau.validatedBy.prenom} ${bordereau.validatedBy.nom}`} />}
                  {bordereau.recipients?.length > 0 && <Info label="Envoyé à" value={bordereau.recipients.join(', ')} />}
                </div>
                {bordereau.montantEnLettres && (
                  <div className="mt-4 border-t pt-4">
                    <span className="text-sm text-muted-foreground">Montant en lettres</span>
                    <p className="mt-1 italic">{bordereau.montantEnLettres}</p>
                  </div>
                )}
                {bordereau.notes && (
                  <div className="mt-4 border-t pt-4">
                    <span className="text-sm text-muted-foreground">Notes</span>
                    <p className="mt-1 whitespace-pre-wrap">{bordereau.notes}</p>
                  </div>
                )}
              </Card>

              {(bordereau.payments?.length ?? 0) > 0 && (
                <Card className="p-6">
                  <h3 className="mb-4 text-lg font-semibold">Paiements enregistrés</h3>
                  <table className="w-full text-sm">
                    <thead><tr className="border-b text-xs uppercase text-muted-foreground">
                      <th className="py-2 text-left">Date</th><th className="py-2 text-left">Mode</th><th className="py-2 text-left">Référence</th><th className="py-2 text-right">Montant</th>
                    </tr></thead>
                    <tbody className="divide-y">
                      {bordereau.payments!.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2">{formatDateFr(p.datePaiement)}</td>
                          <td className="py-2">{PAYMENT_MODES.find((m) => m.value === p.modePaiement)?.label ?? p.modePaiement}</td>
                          <td className="py-2">{p.referenceBancaire ?? '—'}</td>
                          <td className="py-2 text-right tabular-nums">{formatAmount(p.montant, bordereau.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              )}
            </TabsContent>

            <TabsContent value="lines"><BordereauLinesTable bordereau={bordereau} /></TabsContent>

            <TabsContent value="documents"><BordereauDocuments bordereauId={id!} status={bordereau.statut} /></TabsContent>

            <TabsContent value="history">
              <Card className="p-6">
                <div className="space-y-4">
                  {history?.data?.map((entry, index) => (
                    <div key={index} className="flex gap-4 border-b pb-4 last:border-0">
                      <div className="w-40 text-sm text-muted-foreground">{formatDateFr(entry.date, true)}</div>
                      <div className="flex-1">
                        <p className="font-medium">{historyLabel(entry.action)}</p>
                        {entry.details && <p className="mt-1 text-sm text-muted-foreground">{entry.details}</p>}
                        <p className="mt-1 text-xs text-muted-foreground">Par : {entry.user}</p>
                      </div>
                    </div>
                  ))}
                  {(!history?.data || history.data.length === 0) && <p className="py-8 text-center text-muted-foreground">Aucun historique</p>}
                </div>
              </Card>
            </TabsContent>
          </Tabs>
        </div>

        <div className="space-y-6">
          <Card className="p-6">
            <h3 className="mb-4 text-lg font-semibold">Résumé financier</h3>
            <div className="space-y-3">
              <div className="flex justify-between gap-2"><span className="text-muted-foreground">Montant total</span><span className="font-semibold tabular-nums">{formatAmount(bordereau.montantTotal, bordereau.currency)}</span></div>
              {hasPaid && (
                <div className="flex justify-between gap-2"><span className="text-muted-foreground">Réglé</span><span className="font-semibold tabular-nums text-success">{formatAmount(regleExact, bordereau.currency)}</span></div>
              )}
              <div className="flex justify-between gap-2 border-t pt-3"><span className="font-bold">Solde</span><span className="text-lg font-bold tabular-nums">{formatAmount(bordereau.soldeExact ?? bordereau.solde, bordereau.currency)}</span></div>
              {bordereau.soldeDirection && bordereau.soldeDirection !== 'EQUILIBRE' && (
                <div className="flex items-center justify-between pt-2">
                  <span className="text-sm text-muted-foreground">Sens du solde</span>
                  <Badge className={bordereau.soldeDirection === 'CEDANTE_DOIT' ? 'bg-warning/15 text-warning' : 'bg-primary/15 text-primary'}>
                    {bordereau.soldeDirection === 'CEDANTE_DOIT' ? 'Contrepartie doit à ARS' : 'ARS doit à la contrepartie'}
                  </Badge>
                </div>
              )}
              {bordereau.soldeDirection === 'EQUILIBRE' && <p className="text-sm text-muted-foreground">Solde équilibré</p>}
            </div>
          </Card>

          <Card className="p-6">
            <h3 className="mb-4 text-lg font-semibold">Actions</h3>
            <div className="space-y-2">
              {bordereau.statut === 'BROUILLON' && canCreate && (
                <>
                  <Button className="w-full gap-2" onClick={() => submitMutation.mutate()} disabled={busy}><CheckCircle size={18} /> Soumettre à validation</Button>
                  <Button variant="outline" className="w-full gap-2" onClick={() => setEditModal(true)} disabled={busy}><Edit size={18} /> Modifier</Button>
                  <Button variant="outline" className="w-full gap-2 border-destructive/40 text-destructive hover:bg-destructive/10" onClick={() => setConfirmDelete(true)} disabled={busy}>
                    <Trash2 size={18} /> Supprimer
                  </Button>
                </>
              )}

              {bordereau.statut === 'EN_VALIDATION' && canValidate && (
                <>
                  <Button className="w-full gap-2" onClick={() => validateMutation.mutate()} disabled={busy}><CheckCircle size={18} /> Valider</Button>
                  <Button variant="outline" className="w-full gap-2 border-destructive/40 text-destructive hover:bg-destructive/10" onClick={() => { setDialogErrors([]); setReasonAction('reject'); }} disabled={busy}>
                    <XCircle size={18} /> Rejeter
                  </Button>
                </>
              )}

              {bordereau.statut === 'VALIDE' && canValidate && (
                <Button className="w-full gap-2" onClick={() => { setDialogErrors([]); setSendModal(true); }} disabled={busy}><Send size={18} /> Envoyer</Button>
              )}

              {bordereau.statut === 'EMIS' && canPay && (
                <Button className="w-full gap-2" onClick={() => setPaymentModal(true)} disabled={busy}><DollarSign size={18} /> Enregistrer un paiement</Button>
              )}

              {bordereau.statut === 'ACQUITTE' && canPay && (
                <>
                  <Button className="w-full gap-2" onClick={() => archiveMutation.mutate()} disabled={busy || !hasSignedCopy}><Archive size={18} /> Archiver</Button>
                  {!hasSignedCopy && (
                    <p className="text-xs text-warning">
                      Ajoutez d'abord le bordereau contresigné (onglet Documents, type « Bordereau contresigné »).
                    </p>
                  )}
                </>
              )}

              {issuedOrValid && canCreate && !hasPaid && (
                <Button variant="outline" className="w-full gap-2" onClick={() => { setDialogErrors([]); setReasonAction('replace'); }} disabled={busy}>
                  <FileText size={18} /> Annuler et remplacer
                </Button>
              )}
              {issuedOrValid && canValidate && !hasPaid && (
                <Button variant="outline" className="w-full gap-2 border-destructive/40 text-destructive hover:bg-destructive/10" onClick={() => { setDialogErrors([]); setReasonAction('cancel'); }} disabled={busy}>
                  <XCircle size={18} /> Annuler sans remplacement
                </Button>
              )}
              {issuedOrValid && hasPaid && (
                <p className="text-xs text-muted-foreground">Des paiements sont enregistrés : ce bordereau ne peut plus être annulé ni remplacé.</p>
              )}

              <Button variant="outline" className="w-full gap-2" onClick={() => pdfMutation.mutate()} disabled={busy}>
                <Download size={18} /> {pdfMutation.isPending ? 'Génération…' : 'Télécharger le PDF'}
              </Button>
            </div>
          </Card>
        </div>
      </div>

      {sendModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Envoyer le bordereau">
          <Card className="w-full max-w-md p-6">
            <h3 className="mb-1 text-lg font-semibold">Envoyer le bordereau</h3>
            <p className="mb-4 text-sm text-muted-foreground">Le PDF est figé à l'émission puis envoyé en pièce jointe.</p>
            <form
              className="space-y-4"
              onSubmit={(e) => { e.preventDefault(); if (uniqueRecipients.length > 0 && !recipientError && !sendMutation.isPending) sendMutation.mutate(uniqueRecipients); }}
            >
              <div>
                <label className="mb-2 block text-sm font-medium" htmlFor="recipients">Destinataires (séparés par des virgules)</label>
                <textarea
                  id="recipients" autoFocus value={recipients} onChange={(e) => setRecipients(e.target.value)} rows={3}
                  className="w-full rounded-2xl border border-border bg-background p-2" placeholder="email1@example.com, email2@example.com"
                />
                {recipientError
                  ? <p className="mt-1 text-xs text-destructive">{recipientError}</p>
                  : <p className="mt-1 text-xs text-muted-foreground">{uniqueRecipients.length}/{MAX_RECIPIENTS} destinataire(s)</p>}
              </div>
              <BordereauErrorBanner errors={dialogErrors} />
              <div className="flex gap-2">
                <Button type="submit" className="flex-1" disabled={sendMutation.isPending || uniqueRecipients.length === 0 || !!recipientError}>
                  {sendMutation.isPending ? 'Envoi…' : 'Envoyer'}
                </Button>
                <Button type="button" variant="outline" disabled={sendMutation.isPending} onClick={() => { setSendModal(false); setRecipients(''); }}>Annuler</Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      <BordereauReasonDialog
        open={reasonAction !== null && reasonDialog !== null}
        title={reasonDialog?.title ?? ''}
        description={reasonDialog?.description}
        confirmLabel={reasonDialog?.confirmLabel ?? ''}
        danger={reasonDialog?.danger}
        label={reasonAction === 'reject' ? 'Motif du rejet' : 'Motif'}
        pending={reasonMutation.isPending}
        errors={dialogErrors}
        onConfirm={(reason) => reasonAction && reasonMutation.mutate({ action: reasonAction, reason })}
        onCancel={() => setReasonAction(null)}
      />

      <ConfirmDialog
        open={confirmDelete}
        title="Supprimer ce brouillon ?"
        message="Le brouillon et ses documents seront supprimés définitivement."
        confirmLabel="Supprimer"
        onConfirm={() => deleteMutation.mutate()}
        onCancel={() => setConfirmDelete(false)}
      />

      {paymentModal && <BordereauPaymentModal isOpen onClose={() => setPaymentModal(false)} bordereau={bordereau} />}
      {editModal && <BordereauEditModal isOpen onClose={() => setEditModal(false)} bordereau={bordereau} />}
    </div>
  );
}

function Info({ label, value, danger }: { label: string; value?: string | null; danger?: boolean }) {
  return (
    <div>
      <span className="text-sm text-muted-foreground">{label}</span>
      <p className={`font-medium ${danger ? 'text-destructive' : ''}`}>{value || '—'}</p>
    </div>
  );
}
