import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Upload, FileText, Trash2, Download, Lock } from 'lucide-react';
import { bordereauxApi } from '../../api/bordereaux.api';
import { gedApi } from '../../api/ged.api';
import type { BordereauDocumentType, BordereauStatus } from '../../types/bordereau.types';
import { ISSUED_DOCUMENT_TYPE, MAX_UPLOAD_BYTES, SIGNED_COPY_DOCUMENT_TYPE } from '../../types/bordereau.types';
import { Button } from '../../components/ui/button';
import { Card } from '../../components/ui/card';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { useAuthStore } from '../../lib/store';
import BordereauErrorBanner from './BordereauErrorBanner';
import { DOCUMENT_TYPES, documentTypeLabel } from './bordereau-constants';
import { formatDateFr, saveBlob, toErrorMessages } from './bordereau-helpers';

interface Props {
  bordereauId: string;
  /** when provided, uploads/removals are locked for an archived bordereau */
  status?: BordereauStatus;
}

const ACCEPTED = '.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg';
const ALLOWED_MIME = ['application/pdf', 'image/png', 'image/jpeg'];
const EMPTY_UPLOAD = (): { file: File | null; type: BordereauDocumentType; description: string } =>
  ({ file: null, type: SIGNED_COPY_DOCUMENT_TYPE, description: '' });

const formatFileSize = (bytes = 0) =>
  bytes < 1024 ? `${bytes} o` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} Ko` : `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;

