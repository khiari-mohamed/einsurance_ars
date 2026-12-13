import { useEffect, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { affairesApi } from '../../api/affaires.api';
import { ChargeDossierUser, chargeDossierName } from '../../types/affaire.types';

interface Props {
  value: string;
  manualValue: string;
  onChange: (value: string) => void;
  onManualChange: (value: string) => void;
  currentUser?: ChargeDossierUser | null;
  assignedUser?: ChargeDossierUser | null;
  disabled?: boolean;
}

export default function ChargeDossierSelect({
  value,
  manualValue,
  onChange,
  onManualChange,
  currentUser,
  assignedUser,
  disabled = false,
}: Props) {
  const [manualMode, setManualMode] = useState(Boolean(manualValue));
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const {
    data: options = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['affaires', 'charge-dossier-options'],
    queryFn: async () => (await affairesApi.getChargeDossierOptions()).data,
  });

  const availableOptions = currentUser && !options.some((option) => option.id === currentUser.id)
    ? [currentUser, ...options]
    : options;
  const selectedOption = availableOptions.find((option) => option.id === value);
  const selectedLabel = selectedOption
    ? `${chargeDossierName(selectedOption)}${selectedOption.id === currentUser?.id ? ' (vous)' : ''}`
    : value && assignedUser?.id === value
      ? `${chargeDossierName(assignedUser)} (actuellement affecté)`
      : '';
  const filteredOptions = query.trim()
    ? availableOptions.filter((option) =>
        chargeDossierName(option).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
      )
    : availableOptions;

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const handleOpen = () => {
    if (disabled || isLoading) return;
    setQuery('');
    setOpen(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleSelect = (id: string) => {
    onChange(id);
    onManualChange('');
    setOpen(false);
    setQuery('');
  };

  const handleClear = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onChange('');
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setOpen(false);
      setQuery('');
    }
    if (event.key === 'Enter' && filteredOptions.length > 0) {
      event.preventDefault();
      handleSelect(filteredOptions[0].id);
    }
  };

  return (
    <div>
      <div className="mb-2 flex gap-2" role="group" aria-label="Mode de sélection du chargé de dossier">
        <button
          type="button"
          aria-pressed={!manualMode}
          onClick={() => {
            setManualMode(false);
            onManualChange('');
          }}
          className={`rounded-full border px-3 py-1 text-[11px] font-medium ${
            manualMode ? 'border-border text-muted-foreground' : 'border-primary bg-accent text-primary'
          }`}
        >
          Choisir / rechercher
        </button>
        <button
          type="button"
          aria-pressed={manualMode}
          onClick={() => {
            setManualMode(true);
            onChange('');
            setOpen(false);
          }}
          className={`rounded-full border px-3 py-1 text-[11px] font-medium ${
            manualMode ? 'border-primary bg-accent text-primary' : 'border-border text-muted-foreground'
          }`}
        >
          Saisie manuelle
        </button>
      </div>

      {manualMode ? (
        <input
          type="text"
          maxLength={200}
          value={manualValue}
          onChange={(event) => onManualChange(event.target.value)}
          placeholder="Saisir le nom du chargé de dossier"
          aria-label="Nom du chargé de dossier saisi manuellement"
          disabled={disabled}
          className="w-full rounded-2xl border border-border bg-secondary px-3 py-2 text-[13px] text-foreground outline-none transition focus:border-primary focus:ring-1 focus:ring-primary focus:ring-offset-2 focus:ring-offset-background disabled:cursor-not-allowed disabled:opacity-60"
        />
      ) : (
        <div ref={containerRef} className="relative">
          <button
            type="button"
            onClick={handleOpen}
            disabled={disabled || isLoading}
            aria-haspopup="listbox"
            aria-expanded={open}
            className={`flex w-full items-center justify-between rounded-2xl border px-3 py-2 pr-12 text-left text-[13px] outline-none transition focus:ring-1 focus:ring-primary focus:ring-offset-2 focus:ring-offset-background ${
              disabled || isLoading
                ? 'cursor-not-allowed border-border bg-muted text-muted-foreground/70 opacity-60'
                : 'border-border bg-secondary text-foreground hover:border-primary/30'
            }`}
          >
            <span className={selectedLabel ? 'text-foreground' : 'text-muted-foreground/70'}>
              {isLoading ? 'Chargement des chargés de dossier…' : selectedLabel || 'Non affecté'}
            </span>
            <ChevronDown size={14} className={`shrink-0 text-muted-foreground/70 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
          {value && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Effacer le chargé de dossier"
              className="absolute right-8 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground/70 transition-colors hover:bg-secondary hover:text-muted-foreground"
            >
              <X size={12} />
            </button>
          )}

          {open && (
            <div className="absolute z-50 mt-2 w-full overflow-hidden rounded-2xl border border-border bg-popover shadow-pop">
              <div className="border-b border-border p-2">
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Rechercher par prénom ou nom..."
                  aria-label="Rechercher un chargé de dossier"
                  className="w-full rounded-full border border-border bg-secondary px-3.5 py-2 text-[12px] text-foreground outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/25"
                />
              </div>
              <ul role="listbox" className="max-h-52 overflow-y-auto p-1">
                {isError && (
                  <li className="px-3 py-2 text-center text-[12px] text-destructive">
                    Impossible de charger la liste.
                    <button
                      type="button"
                      onClick={() => void refetch()}
                      className="ml-1 font-semibold underline"
                    >
                      Réessayer
                    </button>
                  </li>
                )}
                {!isError && options.length === 0 && !currentUser && (
                  <li className="px-3 py-2 text-center text-[12px] text-muted-foreground/70">
                    Aucun utilisateur actif avec la fonction Chargé de dossier.
                  </li>
                )}
                {!isError && availableOptions.length > 0 && filteredOptions.length === 0 && (
                  <li className="px-3 py-2 text-center text-[12px] text-muted-foreground/70">Aucun résultat</li>
                )}
                {filteredOptions.map((option) => (
                  <li key={option.id} role="option" aria-selected={option.id === value}>
                    <button
                      type="button"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => handleSelect(option.id)}
                      className={`w-full rounded-xl px-3 py-1.5 text-left text-[13px] transition-colors ${
                        option.id === value
                          ? 'bg-accent font-semibold text-accent-foreground'
                          : 'text-foreground hover:bg-secondary'
                      }`}
                    >
                      {chargeDossierName(option)}{option.id === currentUser?.id ? ' (vous)' : ''}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
