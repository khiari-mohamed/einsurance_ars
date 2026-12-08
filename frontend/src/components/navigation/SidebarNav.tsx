import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { LogOut, X, ChevronDown, Settings2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../lib/store';
import { canAccessRoute } from '../../config/permissions.config';
import { navigation } from '../../config/navigation.config';

interface SidebarNavProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenAppearance: () => void;
}

interface FlyoutState {
  key: string;
  top: number;
  edge: number; // px from the left (ltr) or right (rtl) viewport edge
  rtl: boolean;
}

// Dark charcoal pill = the active destination (inverts in dark mode via tokens)
const ACTIVE_PILL = 'bg-rail text-rail-foreground shadow-[0_6px_14px_-6px_hsl(var(--rail-active)/0.55)]';
const IDLE_ITEM = 'text-muted-foreground hover:bg-secondary hover:text-foreground';

export default function SidebarNav({ isOpen, onClose, onOpenAppearance }: SidebarNavProps) {
  const { t } = useTranslation();
  const location = useLocation();
  const { user, logout, initials, displayName } = useAuthStore();

  const [expandedItems, setExpandedItems] = useState<string[]>(() =>
    navigation
      .filter(
        (item) =>
          item.subItems?.some((sub) =>
            location.pathname === sub.href ||
            location.pathname.startsWith(sub.href + '/'),
          ),
      )
      .map((item) => item.nameKey),
  );
  const [flyout, setFlyout] = useState<FlyoutState | null>(null);

  useEffect(() => {
    setExpandedItems((prev) => {
      const toAdd = navigation
        .filter(
          (item) =>
            item.subItems?.some(
              (sub) =>
                location.pathname === sub.href ||
                location.pathname.startsWith(sub.href + '/'),
            ) && !prev.includes(item.nameKey),
        )
        .map((item) => item.nameKey);
      return toAdd.length > 0 ? [...prev, ...toAdd] : prev;
    });
    setFlyout(null);
  }, [location.pathname]);

  const toggleExpand = (itemKey: string) => {
    setExpandedItems((prev) =>
      prev.includes(itemKey)
        ? prev.filter((n) => n !== itemKey)
        : [...prev, itemKey],
    );
  };

  const role = user?.role ?? '';

  const filteredNavigation = navigation.filter((item) => {
    if (item.href) {
      return canAccessRoute(role, item.href);
    }
    if (item.subItems) {
      return item.subItems.some((sub) => canAccessRoute(role, sub.href));
    }
    return true;
  });

  const isSubItemActive = (href: string) =>
    location.pathname === href || location.pathname.startsWith(href + '/');

  // Collapsed rail: a parent opens a floating panel next to the icon
  const openFlyout = (itemKey: string, el: HTMLElement, subCount: number) => {
    if (flyout?.key === itemKey) {
      setFlyout(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    const rtl = document.documentElement.getAttribute('dir') === 'rtl';
    const estimatedHeight = subCount * 42 + 64;
    const top = Math.max(12, Math.min(rect.top - 8, window.innerHeight - estimatedHeight - 12));
    setFlyout({
      key: itemKey,
      top,
      rtl,
      edge: rtl ? window.innerWidth - rect.left + 12 : rect.right + 12,
    });
  };

  const flyoutItem = flyout ? filteredNavigation.find((i) => i.nameKey === flyout.key) : undefined;
  const compact = !isOpen;

  return (
    <>
      {/* Mobile overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-[hsl(96_9%_8%/0.45)] backdrop-blur-sm z-40 lg:hidden"
          onClick={onClose}
        />
      )}

      <aside
        className={`
          fixed lg:relative inset-y-0 left-0 z-50 flex-shrink-0
          p-3 flex flex-col
          transition-[width,transform] duration-300 ease-in-out
          will-change-[width,transform]
          ${isOpen
            ? 'w-[280px] translate-x-0'
            : 'w-[88px] -translate-x-full lg:translate-x-0'
          }
        `}
      >
        <div className="flex-1 min-h-0 flex flex-col rounded-[2rem] border border-sidebar-border bg-sidebar text-sidebar-foreground shadow-card overflow-hidden">
          {/* ── Brand mark ───────────────────────────────────────────── */}
          <div
            className={`flex flex-shrink-0 items-center ${
              compact ? 'justify-center pt-5 pb-3' : 'justify-between px-4 pt-5 pb-3'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-border bg-secondary overflow-hidden">
                <img src="/Image1.png" alt="ARS" className="h-7 w-7 object-contain" />
              </div>
              {!compact && (
                <div className="min-w-0">
                  <p className="font-display text-[15px] font-bold leading-tight tracking-[-0.02em] text-sidebar-foreground whitespace-nowrap">
                    {t('sidebar.appName')}
                  </p>
                  <p className="text-[11px] font-medium leading-tight text-muted-foreground whitespace-nowrap">
                    {t('sidebar.appSubtitle')}
                  </p>
                </div>
              )}
            </div>

            {/* Mobile close button */}
            {!compact && (
              <button
                onClick={onClose}
                aria-label="Close navigation"
                className="lg:hidden p-2 rounded-full hover:bg-sidebar-accent text-muted-foreground transition-colors flex-shrink-0"
              >
                <X size={16} />
              </button>
            )}
          </div>

          {/* ── Navigation ───────────────────────────────────────────── */}
          <nav
            className={`stagger-rail flex-1 min-h-0 overflow-y-auto overflow-x-hidden no-scrollbar py-2 space-y-1.5 ${
              compact ? 'px-0' : 'px-3'
            }`}
          >
            {filteredNavigation.map((item) => {
              const Icon = item.icon;
              const isExpanded = expandedItems.includes(item.nameKey);
              const hasSubItems = !!item.subItems?.length;
              const isActive = item.href ? location.pathname === item.href : false;
              const isParentActive =
                hasSubItems && item.subItems!.some((sub) => isSubItemActive(sub.href));
              const active = isActive || isParentActive;
              const label = t(item.nameKey);
              const visibleSubs = hasSubItems
                ? item.subItems!.filter((sub) => canAccessRoute(role, sub.href))
                : [];

              const rowClass = compact
                ? `mx-auto flex h-11 w-11 items-center justify-center rounded-full transition-all duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${
                    active ? ACTIVE_PILL : IDLE_ITEM
                  }`
                : `flex h-11 w-full items-center gap-3 rounded-full px-3.5 text-left transition-all duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${
                    active ? ACTIVE_PILL : IDLE_ITEM
                  }`;

              return (
                <div key={item.nameKey}>
                  {item.href ? (
                    /* ── Direct link ────────────────────────────────── */
                    <Link
                      to={item.href}
                      onClick={() => window.innerWidth < 1024 && onClose()}
                      title={compact ? label : undefined}
                      aria-label={label}
                      className={rowClass}
                    >
                      <Icon size={18} strokeWidth={active ? 2.4 : 2} className="flex-shrink-0" />
                      {!compact && (
                        <span className="text-[13px] font-semibold whitespace-nowrap">{label}</span>
                      )}
                    </Link>
                  ) : (
                    /* ── Expandable parent ──────────────────────────── */
                    <>
                      <button
                        onClick={(e) =>
                          compact
                            ? openFlyout(item.nameKey, e.currentTarget, visibleSubs.length)
                            : toggleExpand(item.nameKey)
                        }
                        title={compact ? label : undefined}
                        aria-label={label}
                        aria-expanded={compact ? flyout?.key === item.nameKey : isExpanded}
                        className={rowClass}
                      >
                        <Icon size={18} strokeWidth={active ? 2.4 : 2} className="flex-shrink-0" />
                        {!compact && (
                          <>
                            <span className="flex-1 text-[13px] font-semibold whitespace-nowrap">
                              {label}
                            </span>
                            {hasSubItems && (
                              <ChevronDown
                                size={14}
                                className={`flex-shrink-0 transition-transform duration-200 ${
                                  isExpanded ? 'rotate-180' : ''
                                }`}
                              />
                            )}
                          </>
                        )}
                      </button>

                      {/* Sub-items (expanded sidebar only) */}
                      {hasSubItems && isExpanded && !compact && (
                        <div className="ml-6 mt-1 space-y-0.5 border-l border-border pl-3">
                          {visibleSubs.map((sub) => {
                            const subActive = isSubItemActive(sub.href);
                            return (
                              <Link
                                key={sub.href}
                                to={sub.href}
                                onClick={() => window.innerWidth < 1024 && onClose()}
                                className={`flex items-center gap-2.5 rounded-full px-3 py-2 text-[12.5px] transition-all duration-150 ${
                                  subActive
                                    ? 'bg-accent font-semibold text-accent-foreground'
                                    : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                                }`}
                              >
                                <span
                                  className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-border"
                                  style={subActive ? { backgroundColor: 'var(--ars-primary)' } : undefined}
                                />
                                {t(sub.nameKey)}
                              </Link>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </nav>

          {/* ── Footer: settings, logout, user ───────────────────────── */}
          <div
            className={`flex-shrink-0 border-t border-sidebar-border ${
              compact ? 'flex flex-col items-center gap-1.5 py-3' : 'p-3'
            }`}
          >
            {compact ? (
              <>
                <button
                  onClick={onOpenAppearance}
                  title={t('sidebar.appearanceTooltip')}
                  aria-label={t('sidebar.appearanceTooltip')}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground transition-all hover:bg-secondary hover:text-foreground active:scale-95"
                >
                  <Settings2 size={17} />
                </button>
                <button
                  onClick={logout}
                  title={t('sidebar.logoutTooltip')}
                  aria-label={t('sidebar.logoutTooltip')}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground transition-all hover:bg-destructive/10 hover:text-destructive active:scale-95"
                >
                  <LogOut size={17} />
                </button>
                <Link
                  to="/profile"
                  onClick={() => window.innerWidth < 1024 && onClose()}
                  className={`mt-1 flex h-10 w-10 select-none items-center justify-center rounded-full text-[12px] font-bold transition-transform hover:scale-105 active:scale-95 ${
                    location.pathname === '/profile' ? 'ring-2 ring-rail ring-offset-2 ring-offset-sidebar' : ''
                  }`}
                  title={displayName()}
                  aria-label={displayName()}
                  style={{ backgroundColor: 'var(--ars-primary)', color: 'hsl(var(--primary-foreground))' }}
                >
                  {initials()}
                </Link>
              </>
            ) : (
              <div className="flex items-center gap-3 rounded-full bg-secondary px-2 py-2">
                <Link
                  to="/profile"
                  onClick={() => window.innerWidth < 1024 && onClose()}
                  className={`flex h-10 w-10 flex-shrink-0 select-none items-center justify-center rounded-full text-[12px] font-bold transition-transform hover:scale-105 active:scale-95 ${
                    location.pathname === '/profile' ? 'ring-2 ring-rail ring-offset-2 ring-offset-secondary' : ''
                  }`}
                  title={displayName()}
                  aria-label={displayName()}
                  style={{ backgroundColor: 'var(--ars-primary)', color: 'hsl(var(--primary-foreground))' }}
                >
                  {initials()}
                </Link>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12.5px] font-semibold leading-tight text-sidebar-foreground">
                    {displayName()}
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {user?.role?.replace(/_/g, ' ')}
                  </p>
                </div>
                <button
                  onClick={onOpenAppearance}
                  title={t('sidebar.appearanceTooltip')}
                  aria-label={t('sidebar.appearanceTooltip')}
                  className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-muted-foreground transition-all hover:bg-card hover:text-foreground"
                >
                  <Settings2 size={15} />
                </button>
                <button
                  onClick={logout}
                  title={t('sidebar.logoutTooltip')}
                  aria-label={t('sidebar.logoutTooltip')}
                  className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-muted-foreground transition-all hover:bg-destructive/10 hover:text-destructive"
                >
                  <LogOut size={15} />
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* ── Floating sub-menu for the collapsed rail ────────────────── */}
      {compact && flyout && flyoutItem?.subItems &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[70]" onClick={() => setFlyout(null)} />
            <div
              className="fixed z-[71] w-64 origin-left animate-pop-in rounded-3xl border border-border bg-popover p-2 shadow-pop"
              style={{ top: flyout.top, [flyout.rtl ? 'right' : 'left']: flyout.edge }}
            >
              <p className="px-3 pb-1.5 pt-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                {t(flyoutItem.nameKey)}
              </p>
              <div className="max-h-[70vh] space-y-0.5 overflow-y-auto no-scrollbar">
                {flyoutItem.subItems
                  .filter((sub) => canAccessRoute(role, sub.href))
                  .map((sub) => {
                    const subActive = isSubItemActive(sub.href);
                    return (
                      <Link
                        key={sub.href}
                        to={sub.href}
                        onClick={() => setFlyout(null)}
                        className={`flex items-center gap-2.5 rounded-full px-3.5 py-2.5 text-[13px] transition-all duration-150 ${
                          subActive
                            ? 'bg-rail font-semibold text-rail-foreground'
                            : 'text-foreground hover:bg-secondary'
                        }`}
                      >
                        <span
                          className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-border"
                          style={subActive ? { backgroundColor: 'currentColor' } : undefined}
                        />
                        {t(sub.nameKey)}
                      </Link>
                    );
                  })}
              </div>
            </div>
          </>,
          document.body,
        )}
    </>
  );
}
