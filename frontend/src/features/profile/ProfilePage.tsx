import { useEffect, useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Lock } from 'lucide-react';
import { useAuthStore } from '../../lib/store';
import { useThemeStore } from '../../lib/theme-store';
import type { DirectionMode, LayoutMode, ThemeMode } from '../../lib/theme-store';
import { SUPPORTED_LANGUAGES } from '../../lib/i18n';
import type { SupportedLanguage } from '../../lib/i18n';
import { extractApiErrors } from '../../lib/api-errors';
import { updateProfile } from '../../api/profile.api';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ACCENT_COLORS = [
  { name: 'Laurier', hex: '#5e7a52' },
  { name: 'Sauge', hex: '#8aa67c' },
  { name: 'Encre', hex: '#1d201b' },
  { name: 'Ocre', hex: '#b8914e' },
  { name: 'Pomodoro', hex: '#d9412e' },
];

const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  fr: 'Français',
  en: 'English',
  ar: 'العربية',
  zh: '中文',
};

/* ── Small building blocks ─────────────────────────────────────────── */

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex flex-wrap items-center gap-1 rounded-full border border-border bg-secondary p-1"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={`rounded-full px-5 py-2.5 text-[14px] font-semibold transition-all duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
              active
                ? 'bg-card text-foreground shadow-card'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function SettingRow({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border py-5 first:border-t-0 first:pt-2">
      <div className="min-w-0">
        <p className="text-[16px] font-semibold tracking-[-0.01em] text-foreground">{title}</p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{hint}</p>
      </div>
      {children}
    </div>
  );
}

function SectionCard({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <section className="rounded-3xl border border-border bg-card p-6 shadow-card sm:p-9">
      <h2 className="font-display text-[22px] font-bold tracking-[-0.02em] text-foreground">{title}</h2>
      <p className="mt-1 text-[14px] text-muted-foreground">{subtitle}</p>
      <div className="mt-6">{children}</div>
    </section>
  );
}

const FIELD_CLASS =
  'h-14 w-full rounded-full border border-border bg-secondary px-6 text-[15px] text-foreground outline-none transition-all placeholder:text-muted-foreground/70 hover:border-primary/30 focus:border-primary focus:ring-4 focus:ring-primary/20';

function Field({ id, label, children, error }: { id: string; label: string; children: ReactNode; error?: string }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-2 block text-[14px] font-semibold text-foreground">
        {label}
      </label>
      {children}
      {error && <p className="mt-1.5 pl-2 text-[12px] font-medium text-destructive">{error}</p>}
    </div>
  );
}

/* ── Page ──────────────────────────────────────────────────────────── */

