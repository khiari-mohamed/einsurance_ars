import { useState, useEffect, useRef } from 'react';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Edit2, Trash2, Plus, Mail, Phone, Building2, CreditCard, FileText,
  FileCheck, Shield, Globe, Paperclip, Folder, Sliders, Eye, Download, X,
  ChevronLeft, ChevronRight, File as FileIcon,
} from 'lucide-react';
import { gedApi } from '../../api/ged.api';
import { cedantesApi, conventionsApi } from '../../api/master-data.api';
import { affairesApi } from '../../api/affaires.api';
import {
  CedanteContact, CedanteBankAccount,
  CreateCedanteContactDto, CreateCedanteBankAccountDto,
} from '../../types/cedante.types';
import { Convention } from '../../types/convention.types';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import CedanteContactModal from './CedanteContactModal';
import CedanteBankAccountModal from './CedanteBankAccountModal';
import CedanteConventionModal from './CedanteConventionModal';
import CedanteFreeFieldsModal from './CedanteFreeFieldsModal';

// FIX: this type + useState was used all over the component (handleDeactivate,
// handleDeleteContact, handleOverrideCode, and the final <ConfirmDialog> render)
// but was NEVER DECLARED — every one of those handlers threw a ReferenceError at
// runtime the moment it was called, and the ConfirmDialog itself couldn't render.
// This was the single blocking bug in the file.
interface ConfirmState {
  type: 'deactivate' | 'delete-contact' | 'delete-bank-account' | 'deactivate-convention' | 'override-code' | null;
  message?: string;
  onConfirm?: () => void;
}

