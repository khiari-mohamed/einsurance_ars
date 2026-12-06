import { useState, useRef, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDown, Settings2, LogOut } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { navigation } from '../../config/navigation.config';
import { useAuthStore } from '../../lib/store';
import { canAccessRoute } from '../../config/permissions.config';

interface Props {
  onOpenAppearance: () => void;
}

const ACTIVE_PILL = 'bg-rail text-rail-foreground shadow-[0_6px_14px_-6px_hsl(var(--rail-active)/0.55)]';
const IDLE_ITEM = 'text-muted-foreground hover:bg-secondary hover:text-foreground';

export default function HorizontalNav({ onOpenAppearance }: Props) {
  const { t } = useTranslation();
  const location = useLocation();
  const { user, logout, initials, displayName } = useAuthStore();
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const role = user?.role ?? '';

  const filteredNavigation = navigation.filter((item) => {
    if (item.href) return canAccessRoute(role, item.href);
    if (item.subItems) return item.subItems.some((sub) => canAccessRoute(role, sub.href));
    return true;
  });

  const isSubItemActive = (href: string) =>
    location.pathname === href || location.pathname.startsWith(href + '/');

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  return (
    <header className="fixed top-0 left-0 right-0 z-[60] px-3 pt-3 lg:px-4">
      <div className="flex h-[64px] items-center gap-1 rounded-full border border-border bg-card px-3 shadow-card transition-colors lg:px-4">
        <div className="mr-2 flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-secondary">
          <img src="/Image1.png" alt="ARS" className="h-6 w-6 object-contain" />
        </div>
        <span className="mr-4 hidden whitespace-nowrap font-display text-[14px] font-bold tracking-[-0.02em] text-foreground lg:block">
          {t('sidebar.appName')}
        </span>

        <div ref={containerRef} className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {filteredNavigation.map((item) => {
            const Icon = item.icon;
            const hasSubItems = !!item.subItems?.length;
            const isActive = item.href ? location.pathname === item.href : false;
            const isParentActive = hasSubItems && item.subItems!.some((sub) => isSubItemActive(sub.href));
            const active = isActive || isParentActive;
            const isOpen = openMenu === item.nameKey;
            const label = t(item.nameKey);

            const itemClass = `flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-semibold whitespace-nowrap transition-all duration-150 active:scale-[0.98] ${
              active ? ACTIVE_PILL : IDLE_ITEM
            }`;

            if (item.href) {
              return (
                <Link key={item.nameKey} to={item.href} className={itemClass}>
                  <Icon size={15} />
                  <span>{label}</span>
                </Link>
              );
            }

            return (
              <div key={item.nameKey} className="relative">
                <button onClick={() => setOpenMenu(isOpen ? null : item.nameKey)} className={itemClass}>
                  <Icon size={15} />
                  <span>{label}</span>
                  <ChevronDown size={13} className={`transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </button>

                {isOpen && (
                  <div className="absolute top-full left-0 z-50 mt-3 w-60 rounded-3xl border border-border bg-popover p-2 shadow-pop">
                    {item.subItems!
                      .filter((sub) => canAccessRoute(role, sub.href))
                      .map((sub) => {
                        const subActive = isSubItemActive(sub.href);
                        const subLabel = t(sub.nameKey);
                        return (
                          <Link
                            key={sub.href}
                            to={sub.href}
                            onClick={() => setOpenMenu(null)}
                            className={`flex items-center gap-2.5 rounded-full px-3.5 py-2.5 text-[12.5px] transition-colors ${
                              subActive
                                ? 'bg-accent font-semibold text-accent-foreground'
                                : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                            }`}
                          >
                            <span
                              className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-border"
                              style={subActive ? { backgroundColor: 'var(--ars-primary)' } : undefined}
                            />
                            <span>{subLabel}</span>
                          </Link>
                        );
                      })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex-1" />

        <div className="flex flex-shrink-0 items-center gap-1.5">
          <button
            onClick={onOpenAppearance}
            title={t('sidebar.appearanceTooltip')}
            aria-label={t('sidebar.appearanceTooltip')}
            className="flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground transition-all hover:bg-secondary hover:text-foreground active:scale-95"
          >
            <Settings2 size={17} />
          </button>

          <div
            className="flex h-10 w-10 flex-shrink-0 select-none items-center justify-center rounded-full text-[12px] font-bold"
            style={{ backgroundColor: 'var(--ars-primary)', color: 'hsl(var(--primary-foreground))' }}
          >
            {initials()}
          </div>
          <span className="hidden whitespace-nowrap text-[13px] font-semibold text-foreground md:block">
            {displayName()}
          </span>

          <button
            onClick={logout}
            title={t('sidebar.logoutTooltip')}
            aria-label={t('sidebar.logoutTooltip')}
            className="flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground transition-all hover:bg-destructive/10 hover:text-destructive active:scale-95"
          >
            <LogOut size={16} />
          </button>
        </div>
      </div>
    </header>
  );
}