export default function BordereauDocuments({ bordereauId, status }: Props) {
  const queryClient = useQueryClient();
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const canEdit = hasPermission('bordereaux:create') && status !== 'ARCHIVE';

  const [uploadModal, setUploadModal] = useState(false);
  const [uploadData, setUploadData] = useState(EMPTY_UPLOAD);
  const [errors, setErrors] = useState<string[]>([]);
  const [modalErrors, setModalErrors] = useState<string[]>([]);
  const [toDelete, setToDelete] = useState<string | null>(null);

  const { data: documents, isLoading } = useQuery({
    queryKey: ['bordereau-documents', bordereauId],
    queryFn: () => bordereauxApi.getDocuments(bordereauId),
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['bordereau-documents', bordereauId] });
    queryClient.invalidateQueries({ queryKey: ['bordereau-history', bordereauId] });
  };

  const closeUpload = () => { setUploadModal(false); setUploadData(EMPTY_UPLOAD()); setModalErrors([]); };

  const uploadMutation = useMutation({
    mutationFn: () => {
      if (!uploadData.file) throw new Error('Aucun fichier sélectionné');
      return bordereauxApi.uploadDocument(bordereauId, uploadData.file, uploadData.type, uploadData.description.trim() || undefined);
    },
    onSuccess: () => { refresh(); closeUpload(); },
    onError: async (err) => setModalErrors(await toErrorMessages(err, "Le document n'a pas pu être ajouté.")),
  });

  const deleteMutation = useMutation({
    mutationFn: (linkId: string) => bordereauxApi.deleteDocument(bordereauId, linkId),
    onSuccess: () => { setToDelete(null); refresh(); },
    onError: async (err) => { setToDelete(null); setErrors(await toErrorMessages(err, 'Suppression impossible.')); },
  });

  const downloadMutation = useMutation({
    mutationFn: async ({ documentId, name }: { documentId: string; name: string }) => {
      const blob = await gedApi.downloadDocument(documentId);
      saveBlob(blob, name);
    },
    onMutate: () => setErrors([]),
    onError: async (err) => setErrors(await toErrorMessages(err, 'Impossible de télécharger le document.')),
  });

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setModalErrors([]);
    if (!file) { setUploadData({ ...uploadData, file: null }); return; }
    if (!ALLOWED_MIME.includes(file.type) && !/\.(pdf|png|jpe?g)$/i.test(file.name)) {
      setModalErrors(['Format non supporté : PDF, PNG ou JPEG uniquement.']);
      e.target.value = '';
      return;
    }
    if (file.size === 0) { setModalErrors(['Le fichier est vide.']); e.target.value = ''; return; }
    if (file.size > MAX_UPLOAD_BYTES) { setModalErrors(['Le fichier ne doit pas dépasser 10 Mo.']); e.target.value = ''; return; }
    setUploadData({ ...uploadData, file });
  };

  const rows = documents?.data ?? [];
  const hasSignedCopy = rows.some((link) => link.document.documentType === SIGNED_COPY_DOCUMENT_TYPE);

  if (isLoading) {
    return <Card className="p-8 text-center"><div className="mx-auto h-8 w-8 animate-spin rounded-full border-b-2 border-primary" /><p className="mt-4 text-muted-foreground">Chargement…</p></Card>;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">Documents attachés</h3>
        {canEdit && <Button onClick={() => setUploadModal(true)} className="gap-2"><Upload size={18} /> Ajouter un document</Button>}
      </div>
      <p className={`text-sm ${hasSignedCopy ? 'text-success' : 'text-warning'}`}>
        {hasSignedCopy
          ? 'Bordereau contresigné présent dans la GED.'
          : "Le bordereau contresigné est requis avant l'archivage. Ajoutez-le avec le type « Bordereau contresigné »."}
      </p>

      <BordereauErrorBanner errors={errors} onDismiss={() => setErrors([])} />

      {rows.length > 0 ? (
        <div className="grid gap-3">
          {rows.map((link) => {
            const system = link.document.documentType === ISSUED_DOCUMENT_TYPE;
            const name = link.document.originalName ?? link.document.nom;
            return (
              <Card key={link.id} className="p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="rounded-full bg-primary/15 p-2">{system ? <Lock className="text-primary" size={24} /> : <FileText className="text-primary" size={24} />}</div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{name}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                        <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-foreground">{documentTypeLabel(link.document.documentType)}</span>
                        <span>•</span><span>{formatFileSize(link.document.sizeBytes)}</span>
                        <span>•</span><span>{formatDateFr(link.document.createdAt)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="ghost" title="Télécharger" aria-label={`Télécharger ${name}`} disabled={downloadMutation.isPending}
                      onClick={() => downloadMutation.mutate({ documentId: link.document.id, name })}>
                      <Download size={16} className="text-primary" />
                    </Button>
                    {canEdit && !system && (
                      <Button size="sm" variant="ghost" title="Retirer" aria-label={`Retirer ${name}`} onClick={() => setToDelete(link.id)}>
                        <Trash2 size={16} className="text-destructive" />
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card className="p-12 text-center">
          <FileText className="mx-auto mb-4 text-muted-foreground" size={48} />
          <p className="text-muted-foreground">Aucun document attaché</p>
          {canEdit && <Button onClick={() => setUploadModal(true)} variant="outline" className="mt-4 gap-2"><Upload size={18} /> Ajouter le premier document</Button>}
        </Card>
      )}

      <ConfirmDialog
        open={toDelete !== null}
        title="Retirer ce document ?"
        message="Le document sera retiré de ce bordereau."
        confirmLabel="Retirer"
        onConfirm={() => toDelete && deleteMutation.mutate(toDelete)}
        onCancel={() => setToDelete(null)}
      />

      {uploadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Ajouter un document">
          <Card className="w-full max-w-lg">
            <div className="p-6">
              <h3 className="mb-4 text-xl font-semibold">Ajouter un document</h3>
              <form onSubmit={(e) => { e.preventDefault(); if (uploadData.file) uploadMutation.mutate(); }} className="space-y-4">
                <div>
                  <label className="mb-2 block text-sm font-medium">Fichier <span className="text-destructive">*</span></label>
                  <input type="file" onChange={handleFileSelect} accept={ACCEPTED} required className="w-full rounded-2xl border border-border bg-background px-3 py-2" />
                  <p className="mt-1 text-xs text-muted-foreground">Formats acceptés : PDF, PNG, JPEG (10 Mo maximum).</p>
                  {uploadData.file && <p className="mt-2 text-sm text-success">✓ {uploadData.file.name} ({formatFileSize(uploadData.file.size)})</p>}
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">Type de document <span className="text-destructive">*</span></label>
                  <select value={uploadData.type} onChange={(e) => setUploadData({ ...uploadData, type: e.target.value as BordereauDocumentType })} className="w-full rounded-2xl border border-border bg-background px-3 py-2" required>
                    {DOCUMENT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium">Description</label>
                  <textarea value={uploadData.description} maxLength={500} onChange={(e) => setUploadData({ ...uploadData, description: e.target.value })} className="w-full rounded-2xl border border-border bg-background px-3 py-2" rows={3} />
                </div>
                <BordereauErrorBanner errors={modalErrors} />
                <div className="flex gap-3 border-t pt-4">
                  <Button type="submit" className="flex-1" disabled={uploadMutation.isPending || !uploadData.file}>
                    {uploadMutation.isPending ? 'Envoi en cours…' : 'Ajouter'}
                  </Button>
                  <Button type="button" variant="outline" onClick={closeUpload} disabled={uploadMutation.isPending}>Annuler</Button>
                </div>
              </form>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
