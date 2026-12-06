import { useState } from 'react';
import { X } from 'lucide-react';
import { CoCourtierContact } from '../../types/co-courtier.types';

export interface ContactFormData {
  nom: string;
  prenom?: string;
  poste?: string;
  telephoneFixe?: string;
  telephoneMobile?: string;
  email?: string;
}

interface Props {
  contact: CoCourtierContact | null;
  onSave: (data: ContactFormData) => void;
  onClose: () => void;
  isSaving?: boolean;
}

export default function CoCourtierContactModal({ contact, onSave, onClose, isSaving }: Props) {
  const [form, setForm] = useState<ContactFormData>({
    nom: contact?.nom || '',
    prenom: contact?.prenom || '',
    poste: contact?.poste || '',
    telephoneFixe: contact?.telephoneFixe || '',
    telephoneMobile: contact?.telephoneMobile || '',
    email: contact?.email || '',
  });
  const [error, setError] = useState('');

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nom.trim()) {
      setError('Le nom est obligatoire.');
      return;
    }
    setError('');
    onSave(form);
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-card rounded-[var(--radius)] border border-border w-full max-w-md overflow-hidden">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <h2 className="text-[16px] font-semibold text-foreground">
            {contact ? 'Modifier le contact' : 'Nouveau contact'}
          </h2>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-muted text-muted-foreground hover:text-foreground transition-colors">
            <X size={18} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-6">
          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-2xl text-[12px] text-red-700">
              {error}
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-[12px] font-medium text-gray-700 mb-1.5">
                Nom <span className="text-red-500">*</span>
              </label>
              <input
                name="nom"
                value={form.nom}
                onChange={handleChange}
                required
                className="w-full px-3 py-2 border border-gray-200 rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-gray-700 mb-1.5">Prénom</label>
              <input
                name="prenom"
                value={form.prenom}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-gray-200 rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-[12px] font-medium text-gray-700 mb-1.5">Poste / Fonction</label>
              <input
                name="poste"
                value={form.poste}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-gray-200 rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-gray-700 mb-1.5">Téléphone fixe</label>
              <input
                name="telephoneFixe"
                value={form.telephoneFixe}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-gray-200 rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-gray-700 mb-1.5">Mobile</label>
              <input
                name="telephoneMobile"
                value={form.telephoneMobile}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-gray-200 rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-[12px] font-medium text-gray-700 mb-1.5">Email</label>
              <input
                type="email"
                name="email"
                value={form.email}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-gray-200 rounded-2xl text-[13px] focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
            </div>
          </div>
          <div className="flex items-center justify-end gap-3 mt-6 pt-6 border-t border-gray-100">
            <button type="button" onClick={onClose} className="px-4 py-2 text-[13px] font-medium text-gray-700 hover:bg-gray-100 rounded-full transition-colors">
              Annuler
            </button>
            <button type="submit" disabled={isSaving} className="px-4 py-2 text-[13px] font-medium bg-blue-600 text-white rounded-full hover:bg-blue-700 transition-colors disabled:opacity-50">
              {isSaving ? 'Enregistrement...' : 'Enregistrer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}