export default function CedanteDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [isContactModalOpen, setIsContactModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<CedanteContact | null>(null);
  const [isBankModalOpen, setIsBankModalOpen] = useState(false);
  const [editingBank, setEditingBank] = useState<CedanteBankAccount | null>(null);
  const [isConventionModalOpen, setIsConventionModalOpen] = useState(false);
  const [isFreeFieldsModalOpen, setIsFreeFieldsModalOpen] = useState(false);
  const [isOverrideModalOpen, setIsOverrideModalOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [confirmState, setConfirmState] = useState<ConfirmState>({ type: null });
  const [viewerDoc, setViewerDoc] = useState<{ id: string; name: string; mimeType?: string } | null>(null);

  const { data: cedante, isLoading } = useQuery({
    queryKey: ['cedantes', id],
    queryFn: async () => {
      const { data } = await cedantesApi.getOne(id!);
      return data;
    },
    enabled: !!id,
  });

  const { data: contracts = [] } = useQuery({
    queryKey: ['cedantes', id, 'contracts'],
    queryFn: async () => {
      const { data } = await affairesApi.getAll({ cedanteId: id, limit: 100 });
      return data.data || data;
    },
    enabled: !!id,
  });

  // FIX (new): Onglet 3 — Conventions (CDC §5.7: "Pièce jointe GED (convention
  // signée obligatoire), Date de signature, Date d'effet, Notes") was entirely
  // absent from the UI even though ConventionsController/Service fully support
  // it. listForPartner() only returns isActive: true conventions (backend-side
  // filter), matching the historized-conventions decision from §5.6.2.
  const { data: conventions = [] } = useQuery({
    queryKey: ['cedantes', id, 'conventions'],
    queryFn: async () => {
      const { data } = await conventionsApi.listForPartner('CEDANTE', id!);
      return data;
    },
    enabled: !!id,
  });

  const deleteMutation = useMutation({
    mutationFn: () => cedantesApi.delete(id!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cedantes'] });
      navigate('/cedantes');
    },
  });

  // FIX: was cedantesApi.deleteContact(id, contactId) — that route doesn't exist
  // on the backend (see master-data.api.ts). The only real way to remove a contact
  // is to submit the full contacts array minus this one via update().
  const deleteContactMutation = useMutation({
    mutationFn: (contactId: string) => {
      const remaining: CreateCedanteContactDto[] = (cedante?.contacts || [])
        .filter((c) => c.id !== contactId)
        .map((c) => ({
          nom: c.nom,
          prenom: c.prenom,
          poste: c.poste,
          telephoneFixe: c.telephoneFixe,
          telephoneMobile: c.telephoneMobile,
          email: c.email,
        }));
      return cedantesApi.update(id!, { contacts: remaining });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cedantes', id] });
    },
  });

  // FIX (new): bank account deletion — same full-array-replace pattern, previously
  // impossible entirely since no delete path existed for bank accounts at all.
  const deleteBankAccountMutation = useMutation({
    mutationFn: (bankId: string) => {
      const remaining: CreateCedanteBankAccountDto[] = (cedante?.bankAccounts || [])
        .filter((b) => b.id !== bankId)
        .map((b) => ({
          banque: b.banque,
          agence: b.agence,
          rib: b.rib,
          iban: b.iban,
          swift: b.swift,
          currency: b.currency,
          isDefault: b.isDefault,
        }));
      return cedantesApi.update(id!, { bankAccounts: remaining });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cedantes', id] });
    },
  });

  // FIX (new): conventions have their own dedicated soft-delete route
  // (DELETE /master-data/conventions/:id, sets isActive: false) — unlike
  // contacts/bank accounts, this one actually exists on the backend.
  const deactivateConventionMutation = useMutation({
    mutationFn: (conventionId: string) => conventionsApi.deactivate(conventionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cedantes', id, 'conventions'] });
    },
  });

  const overrideCodeMutation = useMutation({
    mutationFn: (code: string) => cedantesApi.overrideCode(id!, code),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cedantes', id] });
      setIsOverrideModalOpen(false);
      setNewCode('');
    },
  });

  // FIX: relabeled "Supprimer" -> "Désactiver" — this is a soft deactivation
  // (isActive: false, guarded by active-affaire checks server-side), same as the list
  // page fix. Copy now matches what actually happens.
  const handleDeactivate = () => {
    setConfirmState({
      type: 'deactivate',
      message: 'Désactiver cette compagnie d\'assurances ? Elle restera visible dans l\'historique mais ne sera plus sélectionnable pour de nouvelles affaires.',
      onConfirm: () => {
        deleteMutation.mutate();
        setConfirmState({ type: null });
      },
    });
  };

  const handleDeleteContact = (contactId: string) => {
    setConfirmState({
      type: 'delete-contact',
      message: 'Êtes-vous sûr de vouloir supprimer ce contact ?',
      onConfirm: () => {
        deleteContactMutation.mutate(contactId);
        setConfirmState({ type: null });
      },
    });
  };

  const handleDeleteBankAccount = (bankId: string) => {
    setConfirmState({
      type: 'delete-bank-account',
      message: 'Êtes-vous sûr de vouloir supprimer ce compte bancaire ?',
      onConfirm: () => {
        deleteBankAccountMutation.mutate(bankId);
        setConfirmState({ type: null });
      },
    });
  };

  const handleDeactivateConvention = (conventionId: string) => {
    setConfirmState({
      type: 'deactivate-convention',
      message: 'Désactiver cette convention ? Elle ne sera plus affichée dans la liste active mais restera conservée (durée légale de conservation).',
      onConfirm: () => {
        deactivateConventionMutation.mutate(conventionId);
        setConfirmState({ type: null });
      },
    });
  };

  const handleOverrideCode = () => {
    if (!newCode.match(/^CAS-[0-9]{4}$/)) {
      alert('Le code doit être au format CAS-XXXX (ex: CAS-0042)');
      return;
    }
    setConfirmState({
      type: 'override-code',
      message: `Confirmer le changement de code vers ${newCode} ?`,
      onConfirm: () => {
        overrideCodeMutation.mutate(newCode);
        setConfirmState({ type: null });
      },
    });
  };

  if (isLoading) {
    return (
      <div className="p-6 flex items-center justify-center min-h-[400px]">
        <div className="text-muted-foreground">Chargement...</div>
      </div>
    );
  }

  if (!cedante) {
    return (
      <div className="p-6 text-center text-muted-foreground">
        Compagnie d'assurances non trouvée
      </div>
    );
  }

  const isAdmin = true; // TODO: Get from user context — see usePermissions.ts review

  return (
    <div className="p-4 lg:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
        <div className="flex items-center gap-4">
          <button
            onClick={() => navigate('/cedantes')}
            className="p-2 rounded-full hover:bg-secondary/60 text-muted-foreground transition-colors"
          >
            <ArrowLeft size={20} />
          </button>
          <div>
            <h1 className="font-display text-[24px] font-bold text-foreground">{cedante.raisonSociale}</h1>
            <div className="flex items-center gap-3 mt-1">
              <p className="text-[13px] text-muted-foreground">Code: {cedante.code}</p>
              {cedante.oldCode && (
                <p className="text-[11px] text-muted-foreground/70">Ancien code: {cedante.oldCode}</p>
              )}
              {cedante.codeModifiedAt && (
                <p className="text-[11px] text-muted-foreground/70">
                  Modifié le {new Date(cedante.codeModifiedAt).toLocaleDateString()}
                </p>
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {isAdmin && (
            <button
              onClick={() => setIsOverrideModalOpen(true)}
              className="flex items-center gap-2 px-4 py-2 text-[13px] font-medium text-warning hover:bg-warning/10 rounded-full transition-colors"
            >
              <Edit2 size={16} />
              Modifier le code
            </button>
          )}
          {cedante.isActive !== false && (
            <button
              onClick={handleDeactivate}
              className="flex items-center gap-2 px-4 py-2 text-[13px] font-medium text-destructive hover:bg-destructive/10 rounded-full transition-colors"
            >
              <Trash2 size={16} />
              Désactiver
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column */}
        <div className="lg:col-span-2 space-y-6">
          {/* Onglet 1: Informations Générales */}
          <div className="rounded-3xl border border-border bg-card shadow-card p-6">
            <h2 className="font-display text-[16px] font-bold text-foreground mb-4 flex items-center gap-2">
              <Building2 size={18} />
              Informations générales
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <InfoField label="Raison Sociale" value={cedante.raisonSociale} />
              <InfoField label="Code" value={cedante.code} />
              <InfoField label="Compte Comptable" value={cedante.compteComptable} />
              <InfoField label="Forme Juridique" value={cedante.formeJuridique} />
              <InfoField label="Identifiant Unique" value={cedante.identifiantUnique || 'À renseigner'} />
              <InfoField
                label="Résident"
                value={cedante.resident ? 'Oui (Tunisien)' : 'Non (Étranger)'}
                icon={cedante.resident ? <Shield size={14} /> : <Globe size={14} />}
              />
              <InfoField label="RNE (legacy)" value={cedante.rne || '-'} />
              <InfoField label="Pays" value={cedante.pays || '-'} />
              <InfoField label="Adresse" value={cedante.adresse || '-'} className="md:col-span-2" />
              <InfoField label="Capital" value={cedante.capital ? `${cedante.capital} TND` : '-'} />
            </div>
          </div>

          {/* Contacts */}
          <div className="rounded-3xl border border-border bg-card shadow-card p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[16px] font-bold text-foreground flex items-center gap-2">
                <Phone size={18} />
                Contacts
              </h2>
              <button
                onClick={() => {
                  setEditingContact(null);
                  setIsContactModalOpen(true);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium text-primary hover:bg-primary/10 rounded-full transition-colors"
              >
                <Plus size={16} />
                Ajouter
              </button>
            </div>
            {cedante.contacts && cedante.contacts.length > 0 ? (
              <div className="space-y-3">
                {cedante.contacts.map((contact: CedanteContact) => (
                  <div key={contact.id} className="p-3 border border-border rounded-2xl hover:bg-secondary/40 transition-colors">
                    <div className="flex items-start justify-between mb-2">
                      <div>
                        <p className="text-[13px] font-medium text-foreground">
                          {contact.prenom} {contact.nom}
                        </p>
                        {contact.poste && (
                          <p className="text-[11px] text-muted-foreground">{contact.poste}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => {
                            setEditingContact(contact);
                            setIsContactModalOpen(true);
                          }}
                          className="p-1 rounded-full hover:bg-primary/10 text-primary"
                        >
                          <Edit2 size={14} />
                        </button>
                        <button
                          onClick={() => handleDeleteContact(contact.id)}
                          className="p-1 rounded-full hover:bg-destructive/10 text-destructive"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                    {contact.email && (
                      <p className="text-[12px] text-muted-foreground flex items-center gap-1 mb-1">
                        <Mail size={12} />
                        {contact.email}
                      </p>
                    )}
                    {contact.telephoneFixe && (
                      <p className="text-[12px] text-muted-foreground flex items-center gap-1">
                        <Phone size={12} />
                        {contact.telephoneFixe} <span className="text-muted-foreground/70">(fixe)</span>
                      </p>
                    )}
                    {contact.telephoneMobile && (
                      <p className="text-[12px] text-muted-foreground flex items-center gap-1">
                        <Phone size={12} />
                        {contact.telephoneMobile} <span className="text-muted-foreground/70">(mobile)</span>
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-muted-foreground text-center py-4">Aucun contact</p>
            )}
          </div>

          {/* Bank Accounts */}
          <div className="rounded-3xl border border-border bg-card shadow-card p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[16px] font-bold text-foreground flex items-center gap-2">
                <CreditCard size={18} />
                Coordonnées bancaires
              </h2>
              {/* FIX: was permanently disabled ("bientôt") — CedanteBankAccountModal
                  now exists and follows the same update()-based pattern as contacts. */}
              <button
                onClick={() => {
                  setEditingBank(null);
                  setIsBankModalOpen(true);
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium text-primary hover:bg-primary/10 rounded-full transition-colors"
              >
                <Plus size={16} />
                Ajouter
              </button>
            </div>
            {cedante.bankAccounts && cedante.bankAccounts.length > 0 ? (
              <div className="space-y-3">
                {cedante.bankAccounts.map((bank: CedanteBankAccount) => (
                  <div key={bank.id} className="p-3 border border-border rounded-2xl hover:bg-secondary/40 transition-colors">
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <p className="text-[13px] font-medium text-foreground">
                          {bank.banque}
                          {bank.isDefault && (
                            <span className="ml-2 text-[10px] px-2 py-0.5 bg-success/15 text-success border border-success/25 rounded-full">
                              Principal
                            </span>
                          )}
                        </p>
                        <div className="grid grid-cols-2 gap-x-4 gap-y-1 mt-1">
                          <p className="text-[12px] text-muted-foreground">RIB: {bank.rib}</p>
                          <p className="text-[12px] text-muted-foreground">Devise: {bank.currency}</p>
                          {bank.iban && (
                            <p className="text-[12px] text-muted-foreground col-span-2">IBAN: {bank.iban}</p>
                          )}
                          {bank.swift && (
                            <p className="text-[12px] text-muted-foreground col-span-2">SWIFT: {bank.swift}</p>
                          )}
                          {bank.agence && (
                            <p className="text-[12px] text-muted-foreground col-span-2">Agence: {bank.agence}</p>
                          )}
                        </div>
                      </div>
                      {/* FIX: edit/delete were both dead (edit disabled with no
                          modal, delete never existed) — both now wired. */}
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => {
                            setEditingBank(bank);
                            setIsBankModalOpen(true);
                          }}
                          className="p-1 rounded-full hover:bg-primary/10 text-primary"
                        >
                          <Edit2 size={14} />
                        </button>
                        <button
                          onClick={() => handleDeleteBankAccount(bank.id)}
                          className="p-1 rounded-full hover:bg-destructive/10 text-destructive"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-muted-foreground text-center py-4">Aucun compte bancaire</p>
            )}
          </div>

          {/* FIX (new): Onglet 3 — Conventions. Was completely absent from the UI
              even though ConventionsController/Service fully support it (see
              master-data.api.ts conventionsApi). */}
          <div className="rounded-3xl border border-border bg-card shadow-card p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[16px] font-bold text-foreground flex items-center gap-2">
                <Paperclip size={18} />
                Conventions
              </h2>
              <button
                onClick={() => setIsConventionModalOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium text-primary hover:bg-primary/10 rounded-full transition-colors"
              >
                <Plus size={16} />
                Ajouter
              </button>
            </div>
            {conventions.length > 0 ? (
              <div className="space-y-3">
                {conventions.map((convention: Convention) => (
                  <div key={convention.id} className="p-3 border border-border rounded-2xl hover:bg-secondary/40 transition-colors">
                    <div className="flex items-start justify-between">
                      <div className="flex-1 min-w-0">
                        <p className="text-[13px] font-medium text-foreground flex items-center gap-1.5 truncate">
                          <FileText size={14} className="shrink-0 text-muted-foreground" />
                          {convention.document?.originalName || convention.document?.nom || 'Document sans nom'}
                        </p>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1.5">
                          {convention.dateSignature && (
                            <span className="text-[11px] text-muted-foreground">
                              Signée le {new Date(convention.dateSignature).toLocaleDateString()}
                            </span>
                          )}
                          {convention.dateEffet && (
                            <span className="text-[11px] text-muted-foreground">
                              Effet le {new Date(convention.dateEffet).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                        {convention.notes && (
                          <p className="text-[12px] text-muted-foreground mt-1.5 whitespace-pre-wrap">{convention.notes}</p>
                        )}
                      </div>
                      {/* NOTE: no download link — Document.filePath is a server-side
                          path/key, not a public URL, and no document-download route
                          was provided in this review. Add one here once that route
                          is confirmed. */}
                      <button
                        onClick={() => handleDeactivateConvention(convention.id)}
                        className="p-1.5 rounded-full hover:bg-destructive/10 text-destructive shrink-0 ml-2"
                        title="Désactiver cette convention"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-muted-foreground text-center py-4">Aucune convention</p>
            )}
          </div>

          <GedDocumentsSection
            documents={cedante.documents ?? []}
            onView={(doc) => setViewerDoc(doc)}
          />

          {/* FIX: Onglet 5 — Champs libres was read-only (no way to add/edit a
              field, and the section only rendered at all if freeFields already had
              entries). Now a dedicated, always-visible card with an edit modal —
              matches CDC §5.7 "Champs libres configurables". */}
          <div className="rounded-3xl border border-border bg-card shadow-card p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[16px] font-bold text-foreground flex items-center gap-2">
                <Sliders size={18} />
                Champs libres
              </h2>
              <button
                onClick={() => setIsFreeFieldsModalOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium text-primary hover:bg-primary/10 rounded-full transition-colors"
              >
                <Edit2 size={14} />
                Modifier
              </button>
            </div>
            {cedante.freeFields && Object.keys(cedante.freeFields).length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {Object.entries(cedante.freeFields).map(([key, value]) => (
                  <InfoField key={key} label={key} value={String(value)} />
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-muted-foreground text-center py-4">Aucun champ libre défini</p>
            )}
          </div>
        </div>

        {/* Right Column */}
        <div className="space-y-6">
          {/* Status Card */}
          <div className="rounded-3xl border border-border bg-card shadow-card p-6">
            <h2 className="font-display text-[16px] font-bold text-foreground mb-4">Statut</h2>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[13px] text-muted-foreground">Actif</span>
                <span className={`px-2.5 py-1 text-[11px] font-medium rounded-full border ${cedante.isActive ? 'bg-success/15 text-success border-success/25' : 'bg-destructive/15 text-destructive border-destructive/25'}`}>
                  {cedante.isActive ? 'Oui' : 'Non'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[13px] text-muted-foreground">Compte verrouillé</span>
                <span className={`px-2.5 py-1 text-[11px] font-medium rounded-full border ${cedante.isAccountLocked ? 'bg-muted text-muted-foreground border-border' : 'bg-warning/15 text-warning border-warning/25'}`}>
                  {cedante.isAccountLocked ? 'Verrouillé' : 'Déverrouillé'}
                </span>
              </div>
              {cedante.codeModifiedBy && (
                <div className="flex items-center justify-between">
                  <span className="text-[13px] text-muted-foreground">Code modifié par</span>
                  <span className="text-[13px] text-foreground">{cedante.codeModifiedBy}</span>
                </div>
              )}
            </div>
          </div>

          {/* Contrats */}
          <div className="rounded-3xl border border-border bg-card shadow-card p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[16px] font-bold text-foreground flex items-center gap-2">
                <FileCheck size={18} />
                Contrats
              </h2>
            </div>
            {contracts.length > 0 ? (
              <div className="space-y-2">
                {contracts.map((contract: any) => (
                  <div
                    key={contract.id}
                    onClick={() => navigate(`/affaires/${contract.id}`)}
                    className="p-3 border border-border rounded-2xl hover:bg-secondary/40 transition-colors cursor-pointer"
                  >
                    <p className="text-[13px] font-medium text-foreground">{contract.numeroPolice || contract.reference}</p>
                    <p className="text-[11px] text-muted-foreground">{contract.type}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-muted-foreground text-center py-4">Aucun contrat</p>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmState.type !== null}
        title={
          confirmState.type === 'deactivate'
            ? 'Désactivation'
            : confirmState.type === 'delete-contact'
            ? 'Suppression du contact'
            : confirmState.type === 'delete-bank-account'
            ? 'Suppression du compte bancaire'
            : confirmState.type === 'deactivate-convention'
            ? 'Désactivation de la convention'
            : confirmState.type === 'override-code'
            ? 'Modification du code'
            : 'Confirmation'
        }
        message={confirmState.message || ''}
        confirmLabel="Confirmer"
        confirmVariant="danger"
        onConfirm={() => confirmState.onConfirm?.()}
        onCancel={() => setConfirmState({ type: null })}
      />

      {/* Contact Modal */}
      {isContactModalOpen && (
        <CedanteContactModal
          cedanteId={id!}
          existingContacts={cedante.contacts || []}
          contact={editingContact}
          onClose={() => {
            setIsContactModalOpen(false);
            setEditingContact(null);
          }}
        />
      )}

      {/* Bank Account Modal */}
      {isBankModalOpen && (
        <CedanteBankAccountModal
          cedanteId={id!}
          existingBankAccounts={cedante.bankAccounts || []}
          bankAccount={editingBank}
          onClose={() => {
            setIsBankModalOpen(false);
            setEditingBank(null);
          }}
        />
      )}

      {/* Convention Modal */}
      {isConventionModalOpen && (
        <CedanteConventionModal
          cedanteId={id!}
          onClose={() => setIsConventionModalOpen(false)}
        />
      )}

      {/* Free Fields Modal */}
      {isFreeFieldsModalOpen && (
        <CedanteFreeFieldsModal
          cedanteId={id!}
          freeFields={cedante.freeFields}
          onClose={() => setIsFreeFieldsModalOpen(false)}
        />
      )}

      {viewerDoc && (
        <GedDocumentViewer
          docId={viewerDoc.id}
          docName={viewerDoc.name}
          mimeType={viewerDoc.mimeType}
          onClose={() => setViewerDoc(null)}
        />
      )}

      {/* Override Code Modal */}
      {isOverrideModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="rounded-3xl border border-border bg-card shadow-pop w-full max-w-md">
            <div className="p-6 border-b border-border">
              <h2 className="font-display text-[18px] font-bold text-foreground">Modifier le code</h2>
              <p className="text-[13px] text-muted-foreground mt-1">Format: CAS-XXXX (ex: CAS-0042)</p>
            </div>
            <div className="p-6">
              <label className="block text-[12px] font-medium text-muted-foreground mb-1.5">Nouveau code</label>
              <input
                type="text"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                placeholder="CAS-0001"
                className="w-full px-3 py-2 border border-border bg-secondary text-foreground rounded-2xl text-[13px] outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
              />
              <p className="text-[11px] text-warning mt-2">
                ⚠️ Cette action est irréversible et sera enregistrée dans l'historique d'audit.
              </p>
            </div>
            <div className="flex items-center justify-end gap-3 p-6 border-t border-border">
              <button
                onClick={() => {
                  setIsOverrideModalOpen(false);
                  setNewCode('');
                }}
                className="px-4 py-2 text-[13px] font-medium text-muted-foreground hover:bg-secondary/60 rounded-full transition-colors"
              >
                Annuler
              </button>
              <button
                onClick={handleOverrideCode}
                disabled={overrideCodeMutation.isPending}
                className="px-4 py-2 text-[13px] font-medium bg-warning text-warning-foreground rounded-full hover:bg-warning/90 transition-colors disabled:opacity-50"
              >
                {overrideCodeMutation.isPending ? 'Modification...' : 'Confirmer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface InfoFieldProps {
  label: string;
  value?: string;
  icon?: React.ReactNode;
  className?: string;
}

function InfoField({ label, value, icon, className = '' }: InfoFieldProps) {
  return (
    <div className={className}>
      <p className="text-[11px] text-muted-foreground uppercase font-medium mb-1">{label}</p>
      <p className="text-[13px] text-foreground flex items-center gap-1.5">
        {icon}
        {value || '-'}
      </p>
    </div>
  );
}

// ─── GED Documents Section ───────────────────────────────────────────────────

const GED_PAGE_SIZE = 5;

interface GedDocumentsSectionProps {
  documents: Array<{
    id: string;
    document?: {
      id: string;
      nom: string;
      originalName?: string | null;
      mimeType?: string | null;
      documentType?: string | null;
    };
    createdAt: string;
  }>;
  onView: (doc: { id: string; name: string; mimeType?: string }) => void;
}

function GedDocumentsSection({ documents, onView }: GedDocumentsSectionProps) {
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(documents.length / GED_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = documents.slice((safePage - 1) * GED_PAGE_SIZE, safePage * GED_PAGE_SIZE);

  const handleDownload = async (docId: string, name: string) => {
    try {
      const blob = await gedApi.downloadDocument(docId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      alert('Erreur lors du téléchargement');
    }
  };

  return (
    <div className="rounded-3xl border border-border bg-card shadow-card p-6">
      <h2 className="font-display text-[16px] font-bold text-foreground mb-4 flex items-center gap-2">
        <Folder size={18} />
        Documents (GED)
      </h2>
      {documents.length === 0 ? (
        <p className="text-[13px] text-muted-foreground text-center py-4">Aucun document</p>
      ) : (
        <>
          <div className="space-y-2">
            {paged.map((link) => {
              const doc = link.document;
              const name = doc?.originalName || doc?.nom || 'document';
              const docId = doc?.id;
              return (
                <div key={link.id} className="flex items-center justify-between p-3 border border-border rounded-2xl hover:bg-secondary/40 transition-colors">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileIcon size={14} className="text-muted-foreground/70 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[13px] text-foreground truncate">{name}</p>
                      {doc?.documentType && (
                        <p className="text-[10px] text-muted-foreground/70 uppercase">{doc.documentType}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0 ml-2">
                    <span className="text-[11px] text-muted-foreground/70 mr-2">
                      {new Date(link.createdAt).toLocaleDateString('fr-FR')}
                    </span>
                    {docId && (
                      <>
                        <button
                          onClick={() => onView({ id: docId, name, mimeType: doc?.mimeType ?? undefined })}
                          className="p-1.5 rounded-full hover:bg-primary/10 text-primary"
                          title="Voir"
                        >
                          <Eye size={14} />
                        </button>
                        <button
                          onClick={() => handleDownload(docId, name)}
                          className="p-1.5 rounded-full hover:bg-secondary/60 text-muted-foreground"
                          title="Télécharger"
                        >
                          <Download size={14} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-between mt-3 pt-3 border-t border-border">
              <p className="text-[11px] text-muted-foreground/70">Page {safePage} / {totalPages}</p>
              <div className="flex gap-1">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={safePage === 1}
                  className="p-1 rounded-full border border-border hover:bg-secondary/40 disabled:opacity-40"
                >
                  <ChevronLeft size={13} />
                </button>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={safePage === totalPages}
                  className="p-1 rounded-full border border-border hover:bg-secondary/40 disabled:opacity-40"
                >
                  <ChevronRight size={13} />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ─── GED Document Viewer Modal ────────────────────────────────────────────────

interface GedDocumentViewerProps {
  docId: string;
  docName: string;
  mimeType?: string;
  onClose: () => void;
}

function GedDocumentViewer({ docId, docName, mimeType, onClose }: GedDocumentViewerProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [wordHtml, setWordHtml] = useState<string | null>(null);
  const [excelSheets, setExcelSheets] = useState<{ name: string; html: string }[] | null>(null);
  const [activeSheet, setActiveSheet] = useState(0);
  const blobRef = useRef<string | null>(null);

  const mime = mimeType?.toLowerCase() ?? '';
  const name = docName.toLowerCase();
  const isPdf = mime.includes('pdf') || name.endsWith('.pdf');
  const isImage = mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg)$/i.test(docName);
  const isWord = mime.includes('wordprocessingml') || mime.includes('msword') || /\.docx?$/i.test(docName);
  const isExcel = mime.includes('spreadsheetml') || mime.includes('excel') || /\.xlsx?$/i.test(docName);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(false);
    setBlobUrl(null);
    setWordHtml(null);
    setExcelSheets(null);
    setActiveSheet(0);

    gedApi.downloadDocument(docId)
      .then(async (blob) => {
        if (cancelled) return;

        if (isWord) {
          const arrayBuffer = await blob.arrayBuffer();
          const result = await mammoth.convertToHtml({ arrayBuffer });
          if (!cancelled) setWordHtml(result.value);
        } else if (isExcel) {
          const arrayBuffer = await blob.arrayBuffer();
          const wb = XLSX.read(arrayBuffer, { type: 'array' });
          const sheets = wb.SheetNames.map((sheetName) => ({
            name: sheetName,
            html: XLSX.utils.sheet_to_html(wb.Sheets[sheetName]),
          }));
          if (!cancelled) setExcelSheets(sheets);
        } else {
          const url = URL.createObjectURL(blob);
          blobRef.current = url;
          if (!cancelled) setBlobUrl(url);
        }
      })
      .catch(() => { if (!cancelled) setError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });

    return () => {
      cancelled = true;
      if (blobRef.current) { URL.revokeObjectURL(blobRef.current); blobRef.current = null; }
    };
  }, [docId]);

  const handleDownload = async () => {
    try {
      const blob = await gedApi.downloadDocument(docId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = docName;
      a.click();
      URL.revokeObjectURL(url);
    } catch { /* ignore */ }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="rounded-3xl border border-border bg-card shadow-pop w-full max-w-5xl h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-border shrink-0">
          <p className="font-display text-[14px] font-bold text-foreground truncate">{docName}</p>
          <div className="flex items-center gap-2 shrink-0 ml-4">
            <button
              onClick={handleDownload}
              className="flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-muted-foreground hover:bg-secondary/60 rounded-full transition-colors"
            >
              <Download size={14} />
              Télécharger
            </button>
            <button onClick={onClose} className="p-1.5 rounded-full hover:bg-secondary/60 text-muted-foreground">
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Excel sheet tabs */}
        {excelSheets && excelSheets.length > 1 && (
          <div className="flex gap-1 px-4 pt-2 border-b border-border shrink-0 overflow-x-auto">
            {excelSheets.map((s, i) => (
              <button
                key={s.name}
                onClick={() => setActiveSheet(i)}
                className={`px-3 py-1.5 text-[12px] font-medium rounded-t-lg whitespace-nowrap transition-colors ${
                  activeSheet === i ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-secondary/60'
                }`}
              >
                {s.name}
              </button>
            ))}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-auto bg-muted/40 flex items-center justify-center p-4">
          {loading && (
            <div className="flex flex-col items-center gap-3 text-muted-foreground/70">
              <div className="w-8 h-8 border-2 border-border border-t-primary rounded-full animate-spin" />
              <p className="text-[13px]">Chargement...</p>
            </div>
          )}
          {error && (
            <div className="flex flex-col items-center gap-3">
              <FileIcon size={48} className="text-muted-foreground/50" />
              <p className="text-[13px] text-destructive">Impossible de charger le document.</p>
              <button onClick={handleDownload} className="flex items-center gap-1.5 px-4 py-2 text-[13px] font-medium text-primary-foreground bg-primary hover:bg-primary/90 rounded-full">
                <Download size={14} /> Télécharger à la place
              </button>
            </div>
          )}
          {!loading && !error && (
            <>
              {isPdf && blobUrl && (
                <iframe src={blobUrl} title={docName} className="w-full h-full rounded-2xl border border-border bg-card" />
              )}
              {isImage && blobUrl && (
                <img src={blobUrl} alt={docName} className="max-w-full max-h-full object-contain rounded-2xl" />
              )}
              {isWord && wordHtml && (
                <div className="w-full h-full overflow-auto bg-card rounded-2xl border border-border p-8">
                  <div
                    className="prose prose-sm dark:prose-invert max-w-none"
                    dangerouslySetInnerHTML={{ __html: wordHtml }}
                  />
                </div>
              )}
              {isExcel && excelSheets && (
                <div className="w-full h-full overflow-auto bg-card rounded-2xl border border-border">
                  <div
                    className="p-4 text-[12px] text-foreground [&_table]:border-collapse [&_table]:w-full [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:py-1 [&_th]:bg-secondary [&_th]:font-medium"
                    dangerouslySetInnerHTML={{ __html: excelSheets[activeSheet]?.html ?? '' }}
                  />
                </div>
              )}
              {!isPdf && !isImage && !isWord && !isExcel && (
                <div className="flex flex-col items-center gap-3">
                  <FileIcon size={48} className="text-muted-foreground/50" />
                  <p className="text-[13px] text-muted-foreground">Aperçu non disponible pour ce type de fichier.</p>
                  <button onClick={handleDownload} className="flex items-center gap-1.5 px-4 py-2 text-[13px] font-medium text-primary-foreground bg-primary hover:bg-primary/90 rounded-full">
                    <Download size={14} /> Télécharger le fichier
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}