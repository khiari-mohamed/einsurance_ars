import { useState, useRef, useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X, ChevronDown } from 'lucide-react';
import { cedantesApi } from '../../api/master-data.api';
import { CedanteBankAccount, CreateCedanteBankAccountDto } from '../../types/cedante.types';
import { CURRENCIES } from '../../data/currencies';

interface CedanteBankAccountModalProps {
  cedanteId: string;
  // Same reasoning as CedanteContactModal — no per-account route exists on the
  // backend (CedantesController only has GET/POST/PUT/:id/DELETE + bulk +
  // override-code). BankAccounts are replaced wholesale via update().
  existingBankAccounts: CedanteBankAccount[];
  bankAccount: CedanteBankAccount | null;
  onClose: () => void;
}

interface BankAccountFormData {
  banque: string;
  agence: string;
  rib: string;
  iban: string;
  swift: string;
  currency: string;
  isDefault: boolean;
}

function CurrencySelect({
  value,
  onChange,
  hasError,
}: {
  value: string;
  onChange: (val: string) => void;
  hasError: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  const filtered = CURRENCIES.filter(
    (c) =>
      c.code.toLowerCase().includes(search.toLowerCase()) ||
      c.name.toLowerCase().includes(search.toLowerCase())
  );

  const selected = CURRENCIES.find((c) => c.code === value);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setSearch('');
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => { setOpen((v) => !v); setSearch(''); }}
        className={`w-full flex items-center justify-between px-3 py-2 border ${
          hasError ? 'border-destructive' : 'border-border'
        } rounded-2xl text-[13px] bg-secondary outline-none transition focus:ring-2 focus:ring-primary/20 focus:border-primary`}
      >
        <span className={selected ? 'text-foreground' : 'text-muted-foreground'}>
          {selected ? `${selected.code} — ${selected.name}` : 'Sélectionner une devise...'}
        </span>
        <ChevronDown size={14} className={`text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute z-50 mt-1 w-full bg-card border border-border rounded-3xl shadow-pop overflow-hidden">
          <div className="p-2 border-b border-border">
            <input
              autoFocus
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher (code ou nom)..."
              className="w-full px-2 py-1.5 text-[12px] border border-border bg-secondary text-foreground rounded-2xl outline-none transition focus:ring-2 focus:ring-primary/20 focus:border-primary"
            />
          </div>
          <ul className="max-h-48 overflow-y-auto">
            {filtered.length === 0 ? (
              <li className="px-3 py-2 text-[12px] text-muted-foreground">Aucun résultat</li>
            ) : (
              filtered.map((c) => (
                <li
                  key={c.code}
                  onClick={() => { onChange(c.code); setOpen(false); setSearch(''); }}
                  className={`px-3 py-2 text-[12px] cursor-pointer hover:bg-primary/10 flex items-center gap-2 ${
                    c.code === value ? 'bg-primary/10 text-primary font-medium' : 'text-muted-foreground'
                  }`}
                >
                  <span className="font-mono font-semibold w-10 shrink-0">{c.code}</span>
                  <span className="text-muted-foreground">{c.name}</span>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function CedanteBankAccountModal({
  cedanteId,
  existingBankAccounts,
  bankAccount,
  onClose,
}: CedanteBankAccountModalProps) {
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState<BankAccountFormData>(() => {
    if (bankAccount) {
      return {
        banque: bankAccount.banque || '',
        agence: bankAccount.agence || '',
        rib: bankAccount.rib || '',
        iban: bankAccount.iban || '',
        swift: bankAccount.swift || '',
        currency: bankAccount.currency || '',
        isDefault: bankAccount.isDefault || false,
      };
    }
    return {
      banque: '',
      agence: '',
      rib: '',
      iban: '',
      swift: '',
      currency: '',
      isDefault: existingBankAccounts.length === 0, // first account defaults to principal
    };
  });

  const [errors, setErrors] = useState<Record<string, string>>({});

  const mutation = useMutation({
    mutationFn: (nextAccounts: CreateCedanteBankAccountDto[]) =>
      cedantesApi.update(cedanteId, { bankAccounts: nextAccounts }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cedantes', cedanteId] });
      onClose();
    },
    onError: (error: any) => {
      setErrors({ submit: error.response?.data?.message || "Erreur lors de l'enregistrement du compte bancaire." });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    if (!formData.banque.trim()) {
      setErrors({ banque: 'La banque est obligatoire' });
      return;
    }
    if (!formData.rib.trim()) {
      setErrors({ rib: 'Le RIB est obligatoire' });
      return;
    }
    if (!formData.currency) {
      setErrors({ currency: 'La devise est obligatoire' });
      return;
    }

    const toDto = (b: CedanteBankAccount): CreateCedanteBankAccountDto => ({
      banque: b.banque,
      agence: b.agence,
      rib: b.rib,
      iban: b.iban,
      swift: b.swift,
      currency: b.currency,
      isDefault: b.isDefault,
    });

    // If this account is being marked as principal, un-mark every other one —
    // mirrors the intent of BankAccount.isDefault (one default per entity).
    const editedDto: CreateCedanteBankAccountDto = { ...formData };

    let nextAccounts: CreateCedanteBankAccountDto[];
    if (bankAccount) {
      nextAccounts = existingBankAccounts.map((b) => {
        if (b.id === bankAccount.id) return editedDto;
        const dto = toDto(b);
        return editedDto.isDefault ? { ...dto, isDefault: false } : dto;
      });
    } else {
      const rest = existingBankAccounts.map((b) => {
        const dto = toDto(b);
        return editedDto.isDefault ? { ...dto, isDefault: false } : dto;
      });
      nextAccounts = [...rest, editedDto];
    }

    mutation.mutate(nextAccounts);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    if (type === 'checkbox') {
      const checked = (e.target as HTMLInputElement).checked;
      setFormData((prev) => ({ ...prev, [name]: checked }));
    } else {
      setFormData((prev) => ({ ...prev, [name]: value }));
    }
    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: '' }));
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="rounded-3xl border border-border bg-card shadow-pop w-full max-w-2xl max-h-[90vh] overflow-hidden">
        <div className="flex items-center justify-between p-6 border-b border-border">
          <h2 className="font-display text-[18px] font-bold text-foreground">
            {bankAccount ? 'Modifier le compte bancaire' : 'Nouveau compte bancaire'}
          </h2>
          <button
            onClick={onClose}
            className="p-2 rounded-full hover:bg-secondary/60 text-muted-foreground hover:text-foreground transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto max-h-[calc(90vh-140px)]">
          {errors.submit && (
            <div className="mb-4 p-3 bg-destructive/10 border border-destructive/25 rounded-2xl text-[13px] text-destructive">
              {errors.submit}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-[12px] font-medium text-muted-foreground mb-1.5">
                Banque <span className="text-destructive">*</span>
              </label>
              <input
                type="text"
                name="banque"
                value={formData.banque}
                onChange={handleChange}
                required
                className={`w-full px-3 py-2 border ${errors.banque ? 'border-destructive' : 'border-border'} bg-secondary text-foreground rounded-2xl text-[13px] outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20`}
              />
              {errors.banque && <p className="mt-1 text-[11px] text-destructive">{errors.banque}</p>}
            </div>

            <div>
              <label className="block text-[12px] font-medium text-muted-foreground mb-1.5">Agence</label>
              <input
                type="text"
                name="agence"
                value={formData.agence}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-border bg-secondary text-foreground rounded-2xl text-[13px] outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-muted-foreground mb-1.5">
                RIB <span className="text-destructive">*</span>
              </label>
              <input
                type="text"
                name="rib"
                value={formData.rib}
                onChange={handleChange}
                required
                className={`w-full px-3 py-2 border ${errors.rib ? 'border-destructive' : 'border-border'} bg-secondary text-foreground rounded-2xl text-[13px] outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20`}
              />
              {errors.rib && <p className="mt-1 text-[11px] text-destructive">{errors.rib}</p>}
            </div>

            <div>
              <label className="block text-[12px] font-medium text-muted-foreground mb-1.5">IBAN</label>
              <input
                type="text"
                name="iban"
                value={formData.iban}
                onChange={handleChange}
                placeholder="Optionnel pour compte tunisien"
                className="w-full px-3 py-2 border border-border bg-secondary text-foreground rounded-2xl text-[13px] outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-muted-foreground mb-1.5">SWIFT / BIC</label>
              <input
                type="text"
                name="swift"
                value={formData.swift}
                onChange={handleChange}
                className="w-full px-3 py-2 border border-border bg-secondary text-foreground rounded-2xl text-[13px] outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-muted-foreground mb-1.5">
                Devise <span className="text-destructive">*</span>
              </label>
              <CurrencySelect
                value={formData.currency}
                onChange={(val) => {
                  setFormData((prev) => ({ ...prev, currency: val }));
                  if (errors.currency) setErrors((prev) => ({ ...prev, currency: '' }));
                }}
                hasError={!!errors.currency}
              />
              {errors.currency && <p className="mt-1 text-[11px] text-destructive">{errors.currency}</p>}
            </div>

            <div className="md:col-span-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  name="isDefault"
                  checked={formData.isDefault}
                  onChange={handleChange}
                  className="w-4 h-4 text-primary border-border rounded-md focus:ring-2 focus:ring-primary/20"
                />
                <span className="text-[13px] font-medium text-muted-foreground">Compte principal</span>
              </label>
              <p className="mt-1 text-[11px] text-muted-foreground/70">
                Un seul compte principal par devise n'est pas imposé — cocher ceci décochera le principal existant.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 mt-6 pt-6 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-[13px] font-medium text-muted-foreground hover:bg-secondary/60 rounded-full transition-colors"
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