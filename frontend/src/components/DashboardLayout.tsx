import { useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { PanelLeft, LogOut, Search, Settings2, UserRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import SidebarNav from './navigation/SidebarNav';
import HorizontalNav from './navigation/HorizontalNav';
import NotificationBell from './NotificationBell';
import AppearanceDialog from './settings/AppearanceDialog';
import { PageTransition, RouteProgress } from './motion';
import { useAuthStore } from '../lib/store';
import { useThemeStore } from '../lib/theme-store';

const PAGE_TITLE_KEYS: Record<string, string> = {
  '/': 'pageTitles.dashboard',
  '/assures': 'pageTitles.assures',
  '/cedantes': 'pageTitles.cedantes',
  '/reassureurs': 'pageTitles.reassureurs',
  '/co-courtiers': 'pageTitles.coCourtiers',
  '/affaires/facultatives': 'pageTitles.affairesFacultatives',
  '/affaires/traites': 'pageTitles.affairesTraites',
  '/bordereaux': 'pageTitles.bordereaux',
  '/sinistres': 'pageTitles.sinistres',
  '/sinistres/new': 'pageTitles.sinistresNew',
  '/sinistres/bordereaux': 'pageTitles.sinistresBordereaux',
  '/sinistres/reserves': 'pageTitles.sinistresReserves',
  '/finances/encaissements': 'pageTitles.financesEncaissements',
  '/finances/decaissements': 'pageTitles.financesDecaissements',
  '/finances/ordres-virement': 'pageTitles.financesOrdresVirement',
  '/finances/commissions': 'pageTitles.financesCommissions',
  '/finances/settlements': 'pageTitles.financesSettlements',
  '/finances/lettrage': 'pageTitles.financesLettrage',
  '/comptabilite/ventes': 'pageTitles.comptaVentes',
  '/comptabilite/achats': 'pageTitles.comptaAchats',
  '/comptabilite/banque': 'pageTitles.comptaBanque',
  '/comptabilite/plan-comptable': 'pageTitles.comptaPlanComptable',
  '/comptabilite/reconciliation': 'pageTitles.comptaReconciliation',
  '/reporting/bordereaux': 'pageTitles.reportingBordereaux',
  '/reporting/portfolio': 'pageTitles.reportingPortfolio',
  '/reporting/exports': 'pageTitles.reportingExports',
  '/documents': 'pageTitles.documents',
  '/admin/users': 'pageTitles.adminUsers',
  '/admin/settings': 'pageTitles.adminSettings',
  '/admin/exchange-rates': 'pageTitles.adminExchangeRates',
  '/admin/backups': 'pageTitles.adminBackups',
  '/admin/import-export': 'pageTitles.adminImportExport',
  '/admin/system': 'pageTitles.adminSystem',
};

const getPageTitleKey = (pathname: string): string =>
  PAGE_TITLE_KEYS[pathname] || 'pageTitles.dashboard';

// Shared look for the round utility buttons in the header
const ROUND_BTN =
  'flex h-12 w-12 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-card transition-all duration-150 hover:-translate-y-0.5 hover:shadow-pop active:translate-y-0 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background';

export default function DashboardLayout() {
  const { t } = useTranslation();
  // Rail is icon-only by default; the toggle expands it (desktop) or opens it (mobile).
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  // Purely visual for now — no search logic wired up yet.
  const [searchValue, setSearchValue] = useState('');
  const location = useLocation();
  const { user, logout, initials } = useAuthStore();
  const layout = useThemeStore((s) => s.layout);

  const pageTitle = t(getPageTitleKey(location.pathname));
  const userDisplayName = user ? `${user.prenom} ${user.nom}`.trim() : '';
  const isDashboardHome = location.pathname === '/';
  const isProfilePage = location.pathname === '/profile';

  const headerTitle = isDashboardHome
    ? t('dashboard.greeting', { defaultValue: 'Bonjour, {{name}} !', name: user?.prenom ?? '' })
    : isProfilePage
      ? t('pageTitles.profile', { defaultValue: 'Paramètres' })
      : pageTitle;
  const headerSubtitle = isDashboardHome
    ? t('dashboard.greetingSubtitle', {
        defaultValue: 'Suivez vos affaires, sinistres et encaissements en un coup d’œil.',
      })
    : isProfilePage
      ? t('profile.subtitle', { defaultValue: 'Votre profil, l’apparence de l’application et votre région' })
      : `${t('sidebar.appName')} · ${t('sidebar.appSubtitle')}`;

  const handleLogout = () => {
    logout();
    window.location.href = '/login';
  };

  if (layout === 'horizontal') {
    return (
      <div className="flex flex-col h-screen bg-background overflow-hidden transition-colors">
        <HorizontalNav onOpenAppearance={() => setAppearanceOpen(true)} />
        <RouteProgress />
        <main className="flex-1 overflow-auto pt-[88px] bg-background transition-colors">
          <PageTransition>
            <Outlet />
          </PageTransition>
        </main>
        <AppearanceDialog open={appearanceOpen} onClose={() => setAppearanceOpen(false)} />
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-background overflow-hidden transition-colors">
      <RouteProgress />
      <SidebarNav
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onOpenAppearance={() => setAppearanceOpen(true)}
      />

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <header className="anim-fade relative z-40 flex-shrink-0 flex items-center gap-4 px-4 pt-4 pb-3 lg:px-8 lg:pt-6 lg:pb-4 transition-colors">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen(!sidebarOpen)}
              aria-label="Toggle navigation"
              className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-all hover:text-foreground hover:-translate-y-0.5 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
            >
              <PanelLeft size={18} />
            </button>
            <div className="min-w-0 leading-tight">
              <h1 className="m-0 truncate font-display text-[22px] font-bold tracking-[-0.02em] text-foreground sm:text-[28px] lg:text-[32px]">
                {headerTitle}
              </h1>
              <p className="m-0 mt-0.5 hidden truncate text-[13px] text-muted-foreground sm:block lg:text-sm">
                {headerSubtitle}
              </p>
            </div>
          </div>

          <div className="flex-1" />

          <div className="flex flex-shrink-0 items-center gap-2 sm:gap-3">
            {/* Pill search */}
            <div className="hidden md:flex h-14 w-[300px] lg:w-[360px] items-center rounded-full border border-border bg-card pl-5 pr-2 shadow-card transition-all focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/20">
              <input
                value={searchValue}
                onChange={(e) => setSearchValue(e.target.value)}
                placeholder={t('common.search', 'Rechercher...')}
                className="bare-input min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-muted-foreground"
              />
              <button
                type="button"
                aria-label={t('common.search', 'Rechercher...')}
                className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-rail text-rail-foreground transition-transform hover:scale-105 active:scale-95"
              >
                <Search size={16} />
              </button>
            </div>

            <button
              onClick={() => setAppearanceOpen(true)}
              title={t('sidebar.appearanceTooltip')}
              aria-label={t('sidebar.appearanceTooltip')}
              className={ROUND_BTN}
            >
              <Settings2 size={18} />
            </button>

            <NotificationBell />

            <div className="relative">
              <button
                onClick={() => setUserMenuOpen(!userMenuOpen)}
                aria-label={userDisplayName || 'Account'}
                className={`${ROUND_BTN} select-none text-[13px] font-bold`}
                style={{ backgroundColor: 'var(--ars-primary)', color: 'hsl(var(--primary-foreground))', borderColor: 'transparent' }}
              >
                {initials()}
              </button>
              {userMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setUserMenuOpen(false)} />
                  <div className="absolute right-0 z-50 mt-3 w-60 origin-top-right animate-pop-in overflow-hidden rounded-3xl border border-border bg-popover py-1 shadow-pop">
                    <div className="border-b border-border px-5 py-3.5">
                      <p className="text-[13px] font-semibold text-foreground">{userDisplayName}</p>
                      <p className="truncate text-[12px] text-muted-foreground">{user?.email}</p>
                      <span className="mt-2 inline-flex rounded-full bg-accent px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-accent-foreground">
                        {user?.role}
                      </span>
                    </div>
                    <Link
                      to="/profile"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex w-full items-center gap-2 px-5 py-3 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary"
                    >
                      <UserRound size={16} />
                      {t('profile.menuProfile', { defaultValue: 'Paramètres' })}
                    </Link>
                    <button
                      onClick={handleLogout}
                      className="flex w-full items-center gap-2 px-5 py-3 text-[13px] font-medium text-destructive transition-colors hover:bg-destructive/10"
                    >
                      <LogOut size={16} />
                      {t('common.logout')}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-auto bg-background transition-colors">
          <PageTransition>
            <Outlet />
          </PageTransition>
        </main>
      </div>

      <AppearanceDialog open={appearanceOpen} onClose={() => setAppearanceOpen(false)} />
    </div>
  );
}
