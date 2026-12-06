import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import masterDataApi from '../../api/master-data.api';
import { AssureContact } from '../../types/assure.types';

interface ContactModalProps {
  assureId: string;
  contact: AssureContact | null;
  /** Full current contacts array from the loaded assure — needed to build the
   * replacement payload for PUT /master-data/assures/:id (the backend has no
   * individual contact sub-routes; it does a full deleteMany+create replace). */
  currentContacts: AssureContact[];
  onClose: () => void;
}

export default function ContactModal({ assureId, contact, currentContacts, onClose }: ContactModalProps) {
  const queryClient = useQueryClient();
  // FIX: this was the worst field-matching bug in the batch — the initial state
  // used `fonction`, `telephone`, `mobile`, `principal`, none of which exist on
  // AssureContact / CreateAssureContactDto. The real fields are `poste`,
  // `telephoneFixe`, `telephoneMobile`, `isDefault`. This form was submitting a
  // payload shape that didn't match its own imported type at all.
  const [formData, setFormData] = useState<Partial<AssureContact>>(
    contact || {
      nom: '',
      prenom: '',
      poste: '',
      telephoneFixe: '',
      telephoneMobile: '',
      email: '',
      isDefault: false,
    }
  );

  // FIX: errors state + submit-error display were entirely missing here, unlike
  // the other two contact modals — added for consistency, and so a 400/409 from
  // the backend doesn't fail silently.
  const [errors, setErrors] = useState<Record<string, string>>({});

  const mutation = useMutation({
    mutationFn: (data: Partial<AssureContact>) => {
      // The backend has no individual contact sub-routes — PUT /assures/:id
      // does a full deleteMany+create replace on the contacts array.
      let updatedContacts: Partial<AssureContact>[];
      if (contact) {
        // Edit: replace the matching entry, strip the id so Prisma recreates it
        updatedContacts = currentContacts.map((c) =>
          c.id === contact.id
            ? { nom: data.nom, prenom: data.prenom, poste: data.poste, telephoneFixe: data.telephoneFixe, telephoneMobile: data.telephoneMobile, email: data.email, isDefault: data.isDefault }
            : { nom: c.nom, prenom: c.prenom, poste: c.poste, telephoneFixe: c.telephoneFixe, telephoneMobile: c.telephoneMobile, email: c.email, isDefault: c.isDefault },
        );
      } else {
        // Add: append the new contact
        updatedContacts = [
          ...currentContacts.map((c) => ({ nom: c.nom, prenom: c.prenom, poste: c.poste, telephoneFixe: c.telephoneFixe, telephoneMobile: c.telephoneMobile, email: c.email, isDefault: c.isDefault })),
          { nom: data.nom, prenom: data.prenom, poste: data.poste, telephoneFixe: data.telephoneFixe, telephoneMobile: data.telephoneMobile, email: data.email, isDefault: data.isDefault },
        ];
      }
      return masterDataApi.assures.update(assureId, { contacts: updatedContacts } as any);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['assures', assureId] });
      onClose();
    },
    onError: (error: any) => {
      if (error.response?.data?.message) {
        setErrors({ submit: error.response.data.message });
      }
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    if (formData.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      setErrors({ email: "Format d'email invalide" });
      return;
    }

    mutation.mutate(formData);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value, type, checked } = e.target;
    setFormData({ ...formData, [name]: type === 'checkbox' ? checked : value });
    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: '' }));
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-card border border-border rounded-3xl shadow-[0_20px_60px_-20px_rgba(0,0,0,0.65)] w-full max-w-2xl max-h-[90vh] overflow-hidden">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <h2 className="font-display text-[18px] font-bold text-foreground">
            {contact ? 'Modifier le contact' : 'Nouveau contact'}
          </h2>
          <button
            onClick={onClose}
            className="p-2 rounded-full hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto max-h-[calc(90vh-140px)]">
          {errors.submit && (
            <div className="mb-4 p-3 bg-destructive/10 border border-destructive/20 rounded-2xl text-[13px] text-destructive">
              {errors.submit}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              {/* FIX: added fallback `|| ''` — formData.nom could be undefined on
                  first render for an edit with a partial contact, which throws an
                  uncontrolled-to-controlled input warning in React. */}
              <label className="block text-[12px] font-medium text-foreground mb-1.5">Nom *</label>
              <input
                type="text"
                name="nom"
                value={formData.nom || ''}
                onChange={handleChange}
                required
                className="w-full px-3 py-2 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-foreground mb-1.5">Prénom</label>
              <input
                type="text"
                name="prenom"
                value={formData.prenom || ''}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
            </div>

            {/* FIX: field name "fonction" -> "poste" (matches AssureContact) */}
            <div className="md:col-span-2">
              <label className="block text-[12px] font-medium text-foreground mb-1.5">Poste / Fonction</label>
              <input
                type="text"
                name="poste"
                value={formData.poste || ''}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
            </div>

            {/* FIX: field name "telephone" -> "telephoneFixe" */}
            <div>
              <label className="block text-[12px] font-medium text-foreground mb-1.5">Téléphone fixe</label>
              <input
                type="tel"
                name="telephoneFixe"
                value={formData.telephoneFixe || ''}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
            </div>

            {/* FIX: field name "mobile" -> "telephoneMobile" */}
            <div>
              <label className="block text-[12px] font-medium text-foreground mb-1.5">Mobile</label>
              <input
                type="tel"
                name="telephoneMobile"
                value={formData.telephoneMobile || ''}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-input bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-[12px] font-medium text-foreground mb-1.5">Email</label>
              <input
                type="email"
                name="email"
                value={formData.email || ''}
                onChange={handleChange}
                className={`w-full px-3 py-2 border ${errors.email ? 'border-destructive' : 'border-input'} bg-background text-foreground rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent`}
              />
              {errors.email && (
                <p className="mt-1 text-[11px] text-destructive">{errors.email}</p>
              )}
            </div>

            {/* FIX: field name "principal" -> "isDefault" (matches AssureContact).
                NOTE: kept per the same isDefault flag as the other two modals —
                needs backend confirmation, see review response. */}
            <div className="md:col-span-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  name="isDefault"
                  checked={formData.isDefault || false}
                  onChange={handleChange}
                  className="w-4 h-4 text-primary border-border rounded-md focus:ring-2 focus:ring-ring"
                />
                <span className="text-[13px] font-medium text-foreground">Contact principal</span>
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 mt-6 pt-6 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-[13px] font-medium text-foreground hover:bg-secondary rounded-full transition-colors"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="px-4 py-2 text-[13px] font-medium bg-primary text-primary-foreground rounded-full hover:bg-primary/90 transition-colors disabled:opacity-50"
            >
              {mutation.isPending ? 'Enregistrement...' : 'Enregistrer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}