export default function ProfilePage() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const updateUser = useAuthStore((s) => s.updateUser);
  const initials = useAuthStore((s) => s.initials);
  const displayName = useAuthStore((s) => s.displayName);

  const { theme, primaryColor, layout, direction, language, setTheme, setPrimaryColor, setLayout, setDirection, setLanguage } =
    useThemeStore();

  const [prenom, setPrenom] = useState(user?.prenom ?? '');
  const [nom, setNom] = useState(user?.nom ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [saving, setSaving] = useState(false);

  // Keep the form in sync if the signed-in user changes (e.g. after a save or a token refresh)
  useEffect(() => {
    setPrenom(user?.prenom ?? '');
    setNom(user?.nom ?? '');
    setEmail(user?.email ?? '');
  }, [user?.prenom, user?.nom, user?.email]);

  const trimmed = useMemo(
    () => ({ prenom: prenom.trim(), nom: nom.trim(), email: email.trim() }),
    [prenom, nom, email],
  );
  const dirty =
    trimmed.prenom !== (user?.prenom ?? '') || trimmed.nom !== (user?.nom ?? '') || trimmed.email !== (user?.email ?? '');
  const emailInvalid = trimmed.email.length > 0 && !EMAIL_RE.test(trimmed.email);
  const valid = trimmed.prenom.length > 0 && trimmed.nom.length > 0 && EMAIL_RE.test(trimmed.email);
  const canSave = !!user && dirty && valid && !saving;

  const roleLabel = (user?.role ?? '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !canSave) return;
    setSaving(true);
    try {
      const saved = await updateProfile(user.id, trimmed);
      updateUser(saved);
      toast.success(t('profile.saved', { defaultValue: 'Profil mis à jour' }));
    } catch (error) {
      const [message] = extractApiErrors(error, t('profile.saveFailed', { defaultValue: 'Impossible d’enregistrer le profil' }));
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setPrenom(user?.prenom ?? '');
    setNom(user?.nom ?? '');
    setEmail(user?.email ?? '');
  };

  const themeOptions: { value: ThemeMode; label: string }[] = [
    { value: 'light', label: t('appearance.themeLight') },
    { value: 'dark', label: t('appearance.themeDark') },
    { value: 'system', label: t('appearance.themeSystem') },
  ];
  const layoutOptions: { value: LayoutMode; label: string }[] = [
    { value: 'sidebar', label: t('appearance.layoutSidebar') },
    { value: 'horizontal', label: t('appearance.layoutHorizontal') },
  ];
  const languageOptions = SUPPORTED_LANGUAGES.map((code) => ({ value: code, label: LANGUAGE_LABELS[code] }));
  const directionOptions: { value: DirectionMode; label: string }[] = [
    { value: 'ltr', label: 'LTR' },
    { value: 'rtl', label: 'RTL' },
  ];

  return (
    <div className="stagger mx-auto w-full max-w-[1400px] space-y-4 p-4 pt-2 lg:space-y-6 lg:p-8 lg:pt-2">
      {/* ── Profile ─────────────────────────────────────────────── */}
      <SectionCard
        title={t('profile.profileTitle', { defaultValue: 'Profil' })}
        subtitle={t('profile.profileSubtitle', { defaultValue: 'Votre prénom s’affiche dans le tableau de bord' })}
      >
        <form onSubmit={handleSubmit} noValidate className="grid gap-6 lg:grid-cols-[250px_minmax(0,1fr)]">
          {/* Identity card */}
          <div className="flex flex-col items-center justify-start rounded-3xl bg-secondary px-6 py-9 text-center">
            <div
              className="flex h-[120px] w-[120px] select-none items-center justify-center rounded-full text-[38px] font-bold tracking-[-0.02em] shadow-card"
              style={{ backgroundColor: 'var(--ars-primary)', color: 'hsl(var(--primary-foreground))' }}
              aria-hidden
            >
              {initials()}
            </div>
            <p className="mt-5 max-w-full truncate text-[18px] font-bold tracking-[-0.02em] text-foreground">
              {displayName()}
            </p>
            <p className="mt-0.5 text-[14px] text-muted-foreground">{roleLabel}</p>
          </div>

          {/* Fields */}
          <div className="min-w-0">
            <div className="grid gap-x-5 gap-y-5 sm:grid-cols-2">
              <Field id="profile-prenom" label={t('profile.firstName', { defaultValue: 'Prénom' })}>
                <input
                  id="profile-prenom"
                  value={prenom}
                  onChange={(e) => setPrenom(e.target.value)}
                  autoComplete="given-name"
                  className={FIELD_CLASS}
                />
              </Field>
              <Field id="profile-nom" label={t('profile.lastName', { defaultValue: 'Nom' })}>
                <input
                  id="profile-nom"
                  value={nom}
                  onChange={(e) => setNom(e.target.value)}
                  autoComplete="family-name"
                  className={FIELD_CLASS}
                />
              </Field>
              <Field
                id="profile-email"
                label={t('profile.email', { defaultValue: 'Email' })}
                error={emailInvalid ? t('profile.invalidEmail', { defaultValue: 'Adresse email invalide' }) : undefined}
              >
                <input
                  id="profile-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  className={FIELD_CLASS}
                />
              </Field>
              <Field id="profile-role" label={t('profile.role', { defaultValue: 'Rôle' })}>
                <div className="relative">
                  <input
                    id="profile-role"
                    value={roleLabel}
                    readOnly
                    tabIndex={-1}
                    title={t('profile.roleLocked', { defaultValue: 'Votre rôle est géré par un administrateur' })}
                    className={`${FIELD_CLASS} cursor-default pr-12 opacity-75 hover:border-border focus:ring-0`}
                  />
                  <Lock className="pointer-events-none absolute right-5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                </div>
              </Field>
            </div>

            <div className="mt-7 flex flex-wrap items-center justify-end gap-3">
              {dirty && !saving && (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="h-14 rounded-full px-6 text-[15px] font-semibold text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  {t('profile.cancel', { defaultValue: 'Annuler' })}
                </button>
              )}
              <button
                type="submit"
                disabled={!canSave}
                className={`h-14 rounded-full px-9 text-[15px] font-semibold transition-all duration-150 ${
                  canSave
                    ? 'bg-primary text-primary-foreground shadow-[0_10px_24px_-12px_hsl(var(--primary)/0.8)] hover:-translate-y-0.5 hover:bg-primary/90 active:translate-y-0 active:scale-[0.98]'
                    : 'cursor-not-allowed bg-muted text-muted-foreground'
                }`}
              >
                {saving
                  ? t('profile.saving', { defaultValue: 'Enregistrement…' })
                  : t('profile.save', { defaultValue: 'Enregistrer les modifications' })}
              </button>
            </div>
          </div>
        </form>
      </SectionCard>

      {/* ── Appearance + Region ─────────────────────────────────── */}
      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <SectionCard
          title={t('appearance.title')}
          subtitle={t('profile.appearanceSubtitle', { defaultValue: 'Enregistré dans ce navigateur' })}
        >
          <SettingRow
            title={t('appearance.theme')}
            hint={t('profile.themeHint', { defaultValue: 'Clair, sombre ou selon votre système' })}
          >
            <Segmented value={theme} options={themeOptions} onChange={setTheme} label={t('appearance.theme')} />
          </SettingRow>

          <SettingRow
            title={t('appearance.primaryColor')}
            hint={t('profile.colorHint', { defaultValue: 'Couleur d’accent de l’interface' })}
          >
            <div className="flex items-center gap-2.5" role="radiogroup" aria-label={t('appearance.primaryColor')}>
              {ACCENT_COLORS.map((c) => {
                const active = primaryColor.toLowerCase() === c.hex;
                return (
                  <button
                    key={c.hex}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={c.name}
                    title={c.name}
                    onClick={() => setPrimaryColor(c.hex)}
                    className="h-9 w-9 rounded-full transition-transform duration-150 hover:scale-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                    style={{
                      backgroundColor: c.hex,
                      boxShadow: active ? `0 0 0 3px hsl(var(--card)), 0 0 0 5px ${c.hex}` : 'none',
                    }}
                  />
                );
              })}
            </div>
          </SettingRow>

          <SettingRow
            title={t('appearance.layout')}
            hint={t('profile.layoutHint', { defaultValue: 'Barre latérale ou menu horizontal' })}
          >
            <Segmented value={layout} options={layoutOptions} onChange={setLayout} label={t('appearance.layout')} />
          </SettingRow>
        </SectionCard>

        <SectionCard
          title={t('profile.regionTitle', { defaultValue: 'Région' })}
          subtitle={t('profile.regionSubtitle', { defaultValue: 'Langue et sens de lecture de l’interface' })}
        >
          <SettingRow
            title={t('appearance.language')}
            hint={t('profile.languageHint', { defaultValue: 'Langue de l’interface' })}
          >
            <Segmented value={language} options={languageOptions} onChange={setLanguage} label={t('appearance.language')} />
          </SettingRow>

          <SettingRow
            title={t('appearance.direction')}
            hint={t('profile.directionHint', { defaultValue: 'Sens de lecture (l’arabe passe en RTL)' })}
          >
            <Segmented value={direction} options={directionOptions} onChange={setDirection} label={t('appearance.direction')} />
          </SettingRow>
        </SectionCard>
      </div>
    </div>
  );
}
